// 可配置适配器基类：从渠道配置读取端点，完成校验/模型/积分/对话/签到

import type { Credential, UpstreamAdapter } from '../../contracts/adapter';
import type {
  Channel,
  ChannelCode,
  CheckinResult,
  CreditInfo,
  ModelCapabilities,
  NormalizedChatRequest,
  NormalizedChatResponse,
  UpstreamModel,
} from '../../contracts/types';
import { sha256Hex } from '../../lib/crypto';
import { readNumber, readString, truncate } from '../../lib/http';
import { AdapterParseError } from '../errors';
import { authHeaders, parseJson, requestJson, requestStream } from '../http';
import { mapChatBody, parseChatCompletion } from './chat';
import { performCheckin, performCheckinStatus } from './checkin';
import {
  adapterCapabilities,
  buildUrl,
  channelTimeouts,
  defaultCapabilities,
  requireEndpoint,
  resolveUserAgent,
} from './endpoints';

/** 响应体积上限 2MB（超出截断后解析，解析失败即 3004） */
const MAX_MODELS_BYTES = 2 * 1024 * 1024;

/** 提取模型数组（兼容 data / models / result 包装） */
function extractModelArray(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const source = payload as Record<string, unknown>;
  for (const key of ['data', 'models', 'list', 'items']) {
    if (Array.isArray(source[key])) {
      return source[key] as unknown[];
    }
  }
  const result = source.result;
  if (Array.isArray(result)) {
    return result;
  }
  if (typeof result === 'object' && result !== null) {
    const nested = result as Record<string, unknown>;
    if (Array.isArray(nested.list)) {
      return nested.list as unknown[];
    }
  }
  return null;
}

/** 解析单个模型的能力声明，未声明时使用渠道默认值（不猜测为 true） */
function parseCapabilities(item: Record<string, unknown>, defaults: ModelCapabilities): ModelCapabilities {
  const raw = item.capabilities ?? item.features;
  if (typeof raw !== 'object' || raw === null) {
    return defaults;
  }
  const source = raw as Record<string, unknown>;
  return {
    stream: source.stream === true,
    tools: source.tools === true,
    vision: source.vision === true,
    jsonMode: source.json_mode === true || source.jsonMode === true,
  };
}

/** 单个模型映射 */
function mapUpstreamModel(item: unknown, defaults: ModelCapabilities): UpstreamModel | null {
  if (typeof item !== 'object' || item === null) {
    return null;
  }
  const source = item as Record<string, unknown>;
  const modelKey =
    readString(source, 'id') ??
    readString(source, 'model') ??
    readString(source, 'model_key') ??
    readString(source, 'name');
  if (!modelKey) {
    return null;
  }
  const displayName =
    readString(source, 'display_name') ?? readString(source, 'displayName') ?? readString(source, 'name') ?? modelKey;
  const contextWindow =
    readNumber(source, 'context_window') ?? readNumber(source, 'contextWindow') ?? readNumber(source, 'context_length');
  return {
    modelKey,
    displayName,
    capabilities: parseCapabilities(source, defaults),
    ...(contextWindow !== null ? { contextWindow } : {}),
  };
}

/** 数字或带单位字符串转数值 */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const match = /-?\d+(?:\.\d+)?/.exec(value.replace(/,/g, ''));
    if (match) {
      const parsed = Number.parseFloat(match[0]);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

/** 递归提取积分余额（balance / total-used / data 包装） */
function extractBalance(payload: unknown, depth = 0): number | null {
  if (depth > 3) {
    return null;
  }
  const direct = toNumber(payload);
  if (direct !== null) {
    return direct;
  }
  if (typeof payload !== 'object' || payload === null) {
    return null;
  }
  const source = payload as Record<string, unknown>;
  for (const key of ['balance', 'credit', 'credits', 'remaining', 'available', 'quota', 'points']) {
    const value = toNumber(source[key]);
    if (value !== null) {
      return value;
    }
  }
  const total = toNumber(source.total);
  const used = toNumber(source.used);
  if (total !== null && used !== null) {
    return total - used;
  }
  for (const key of ['data', 'result', 'wallet', 'account']) {
    const nested = extractBalance(source[key], depth + 1);
    if (nested !== null) {
      return nested;
    }
  }
  return null;
}

/** 可配置适配器基类（Trae / CodeBuddy 共用，端点全部来自渠道配置） */
export abstract class ConfigurableAdapter implements UpstreamAdapter {
  abstract readonly channelCode: ChannelCode;

  protected readonly channel: Channel;

  constructor(channel: Channel) {
    this.channel = channel;
  }

  /** 适配器协议版本来自渠道配置 */
  get protocolVersion(): string {
    return this.channel.adapterVersion;
  }

  /** 适配器整体能力来自渠道配置（默认不声明 tools/vision） */
  get capabilities(): { streaming: boolean; tools: boolean; vision: boolean } {
    return adapterCapabilities(this.channel);
  }

  /** 构造带凭证的请求头 */
  protected headers(cred: Credential): Record<string, string> {
    return authHeaders(this.channel.authType, cred.secret, resolveUserAgent(this.channel));
  }

  /** 校验凭证并按需返回不可逆账号提示 */
  async verify(
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; reason?: string; accountHint?: string }> {
    const path = requireEndpoint(this.channel, 'verifyPath');
    const url = buildUrl(this.channel.baseUrl, path);
    const { text } = await requestJson({
      url,
      method: 'GET',
      headers: this.headers(cred),
      timeouts: { ...channelTimeouts(this.channel), totalMs: 5000 },
      signal,
    });
    if (!text.trim()) {
      return { ok: true };
    }
    const payload = parseJson(text);
    const hintRaw =
      readString(payload, 'id') ??
      readString(payload, 'user_id') ??
      readString(payload, 'account') ??
      readString(payload, 'uid');
    const accountHint = hintRaw ? (await sha256Hex(hintRaw)).slice(0, 8) : undefined;
    return { ok: true, ...(accountHint ? { accountHint } : {}) };
  }

  /** 拉取模型列表并归一化 */
  async listModels(cred: Credential, signal?: AbortSignal): Promise<UpstreamModel[]> {
    const path = requireEndpoint(this.channel, 'modelsPath');
    const url = buildUrl(this.channel.baseUrl, path);
    const { text } = await requestJson({
      url,
      method: 'GET',
      headers: this.headers(cred),
      timeouts: { ...channelTimeouts(this.channel), totalMs: 10000 },
      signal,
    });
    const payload = parseJson(text.slice(0, MAX_MODELS_BYTES));
    const items = extractModelArray(payload);
    if (!items) {
      throw new AdapterParseError('模型列表结构无法识别', truncate(text, 512));
    }
    const defaults = defaultCapabilities(this.channel);
    const models: UpstreamModel[] = [];
    for (const item of items.slice(0, 2000)) {
      const mapped = mapUpstreamModel(item, defaults);
      if (mapped) {
        models.push(mapped);
      }
    }
    return models;
  }

  /** 拉取剩余积分 */
  async getCredit(cred: Credential, signal?: AbortSignal): Promise<CreditInfo> {
    const path = requireEndpoint(this.channel, 'creditPath');
    const url = buildUrl(this.channel.baseUrl, path);
    const { text } = await requestJson({
      url,
      method: 'GET',
      headers: this.headers(cred),
      timeouts: { ...channelTimeouts(this.channel), totalMs: 5000 },
      signal,
    });
    const payload = parseJson(text);
    const balance = extractBalance(payload);
    if (balance === null) {
      throw new AdapterParseError('积分字段无法识别', truncate(text, 512));
    }
    const currencyRaw = this.channel.config.credit_currency;
    return {
      balance,
      currency: typeof currencyRaw === 'string' && currencyRaw ? currencyRaw : 'credit',
      capturedAt: Date.now(),
    };
  }

  /** 发起对话（流式返回 SSE 流） */
  async chat(
    request: NormalizedChatRequest,
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<NormalizedChatResponse | ReadableStream<Uint8Array>> {
    const path = requireEndpoint(this.channel, 'chatPath');
    const url = buildUrl(this.channel.baseUrl, path);
    const body = JSON.stringify(mapChatBody(request, defaultCapabilities(this.channel)));
    const headers = { ...this.headers(cred), 'Content-Type': 'application/json' };
    const timeouts = channelTimeouts(this.channel);
    if (request.stream) {
      return requestStream({ url, method: 'POST', headers, body, timeouts, signal });
    }
    const { text } = await requestJson({ url, method: 'POST', headers, body, timeouts, signal });
    return parseChatCompletion(text, request.model, JSON.stringify(request.messages).length);
  }

  /** 签到 */
  async checkin(cred: Credential, signal?: AbortSignal): Promise<CheckinResult> {
    const execution = await performCheckin(this.channel, cred, signal);
    return execution.result;
  }

  /** 签到状态查询 */
  async checkinStatus(
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }> {
    return performCheckinStatus(this.channel, cred, signal);
  }
}
