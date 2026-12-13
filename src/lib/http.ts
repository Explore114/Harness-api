// HTTP 通用工具：Bearer 解析、客户端 IP、加盐 IP 哈希、文本截断

import type { Context } from 'hono';
import { sha256Hex } from './crypto';

/** 解析 Authorization: Bearer 值 */
export function parseBearer(header: string | undefined | null): string | null {
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

/** 读取客户端 IP（Cloudflare 优先） */
export function clientIp(c: Context): string {
  return (
    c.req.header('CF-Connecting-IP') ??
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
    '0.0.0.0'
  );
}

/** 计算加盐 IP 摘要，避免明文落库 */
export async function hashIp(ip: string, salt: string): Promise<string> {
  return sha256Hex(`${ip}:${salt}`);
}

/** 截断文本，用于上游错误摘要 */
export function truncate(text: string, max = 512): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** 带总超时的 fetch（用于 OAuth 服务端调用） */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const external = init.signal;
  const signal = external ? AbortSignal.any([external, timeoutSignal]) : timeoutSignal;
  return fetch(url, { ...init, signal });
}

/** 从 JSON 中提取安全字符串字段 */
export function readString(source: unknown, key: string): string | null {
  if (typeof source !== 'object' || source === null) {
    return null;
  }
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 从 JSON 中提取安全数字字段 */
export function readNumber(source: unknown, key: string): number | null {
  if (typeof source !== 'object' || source === null) {
    return null;
  }
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
