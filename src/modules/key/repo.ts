// API Key 仓储（api_keys，库内只存哈希与前缀）

import type { ApiKeyRecord, ApiKeyStatus } from '../../contracts/types';

/** API Key 行 */
export interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  status: string;
  rpm_limit: number;
  tpm_limit: number;
  daily_credit_limit: number;
  allowed_channels: string | null;
  allowed_models: string | null;
  total_credit_used: number;
  expires_at: number | null;
  last_used_at: number | null;
  created_at: number;
}

/** JSON 数组解析（非法值按 null 处理） */
function parseJsonArray(value: string | null): string[] | null {
  if (!value) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : null;
  } catch {
    return null;
  }
}

/** 行转领域对象 */
export function mapApiKey(row: ApiKeyRow): ApiKeyRecord {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    keyHash: row.key_hash,
    status: row.status as ApiKeyStatus,
    rpmLimit: row.rpm_limit,
    tpmLimit: row.tpm_limit,
    dailyCreditLimit: row.daily_credit_limit,
    allowedChannels: parseJsonArray(row.allowed_channels),
    allowedModels: parseJsonArray(row.allowed_models),
    totalCreditUsed: row.total_credit_used,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

/** 插入 API Key */
export async function insertApiKey(
  db: D1Database,
  input: {
    id: string;
    userId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    rpmLimit: number;
    tpmLimit: number;
    dailyCreditLimit: number;
    allowedChannels: string[] | null;
    allowedModels: string[] | null;
    expiresAt: number | null;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO api_keys
        (id, user_id, name, key_prefix, key_hash, status, rpm_limit, tpm_limit, daily_credit_limit,
         allowed_channels, allowed_models, total_credit_used, expires_at, last_used_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, 0, ?, NULL, ?)`,
    )
    .bind(
      input.id,
      input.userId,
      input.name,
      input.keyPrefix,
      input.keyHash,
      input.rpmLimit,
      input.tpmLimit,
      input.dailyCreditLimit,
      input.allowedChannels ? JSON.stringify(input.allowedChannels) : null,
      input.allowedModels ? JSON.stringify(input.allowedModels) : null,
      input.expiresAt,
      input.now,
    )
    .run();
}

/** 按哈希查询 Key */
export async function findApiKeyByHash(db: D1Database, keyHash: string): Promise<ApiKeyRecord | null> {
  const row = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ?').bind(keyHash).first<ApiKeyRow>();
  return row ? mapApiKey(row) : null;
}

/** 按 ID 查询 Key */
export async function findApiKeyById(db: D1Database, id: string): Promise<ApiKeyRecord | null> {
  const row = await db.prepare('SELECT * FROM api_keys WHERE id = ?').bind(id).first<ApiKeyRow>();
  return row ? mapApiKey(row) : null;
}

/** 游标分页列出 Key */
export async function listApiKeyRows(
  db: D1Database,
  filter: { userId?: string; cursor?: string; limit: number },
): Promise<ApiKeyRow[]> {
  const clauses: string[] = [];
  const binds: unknown[] = [];
  if (filter.userId) {
    clauses.push('user_id = ?');
    binds.push(filter.userId);
  }
  if (filter.cursor) {
    clauses.push('id < ?');
    binds.push(filter.cursor);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await db
    .prepare(`SELECT * FROM api_keys ${where} ORDER BY id DESC LIMIT ?`)
    .bind(...binds, filter.limit + 1)
    .all<ApiKeyRow>();
  return result.results ?? [];
}

/** 吊销 Key */
export async function revokeApiKeyRow(db: D1Database, id: string): Promise<number> {
  const result = await db
    .prepare("UPDATE api_keys SET status = 'revoked' WHERE id = ? AND status = 'active'")
    .bind(id)
    .run();
  return result.meta.changes ?? 0;
}

/** 累加 Key 用量并刷新最后使用时间 */
export async function addKeyUsage(
  db: D1Database,
  input: { id: string; creditCost: number; now: number },
): Promise<void> {
  await db
    .prepare('UPDATE api_keys SET total_credit_used = total_credit_used + ?, last_used_at = ? WHERE id = ?')
    .bind(input.creditCost, input.now, input.id)
    .run();
}
