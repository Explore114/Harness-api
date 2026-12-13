// 限流中间件：Key 级 RPM/TPM 固定窗口 + 登录入口 IP 级限流（KV 不可用时放行）

import type { MiddlewareHandler } from 'hono';
import { readConfig } from '../config/env';
import { AppError } from '../lib/errors';
import { clientIp, hashIp } from '../lib/http';
import { logEvent } from '../lib/logger';
import { acquireCounter } from '../lib/counter';
import type { AppContext } from './context';

/** 距下一分钟窗口的秒数（至少 1） */
function retryAfterSeconds(now: number): number {
  return Math.max(1, 60 - (Math.floor(now / 1000) % 60));
}

/** Key 级 RPM / TPM 限流（固定窗口，60s） */
export const keyRateLimit: MiddlewareHandler<AppContext> = async (c, next) => {
  const key = c.get('apiKey');
  if (!key) {
    throw new AppError(1001, '未提供凭证');
  }
  const now = Date.now();
  const bucket = Math.floor(now / 60000);
  const retryAfter = String(retryAfterSeconds(now));
  const headers = { 'Retry-After': retryAfter };

  const rpmAllowed = await acquireCounter(c.env.KV_STATE, `rl:rpm:${key.id}:${bucket}`, key.rpmLimit, 120);
  if (!rpmAllowed) {
    throw new AppError(1004, '请求频率超限', { headers });
  }

  // TPM 预检：按请求体字节数 / 4 估算 token
  const contentLength = Number(c.req.header('Content-Length') ?? '0');
  const estimatedTokens = Number.isFinite(contentLength) ? Math.ceil(contentLength / 4) : 0;
  if (estimatedTokens > 0) {
    const tpmAllowed = await acquireCounter(
      c.env.KV_STATE,
      `rl:tpm:${key.id}:${bucket}`,
      key.tpmLimit,
      120,
      estimatedTokens,
    );
    if (!tpmAllowed) {
      throw new AppError(1004, 'Token 配额超限', { headers });
    }
  }
  await next();
};

/** 登录入口 IP 级限流（防爆破） */
export const loginRateLimit: MiddlewareHandler<AppContext> = async (c, next) => {
  try {
    const config = readConfig(c.env);
    const ipHash = await hashIp(clientIp(c), config.ipSalt);
    const bucket = Math.floor(Date.now() / 60000);
    const allowed = await acquireCounter(c.env.KV_STATE, `rl:login:${ipHash}:${bucket}`, 20, 120);
    if (!allowed) {
      throw new AppError(1004, '登录请求过于频繁', {
        headers: { 'Retry-After': String(retryAfterSeconds(Date.now())) },
      });
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    logEvent('warn', 'auth', 'login_ratelimit_degraded', {
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
  await next();
};
