// Mock 适配器：离线开发与测试的唯一依赖（可配置延迟、失败率、积分、签到结果）

import type { CheckinProviderAdapter, Credential } from '../../contracts/adapter';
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
import { ulid } from '../../lib/ulid';
import { UpstreamServerError } from '../errors';
import { estimateTokens } from '../shared/chat';

/** Mock 可注入选项 */
export interface MockOptions {
  latencyMs?: number;
  failRate?: number;
  creditBalance?: number;
  checkinOutcome?: 'success' | 'skipped' | 'failed';
  verifyOk?: boolean;
  streamFailAfter?: number;
  models?: UpstreamModel[];
}

/** 默认模型集 */
const DEFAULT_MODELS: UpstreamModel[] = [
  { modelKey: 'mock-small', displayName: 'Mock Small', capabilities: caps(false, false) },
  { modelKey: 'mock-large', displayName: 'Mock Large', capabilities: caps(true, false) },
  { modelKey: 'mock-vision', displayName: 'Mock Vision', capabilities: caps(false, true) },
];

/** 构造能力集合 */
function caps(tools: boolean, vision: boolean): ModelCapabilities {
  return { stream: true, tools, vision, jsonMode: true };
}

/** 读取 mock 配置 */
function readOptions(channel: Channel): MockOptions {
  const raw = channel.config.mock_options;
  return typeof raw === 'object' && raw !== null ? (raw as MockOptions) : {};
}

/** 简单延迟（仅 Mock 使用，生产适配器禁止 sleep） */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** SSE 编码 */
function sse(payload: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`);
}

/** Mock 适配器 */
export class MockAdapter implements CheckinProviderAdapter {
  readonly channelCode: ChannelCode;

  readonly provider: 'trae' | 'workbuddy';

  readonly protocolVersion = 'mock-1';

  readonly capabilities = { streaming: true, tools: true, vision: true };

  private readonly options: MockOptions;

  private credit: number;

  private checkinCalls = 0;

  constructor(channel: Channel) {
    this.channelCode = channel.code;
    this.provider = channel.checkinProvider === 'workbuddy' ? 'workbuddy' : 'trae';
    this.options = readOptions(channel);
    this.credit = this.options.creditBalance ?? 1000;
  }

  /** 模拟网络延迟 */
  private async simulate(): Promise<void> {
    const latency = this.options.latencyMs ?? 0;
    if (latency > 0) {
      await sleep(latency);
    }
    if ((this.options.failRate ?? 0) > 0 && Math.random() < (this.options.failRate ?? 0)) {
      throw new UpstreamServerError('mock upstream failure', 500);
    }
  }

  /** 校验凭证 */
  async verify(): Promise<{ ok: boolean; reason?: string; accountHint?: string }> {
    await this.simulate();
    if (this.options.verifyOk === false) {
      return { ok: false, reason: 'mock verify failed' };
    }
    return { ok: true, accountHint: 'mock0001' };
  }

  /** 模型列表 */
  async listModels(): Promise<UpstreamModel[]> {
    await this.simulate();
    return this.options.models ?? DEFAULT_MODELS;
  }

  /** 剩余积分 */
  async getCredit(): Promise<CreditInfo> {
    await this.simulate();
    return { balance: this.credit, currency: 'mock', capturedAt: Date.now() };
  }

  /** 对话 */
  async chat(
    request: NormalizedChatRequest,
    _cred: Credential,
    signal?: AbortSignal,
  ): Promise<NormalizedChatResponse | ReadableStream<Uint8Array>> {
    await this.simulate();
    const lastUser = [...request.messages].reverse().find((message) => message.role === 'user');
    const promptText =
      typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '');
    const content = `mock response from ${request.model}: ${promptText.slice(0, 64)}`;
    const promptTokens = estimateTokens(JSON.stringify(request.messages).length);
    const completionTokens = estimateTokens(content.length);
    this.credit = Math.max(0, this.credit - (promptTokens + completionTokens) / 1000);

    if (!request.stream) {
      return {
        id: ulid(),
        model: request.model,
        content,
        usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens, estimated: true },
        finishReason: 'stop',
        raw: { mock: true },
      };
    }
    const id = ulid();
    const parts = [content.slice(0, 16), content.slice(16, 40), content.slice(40)];
    const failAfter = this.options.streamFailAfter;
    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        try {
          let sent = 0;
          for (const part of parts) {
            if (!part) {
              continue;
            }
            if (signal?.aborted) {
              throw new Error('aborted');
            }
            if (failAfter !== undefined && sent >= failAfter) {
              controller.error(new UpstreamServerError('mock stream interrupted', 500));
              return;
            }
            controller.enqueue(
              sse({ id, object: 'chat.completion.chunk', model: request.model, choices: [{ index: 0, delta: { content: part } }] }),
            );
            sent += 1;
            await sleep(5);
          }
          controller.enqueue(
            sse({
              id,
              object: 'chat.completion.chunk',
              model: request.model,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
            }),
          );
          controller.enqueue(sse('[DONE]'));
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });
  }

  /** 签到：默认第一次成功，重复调用返回 skipped */
  async checkin(): Promise<CheckinResult> {
    await this.simulate();
    this.checkinCalls += 1;
    const outcome = this.options.checkinOutcome ?? 'success';
    if (outcome === 'failed') {
      return { outcome: 'failed', message: 'mock checkin failed' };
    }
    if (outcome === 'skipped' || this.checkinCalls > 1) {
      return { outcome: 'skipped', message: 'already checked in' };
    }
    const before = this.credit;
    this.credit += 10;
    return { outcome: 'success', creditsBefore: before, creditsAfter: this.credit, message: 'mock +10' };
  }

  /** 签到状态 */
  async checkinStatus(): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }> {
    return { checkedIn: this.checkinCalls > 0, reward: this.checkinCalls > 0 ? 10 : 0 };
  }
}
