// API Key 服务：创建（明文仅返回一次）、列表、吊销、鉴权解析（KV 缓存 60s）

import type { Env } from '../../config/env';
import type { ApiKeyDTO, ApiKeyPrincipal } from '../../contracts/api';
import type { ApiKeyRecord } from '../../contracts/types';
import { randomBase62, sha256Hex } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { ulid } from '../../lib/ulid';
import {
  findApiKeyByHash,
  findApiKeyById,
  insertApiKey,
  listApiKeyRows,
  mapApiKey,
  revokeApiKeyRow,
} from './repo';

/** API Key 格式：sk-relay- + 32 位 base62 */
const KEY_PATTERN = /^sk-relay-[0-9A-Za-z]{32}$/;

/** 领域对象转 DTO（绝不含 key_hash） */
export function toApiKeyDto(record: ApiKeyRecord): ApiKeyDTO {
  return {
    id: record.id,
    user_id: record.userId,
    name: record.name,
    key_prefix: record.keyPrefix,
    status: record.status,
    rpm_limit: record.rpmLimit,
    tpm_limit: record.tpmLimit,
    daily_credit_limit: record.dailyCreditLimit,
    allowed_channels: record.allowedChannels,
    allowed_models: record.allowedModels,
    total_credit_used: record.totalCreditUsed,
    expires_at: record.expiresAt,
    last_used_at: record.lastUsedAt,
    created_at: 0,
  };
}

/** 转鉴权主体 */
function toPrincipal(record: ApiKeyRecord): ApiKeyPrincipal {
  return {
    id: record.id,
    userId: record.userId,
    name: record.name,
    status: record.status,
    rpmLimit: record.rpmLimit,
    tpmLimit: record.tpmLimit,
    dailyCreditLimit: record.dailyCreditLimit,
    allowedChannels: record.allowedChannels,
    allowedModels: record.allowedModels,
    totalCreditUsed: record.totalCreditUsed,
    expiresAt: record.expiresAt,
  };
}

/** 创建 API Key，明文只在创建响应中返回一次 */
export async function createApiKey(
  env: Env,
  input: {
    userId: string;
    name: string;
    rpmLimit: number;
    tpmLimit: number;
    dailyCreditLimit: number;
    allowedChannels?: string[] | null;
    allowedModels?: string[] | null;
    expiresAt?: number | null;
  },
): Promise<{ id: string; key: string; keyPrefix: string; name: string; expiresAt: number | null }> {
  const plaintext = `sk-relay-${randomBase62(32)}`;
  const keyHash = await sha256Hex(plaintext);
  const id = ulid();
  await insertApiKey(env.DB, {
    id,
    userId: input.userId,
    name: input.name,
    keyPrefix: plaintext.slice(0, 12),
    keyHash,
    rpmLimit: input.rpmLimit,
    tpmLimit: input.tpmLimit,
    dailyCreditLimit: input.dailyCreditLimit,
    allowedChannels: input.allowedChannels ?? null,
    allowedModels: input.allowedModels ?? null,
    expiresAt: input.expiresAt ?? null,
    now: Date.now(),
  });
  return {
    id,
    key: plaintext,
    keyPrefix: plaintext.slice(0, 12),
    name: input.name,
    expiresAt: input.expiresAt ?? null,
  };
}

/** 分页列出 Key */
export async function listApiKeys(
  env: Env,
  filter: { userId?: string; cursor?: string; limit: number },
): Promise<{ items: ApiKeyDTO[]; nextCursor: string | null }> {
  const rows = await listApiKeyRows(env.DB, filter);
  const hasMore = rows.length > filter.limit;
  const page = hasMore ? rows.slice(0, filter.limit) : rows;
  const items = page.map((row) => {
    const dto = toApiKeyDto(mapApiKey(row));
    dto.created_at = row.created_at;
    return dto;
  });
  return { items, nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null };
}

/** 吊销 Key 并清理缓存 */
export async function revokeApiKey(env: Env, id: string): Promise<void> {
  const record = await findApiKeyById(env.DB, id);
  if (!record) {
    throw new AppError(4001, 'API Key 不存在');
  }
  const changes = await revokeApiKeyRow(env.DB, id);
  if (changes === 0) {
    throw new AppError(4001, 'API Key 已处于非激活状态');
  }
  try {
    await env.KV_STATE.delete(`apikey:${record.keyHash}`);
  } catch {
    // 缓存删除失败时等待 TTL 过期
  }
}

/** 解析并校验 API Key（格式 → KV 缓存 → 查库 → 状态/过期） */
export async function resolveApiKey(env: Env, raw: string): Promise<ApiKeyPrincipal> {
  if (!KEY_PATTERN.test(raw)) {
    throw new AppError(1002, 'API Key 无效');
  }
  const keyHash = await sha256Hex(raw);
  const cacheKey = `apikey:${keyHash}`;
  try {
    const cached = await env.KV_STATE.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as ApiKeyPrincipal;
    }
  } catch {
    // KV 不可用时直接查库
  }
  const record = await findApiKeyByHash(env.DB, keyHash);
  if (!record) {
    throw new AppError(1002, 'API Key 无效');
  }
  if (record.status === 'revoked') {
    throw new AppError(1002, 'API Key 已吊销');
  }
  const now = Date.now();
  if (record.status === 'expired' || (record.expiresAt !== null && record.expiresAt <= now)) {
    throw new AppError(1003, 'API Key 已过期');
  }
  if (record.status !== 'active') {
    throw new AppError(1002, 'API Key 无效');
  }
  const principal = toPrincipal(record);
  try {
    await env.KV_STATE.put(cacheKey, JSON.stringify(principal), { expirationTtl: 60 });
  } catch {
    // 缓存写入失败不影响鉴权
  }
  return principal;
}
