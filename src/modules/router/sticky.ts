// 并发计数与粘性会话的客户端封装（绑定缺失时降级，不阻断转发）

import type { Env } from '../../config/env';
import { logEvent } from '../../lib/logger';

/** 调用 DO 并解析 JSON（绑定缺失或异常时返回 null） */
async function callDo(
  env: Env,
  name: string,
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (!env.ROUTER_DO) {
    return null;
  }
  try {
    const stub = env.ROUTER_DO.get(env.ROUTER_DO.idFromName(name));
    const response = await stub.fetch(`https://router-do${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as Record<string, unknown>;
  } catch (err) {
    logEvent('warn', 'router', 'do_call_failed', { path, error: err instanceof Error ? err.message : 'unknown' });
    return null;
  }
}

/** 申请账号并发槽位；DO 不可用时放行 */
export async function acquireAccountSlot(env: Env, accountId: string, limit: number): Promise<boolean> {
  const result = await callDo(env, `account:${accountId}`, '/acquire', { limit });
  if (result === null) {
    return true;
  }
  return result.ok === true;
}

/** 释放账号并发槽位 */
export async function releaseAccountSlot(env: Env, accountId: string): Promise<void> {
  await callDo(env, `account:${accountId}`, '/release', {});
}

/** 读取会话粘性账号 */
export async function getStickyAccount(env: Env, sessionKey: string): Promise<string | null> {
  const result = await callDo(env, 'sticky', '/sticky/get', { key: sessionKey });
  const accountId = result?.accountId;
  return typeof accountId === 'string' && accountId.length > 0 ? accountId : null;
}

/** 写入会话粘性账号 */
export async function setStickyAccount(
  env: Env,
  sessionKey: string,
  accountId: string,
  ttlSec: number,
): Promise<void> {
  await callDo(env, 'sticky', '/sticky/set', { key: sessionKey, accountId, ttlSec });
}
