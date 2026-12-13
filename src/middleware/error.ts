// 统一错误处理：业务异常转统一响应体，未知异常记服务端日志但不返回 stack

import type { Context } from 'hono';
import type { AppContext } from './context';
import { isAppError } from '../lib/errors';
import { logEvent } from '../lib/logger';
import { ulid } from '../lib/ulid';

/** 构造统一错误响应（不返回 stack 与内部细节） */
function buildResponse(
  code: number,
  message: string,
  traceId: string,
  httpStatus: number,
  details: unknown,
  headers: Record<string, string>,
): Response {
  const body = JSON.stringify({
    code,
    message,
    data: details ?? null,
    trace_id: traceId,
  });
  return new Response(body, {
    status: httpStatus,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Trace-Id': traceId, ...headers },
  });
}

/** Hono onError 处理器 */
export function handleError(err: Error, c: Context<AppContext>): Response {
  const traceId = c.get('traceId') ?? ulid();
  if (isAppError(err)) {
    return buildResponse(err.code, err.message, traceId, err.httpStatus, err.details, err.headers);
  }
  logEvent('error', 'http', 'unhandled_error', {
    trace_id: traceId,
    path: c.req.path,
    method: c.req.method,
    message: err.message,
    stack: err.stack ?? null,
  });
  return buildResponse(5001, '平台内部错误', traceId, 500, null, {});
}

/** Hono notFound 处理器 */
export function handleNotFound(c: Context<AppContext>): Response {
  const traceId = c.get('traceId') ?? ulid();
  return buildResponse(4001, '接口不存在', traceId, 404, null, {});
}
