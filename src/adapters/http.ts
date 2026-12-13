// 适配器 HTTP 封装：三层超时（连接/空闲/总）、凭证注入、状态码映射、JSON 解析

import type { AuthType } from '../contracts/types';
import { truncate } from '../lib/http';
import {
  AdapterParseError,
  AdapterError,
  UpstreamTimeoutError,
  mapStatusToError,
} from './errors';

/** 超时配置 */
export interface TimeoutConfig {
  connectMs: number;
  idleMs: number;
  totalMs: number;
}

/** 请求参数 */
export interface UpstreamRequestOptions {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeouts: TimeoutConfig;
  signal?: AbortSignal;
}

/** 构造凭证请求头 */
export function authHeaders(type: AuthType, secret: string, userAgent: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': userAgent,
    Accept: 'application/json',
  };
  if (type === 'cookie') {
    headers.Cookie = secret;
  } else {
    headers.Authorization = `Bearer ${secret}`;
  }
  return headers;
}

/** 合并外部信号与内部控制器 */
function mergeSignal(external: AbortSignal | undefined, internal: AbortSignal): AbortSignal {
  return external ? AbortSignal.any([external, internal]) : internal;
}

/** 带连接与总超时的 fetch 并读取完整文本 */
async function timedFetchText(options: UpstreamRequestOptions): Promise<{
  status: number;
  ok: boolean;
  text: string;
  retryAfter: string | null;
}> {
  const controller = new AbortController();
  let timedOut = false;
  let connectPhase = true;
  const connectTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeouts.connectMs);
  const totalTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeouts.totalMs);

  try {
    const response = await fetch(options.url, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      signal: mergeSignal(options.signal, controller.signal),
    });
    connectPhase = false;
    clearTimeout(connectTimer);
    const text = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      text,
      retryAfter: response.headers.get('Retry-After'),
    };
  } catch (err) {
    if (timedOut) {
      throw new UpstreamTimeoutError(connectPhase ? '上游连接超时' : '上游请求超时');
    }
    if (err instanceof AdapterError) {
      throw err;
    }
    throw new UpstreamTimeoutError('上游网络异常');
  } finally {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
  }
}

/** 请求 JSON 并映射状态码错误 */
export async function requestJson(options: UpstreamRequestOptions): Promise<{ status: number; text: string }> {
  const result = await timedFetchText(options);
  if (!result.ok) {
    throw mapStatusToError(result.status, truncate(result.text, 512), result.retryAfter);
  }
  return { status: result.status, text: result.text };
}

/** 解析 JSON 文本，失败抛 AdapterParseError */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AdapterParseError('上游响应不是合法 JSON', truncate(text, 512));
  }
}

/** 打开 SSE/流式响应：连接超时 + 空闲超时 + 总超时 */
export async function requestStream(options: UpstreamRequestOptions): Promise<ReadableStream<Uint8Array>> {
  const controller = new AbortController();
  let timedOut = false;
  let connectPhase = true;
  const connectTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeouts.connectMs);
  const totalTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeouts.totalMs);

  let response: Response;
  try {
    response = await fetch(options.url, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      signal: mergeSignal(options.signal, controller.signal),
    });
  } catch {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    throw new UpstreamTimeoutError(connectPhase ? '上游连接超时' : '上游请求超时');
  }
  connectPhase = false;
  clearTimeout(connectTimer);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    clearTimeout(totalTimer);
    throw mapStatusToError(response.status, truncate(text, 512), response.headers.get('Retry-After'));
  }
  if (!response.body) {
    clearTimeout(totalTimer);
    throw new AdapterParseError('上游未返回响应体');
  }

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const clearIdle = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armIdle = (): void => {
    clearIdle();
    idleTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeouts.idleMs);
  };

  armIdle();
  return response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, streamController) {
        armIdle();
        streamController.enqueue(chunk);
      },
      flush() {
        clearIdle();
        clearTimeout(totalTimer);
      },
      cancel() {
        clearIdle();
        clearTimeout(totalTimer);
        if (timedOut) {
          controller.abort();
        }
      },
    }),
  );
}
