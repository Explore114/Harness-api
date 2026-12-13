// 签到请求与结果识别：文案/JSON 双通道解析，无法识别一律 3004（禁止猜测成功）

import type { Channel, CheckinResult } from '../../contracts/types';
import type { Credential } from '../../contracts/adapter';
import { readNumber, readString, truncate } from '../../lib/http';
import { AdapterParseError } from '../errors';
import { authHeaders, requestJson } from '../http';
import {
  buildCheckinRequest,
  buildUrl,
  channelTimeouts,
  requireEndpoint,
  resolveCheckinBaseUrl,
  resolveUserAgent,
} from './endpoints';

/** 签到执行结果（含原始摘要用于审计） */
export interface CheckinExecution {
  result: CheckinResult;
  httpStatus: number;
  excerpt: string;
}

/** 识别「今日已签到」语义 */
function looksSkipped(text: string): boolean {
  return /已签到|今日已签|已签|重复签到|签到重复|already|duplicate|signed\s*in/i.test(text);
}

/** 识别「签到成功」语义 */
function looksSuccess(text: string): boolean {
  return /签到成功|领取成功|领取|获得|成功|\+\s*\d+/i.test(text);
}

/** 从 JSON 响应中读取布尔语义字段 */
function readFlag(source: Record<string, unknown>, keys: string[]): boolean | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'boolean') {
      return value;
    }
  }
  return null;
}

/** 识别签到结果：skipped → success → failed，无法识别抛 3004 */
export function classifyCheckinResponse(text: string): CheckinResult {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new AdapterParseError('签到响应为空');
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    parsed = null;
  }
  if (typeof parsed === 'object' && parsed !== null) {
    const payload = parsed as Record<string, unknown>;
    const nested =
      typeof payload.data === 'object' && payload.data !== null
        ? (payload.data as Record<string, unknown>)
        : payload;
    const already = readFlag(nested, ['already_checked_in', 'already_checked', 'checked_in', 'already']);
    if (already === true) {
      return { outcome: 'skipped', message: readString(payload, 'message') ?? undefined };
    }
    const success = readFlag(nested, ['success', 'ok']);
    const code = payload.code;
    if (success === true || code === 0 || code === '0') {
      const credits = readNumber(nested, 'credits') ?? readNumber(nested, 'reward') ?? readNumber(payload, 'credits');
      return {
        outcome: 'success',
        message: readString(payload, 'message') ?? undefined,
        ...(credits !== null ? { creditsAfter: credits } : {}),
      };
    }
    if (success === false) {
      return {
        outcome: 'failed',
        message: readString(payload, 'message') ?? readString(payload, 'error') ?? '上游拒绝签到',
      };
    }
    const message = readString(payload, 'message') ?? readString(payload, 'msg') ?? '';
    if (looksSkipped(message)) {
      return { outcome: 'skipped', message };
    }
    if (message && looksSuccess(message)) {
      return { outcome: 'success', message };
    }
  } else {
    if (looksSkipped(trimmed)) {
      return { outcome: 'skipped', message: truncate(trimmed, 128) };
    }
    if (looksSuccess(trimmed)) {
      return { outcome: 'success', message: truncate(trimmed, 128) };
    }
  }
  throw new AdapterParseError('签到结果无法识别', truncate(trimmed, 512));
}

/** 执行签到（POST {checkin_base_url}{checkinPath}，总超时 30s） */
export async function performCheckin(
  channel: Channel,
  cred: Credential,
  signal?: AbortSignal,
): Promise<CheckinExecution> {
  const path = requireEndpoint(channel, 'checkinPath');
  const url = buildUrl(resolveCheckinBaseUrl(channel), path);
  const request = buildCheckinRequest(channel);
  const headers = authHeaders(channel.authType, cred.secret, resolveUserAgent(channel));
  if (request.body !== undefined && request.contentType) {
    headers['Content-Type'] = request.contentType;
  }
  const timeouts = { ...channelTimeouts(channel), totalMs: 30_000 };
  const { status, text } = await requestJson({
    url,
    method: request.method,
    headers,
    body: request.body,
    timeouts,
    signal,
  });
  return {
    result: classifyCheckinResponse(text),
    httpStatus: status,
    excerpt: truncate(text, 512),
  };
}

/** 查询今日签到状态（保持原样失败语义，由调用方降级） */
export async function performCheckinStatus(
  channel: Channel,
  cred: Credential,
  signal?: AbortSignal,
): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }> {
  const path = requireEndpoint(channel, 'checkinStatusPath');
  const url = buildUrl(resolveCheckinBaseUrl(channel), path);
  const headers = authHeaders(channel.authType, cred.secret, resolveUserAgent(channel));
  const { text } = await requestJson({
    url,
    method: 'GET',
    headers,
    timeouts: { ...channelTimeouts(channel), totalMs: 5000 },
    signal,
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new AdapterParseError('签到状态响应不是合法 JSON', truncate(text, 512));
  }
  const payload =
    typeof parsed === 'object' && parsed !== null
      ? ((typeof (parsed as Record<string, unknown>).data === 'object'
          ? (parsed as Record<string, unknown>).data
          : parsed) as Record<string, unknown>)
      : {};
  const checkedIn = readFlag(payload, ['checked_in', 'checkedIn', 'signed', 'today_checked', 'is_checked']);
  if (checkedIn === null) {
    throw new AdapterParseError('签到状态字段无法识别', truncate(text, 512));
  }
  const lastCheckinAt = readNumber(payload, 'last_checkin_at') ?? readNumber(payload, 'lastCheckinAt');
  const reward = readNumber(payload, 'reward');
  return {
    checkedIn,
    ...(lastCheckinAt !== null ? { lastCheckinAt } : {}),
    ...(reward !== null ? { reward } : {}),
  };
}
