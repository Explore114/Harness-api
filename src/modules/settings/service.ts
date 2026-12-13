// 系统配置读取：带默认值与 KV 短缓存（60s），KV 异常时回退数据库

import type { Env } from '../../config/env';
import { logEvent } from '../../lib/logger';
import { findSettingValue, upsertSetting } from './repo';

/** 配置默认值（与 PRD 8.2 关键配置项一致） */
export const SETTING_DEFAULTS: Record<string, unknown> = {
  'router.weights': { credit: 0.45, avail: 0.2, latency: 0.15, reliab: 0.2 },
  'router.min_credit': 5,
  'router.stale_seconds': 600,
  'router.sticky_ttl_sec': 600,
  'relay.max_attempts': 3,
  'relay.timeout_total_ms': 300000,
  'sync.model_interval_min': 360,
  'sync.credit_interval_min': 30,
  'checkin.enabled': true,
  'checkin.jitter_max_sec': 1800,
  'checkin.max_concurrent_per_channel': 5,
  'checkin.precheck_status': false,
  'auth.state_ttl_sec': 600,
  'auth.persist_refresh_token': false,
  'auth.auto_provision': false,
  'auth.session_ttl_sec': 7200,
  'auth.strict_ua_bind': true,
};

/** 读取单个配置（KV 缓存 60s） */
export async function getSetting<T>(env: Env, key: string, fallback: T): Promise<T> {
  const cacheKey = `setting:${key}`;
  try {
    const cached = await env.KV_STATE.get(cacheKey);
    if (cached !== null) {
      return JSON.parse(cached) as T;
    }
  } catch {
    // KV 不可用时继续读数据库
  }
  try {
    const raw = await findSettingValue(env.DB, key);
    const value = raw === null ? fallback : (JSON.parse(raw) as T);
    try {
      await env.KV_STATE.put(cacheKey, JSON.stringify(value), { expirationTtl: 60 });
    } catch {
      // 缓存失败不影响读取
    }
    return value;
  } catch (err) {
    logEvent('warn', 'settings', 'read_failed', { key, error: err instanceof Error ? err.message : 'unknown' });
    return fallback;
  }
}

/** 读取数字配置 */
export async function getNumberSetting(env: Env, key: string, fallback: number): Promise<number> {
  const value = await getSetting<unknown>(env, key, fallback);
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 读取布尔配置 */
export async function getBooleanSetting(env: Env, key: string, fallback: boolean): Promise<boolean> {
  const value = await getSetting<unknown>(env, key, fallback);
  return typeof value === 'boolean' ? value : fallback;
}

/** 路由权重 */
export interface RouterWeights {
  credit: number;
  avail: number;
  latency: number;
  reliab: number;
}

/** 路由相关配置 */
export interface RouterSettings {
  weights: RouterWeights;
  minCredit: number;
  staleSeconds: number;
  stickyTtlSec: number;
  maxAttempts: number;
}

/** 读取路由配置 */
export async function getRouterSettings(env: Env): Promise<RouterSettings> {
  const weights = await getSetting<Partial<RouterWeights>>(env, 'router.weights', {
    credit: 0.45,
    avail: 0.2,
    latency: 0.15,
    reliab: 0.2,
  });
  return {
    weights: {
      credit: weights.credit ?? 0.45,
      avail: weights.avail ?? 0.2,
      latency: weights.latency ?? 0.15,
      reliab: weights.reliab ?? 0.2,
    },
    minCredit: await getNumberSetting(env, 'router.min_credit', 5),
    staleSeconds: await getNumberSetting(env, 'router.stale_seconds', 600),
    stickyTtlSec: await getNumberSetting(env, 'router.sticky_ttl_sec', 600),
    maxAttempts: await getNumberSetting(env, 'relay.max_attempts', 3),
  };
}

/** 签到配置 */
export interface CheckinSettings {
  enabled: boolean;
  jitterMaxSec: number;
  maxConcurrentPerChannel: number;
  precheckStatus: boolean;
}

/** 读取签到配置 */
export async function getCheckinSettings(env: Env): Promise<CheckinSettings> {
  return {
    enabled: await getBooleanSetting(env, 'checkin.enabled', true),
    jitterMaxSec: await getNumberSetting(env, 'checkin.jitter_max_sec', 1800),
    maxConcurrentPerChannel: await getNumberSetting(env, 'checkin.max_concurrent_per_channel', 5),
    precheckStatus: await getBooleanSetting(env, 'checkin.precheck_status', false),
  };
}

/** 认证配置 */
export interface AuthSettings {
  stateTtlSec: number;
  sessionTtlSec: number;
  autoProvision: boolean;
  persistRefreshToken: boolean;
  strictUaBind: boolean;
  provider: string;
}

/** 读取认证配置 */
export async function getAuthSettings(env: Env): Promise<AuthSettings> {
  return {
    stateTtlSec: await getNumberSetting(env, 'auth.state_ttl_sec', 600),
    sessionTtlSec: await getNumberSetting(env, 'auth.session_ttl_sec', 7200),
    autoProvision: await getBooleanSetting(env, 'auth.auto_provision', false),
    persistRefreshToken: await getBooleanSetting(env, 'auth.persist_refresh_token', false),
    strictUaBind: await getBooleanSetting(env, 'auth.strict_ua_bind', true),
    provider: await getSetting<string>(env, 'auth.provider', 'hopex-unified'),
  };
}

/** 批量更新配置并失效缓存 */
export async function updateSettings(
  env: Env,
  values: Record<string, unknown>,
  actorId: string,
): Promise<void> {
  const now = Date.now();
  for (const [key, value] of Object.entries(values)) {
    await upsertSetting(env.DB, {
      key,
      valueJson: JSON.stringify(value),
      description: null,
      updatedBy: actorId,
      now,
    });
    try {
      await env.KV_STATE.delete(`setting:${key}`);
    } catch {
      // 缓存删除失败时等待 TTL 过期
    }
  }
}
