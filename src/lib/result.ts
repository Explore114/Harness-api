// 统一响应体构造

import type { ApiEnvelope, Paginated } from '../contracts/api';

/** 构造成功响应 */
export function ok<T>(data: T, traceId: string, message = 'ok'): ApiEnvelope<T> {
  return { code: 0, message, data, trace_id: traceId };
}

/** 构造失败响应 */
export function fail(code: number, message: string, traceId: string): ApiEnvelope<null> {
  return { code, message, data: null, trace_id: traceId };
}

/** 构造游标分页响应 */
export function paginated<T>(items: T[], nextCursor: string | null): Paginated<T> {
  return { items, next_cursor: nextCursor };
}
