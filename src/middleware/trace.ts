// 链路追踪中间件：接受入站 X-Trace-Id，缺失则生成 ULID，并回写响应头

import type { MiddlewareHandler } from 'hono';
import type { AppContext } from './context';
import { ulid } from '../lib/ulid';

/** 校验入站 trace_id 合法性（防止日志注入） */
function sanitizeIncoming(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(trimmed) ? trimmed : null;
}

/** trace 中间件 */
export const traceMiddleware: MiddlewareHandler<AppContext> = async (c, next) => {
  const traceId = sanitizeIncoming(c.req.header('X-Trace-Id')) ?? ulid();
  c.set('traceId', traceId);
  await next();
  c.header('X-Trace-Id', traceId);
};
