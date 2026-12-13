// 上游账号仓储（upstream_accounts）

import type { AccountStatus, UpstreamAccount } from '../../contracts/types';

/** 账号行（含渠道编码） */
export interface AccountRow {
  id: string;
  channel_id: string;
  channel_code: string;
  label: string;
  external_hint: string | null;
  credential_type: string;
  credential_cipher: string;
  credential_key_id: string;
  credential_fingerprint: string;
  checkin_credential_cipher: string | null;
  checkin_credential_key_id: string | null;
  status: string;
  status_reason: string | null;
  credit_balance: number;
  credit_updated_at: number | null;
  avg_daily_consume: number;
  weight: number;
  concurrency_limit: number;
  cooldown_until: number | null;
  success_count: number;
  failure_count: number;
  consecutive_failures: number;
  last_error_code: string | null;
  last_error_at: number | null;
  last_latency_ms: number | null;
  auto_checkin_enabled: number;
  routable: number;
  last_checkin_at: number | null;
  checkin_fail_streak: number;
  tags: string | null;
  notes: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

/** 行转领域对象 */
export function mapAccount(row: AccountRow): UpstreamAccount {
  return {
    id: row.id,
    channelId: row.channel_id,
    label: row.label,
    externalHint: row.external_hint,
    status: row.status as AccountStatus,
    statusReason: row.status_reason,
    creditBalance: row.credit_balance,
    creditUpdatedAt: row.credit_updated_at,
    avgDailyConsume: row.avg_daily_consume,
    weight: row.weight,
    concurrencyLimit: row.concurrency_limit,
    cooldownUntil: row.cooldown_until,
    successCount: row.success_count,
    failureCount: row.failure_count,
    consecutiveFailures: row.consecutive_failures,
    lastLatencyMs: row.last_latency_ms,
    lastErrorCode: row.last_error_code,
    autoCheckinEnabled: row.auto_checkin_enabled === 1,
    lastCheckinAt: row.last_checkin_at,
    routable: row.routable === 1,
  };
}

/** 解析 tags JSON */
export function parseTags(value: string | null): string[] {
  if (!value) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** 插入账号 */
export async function insertAccount(
  db: D1Database,
  input: {
    id: string;
    channelId: string;
    label: string;
    credentialType: string;
    credentialCipher: string;
    credentialKeyId: string;
    credentialFingerprint: string;
    checkinCredentialCipher: string | null;
    checkinCredentialKeyId: string | null;
    weight: number;
    concurrencyLimit: number;
    autoCheckinEnabled: boolean;
    routable: boolean;
    tags: string[];
    notes: string | null;
    createdBy: string;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO upstream_accounts
        (id, channel_id, label, external_hint, credential_type, credential_cipher, credential_key_id,
         credential_fingerprint, checkin_credential_cipher, checkin_credential_key_id, status, status_reason,
         credit_balance, credit_updated_at, avg_daily_consume, weight, concurrency_limit, cooldown_until,
         success_count, failure_count, consecutive_failures, last_error_code, last_error_at, last_latency_ms,
         auto_checkin_enabled, routable, last_checkin_at, checkin_fail_streak, tags, notes,
         created_by, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'pending', '等待自检', 0, NULL, 0, ?, ?, NULL,
               0, 0, 0, NULL, NULL, NULL, ?, ?, NULL, 0, ?, ?, ?, ?, ?, NULL)`,
    )
    .bind(
      input.id,
      input.channelId,
      input.label,
      input.credentialType,
      input.credentialCipher,
      input.credentialKeyId,
      input.credentialFingerprint,
      input.checkinCredentialCipher,
      input.checkinCredentialKeyId,
      input.weight,
      input.concurrencyLimit,
      input.autoCheckinEnabled ? 1 : 0,
      input.routable ? 1 : 0,
      JSON.stringify(input.tags),
      input.notes,
      input.createdBy,
      input.now,
      input.now,
    )
    .run();
}

/** 按 ID 查询账号（排除软删除） */
export async function findAccountRow(db: D1Database, id: string): Promise<AccountRow | null> {
  return db
    .prepare(
      `SELECT a.*, c.code AS channel_code FROM upstream_accounts a
       JOIN channels c ON c.id = a.channel_id
       WHERE a.id = ? AND a.deleted_at IS NULL`,
    )
    .bind(id)
    .first<AccountRow>();
}

/** 游标分页列出账号（支持渠道/状态/标签/关键词筛选） */
export async function listAccountRows(
  db: D1Database,
  filter: {
    channelId?: string;
    status?: string;
    tag?: string;
    keyword?: string;
    cursor?: string;
    limit: number;
  },
): Promise<AccountRow[]> {
  const clauses: string[] = ['a.deleted_at IS NULL'];
  const binds: unknown[] = [];
  if (filter.channelId) {
    clauses.push('a.channel_id = ?');
    binds.push(filter.channelId);
  }
  if (filter.status) {
    clauses.push('a.status = ?');
    binds.push(filter.status);
  }
  if (filter.tag) {
    clauses.push('a.tags LIKE ?');
    binds.push(`%"${filter.tag}"%`);
  }
  if (filter.keyword) {
    clauses.push('(a.label LIKE ? OR a.external_hint LIKE ?)');
    binds.push(`%${filter.keyword}%`, `%${filter.keyword}%`);
  }
  if (filter.cursor) {
    clauses.push('a.id < ?');
    binds.push(filter.cursor);
  }
  const result = await db
    .prepare(
      `SELECT a.*, c.code AS channel_code FROM upstream_accounts a
       JOIN channels c ON c.id = a.channel_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY a.id DESC LIMIT ?`,
    )
    .bind(...binds, filter.limit + 1)
    .all<AccountRow>();
  return result.results ?? [];
}

/** 分页查询参与签到的账号 */
export async function listCheckinAccounts(
  db: D1Database,
  cursor: string | null,
  limit: number,
): Promise<AccountRow[]> {
  const base = `SELECT a.*, c.code AS channel_code FROM upstream_accounts a
    JOIN channels c ON c.id = a.channel_id
    WHERE a.auto_checkin_enabled = 1 AND a.status IN ('active','limited') AND a.deleted_at IS NULL`;
  const result = cursor
    ? await db.prepare(`${base} AND a.id > ? ORDER BY a.id ASC LIMIT ?`).bind(cursor, limit).all<AccountRow>()
    : await db.prepare(`${base} ORDER BY a.id ASC LIMIT ?`).bind(limit).all<AccountRow>();
  return result.results ?? [];
}

/** 更新账号可变配置 */
export async function updateAccountSettings(
  db: D1Database,
  id: string,
  patch: {
    label?: string;
    weight?: number;
    concurrencyLimit?: number;
    autoCheckinEnabled?: boolean;
    routable?: boolean;
    tags?: string[];
    notes?: string | null;
    now: number;
  },
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const binds: unknown[] = [patch.now];
  const columns: Array<[string, unknown]> = [
    ['label', patch.label],
    ['weight', patch.weight],
    ['concurrency_limit', patch.concurrencyLimit],
    ['auto_checkin_enabled', patch.autoCheckinEnabled === undefined ? undefined : patch.autoCheckinEnabled ? 1 : 0],
    ['routable', patch.routable === undefined ? undefined : patch.routable ? 1 : 0],
    ['tags', patch.tags ? JSON.stringify(patch.tags) : undefined],
    ['notes', patch.notes === undefined ? undefined : patch.notes],
  ];
  for (const [column, value] of columns) {
    if (value !== undefined) {
      sets.push(`${column} = ?`);
      binds.push(value);
    }
  }
  binds.push(id);
  await db.prepare(`UPDATE upstream_accounts SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
}

/** 更新账号状态与原因 */
export async function updateAccountStatus(
  db: D1Database,
  id: string,
  status: AccountStatus,
  reason: string,
  now: number,
  cooldownUntil?: number | null,
): Promise<void> {
  if (cooldownUntil === undefined) {
    await db
      .prepare('UPDATE upstream_accounts SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?')
      .bind(status, reason, now, id)
      .run();
    return;
  }
  await db
    .prepare('UPDATE upstream_accounts SET status = ?, status_reason = ?, cooldown_until = ?, updated_at = ? WHERE id = ?')
    .bind(status, reason, cooldownUntil, now, id)
    .run();
}

/** 覆盖凭证（轮换成功后调用） */
export async function updateAccountCredential(
  db: D1Database,
  id: string,
  input: {
    credentialType: string;
    credentialCipher: string;
    credentialKeyId: string;
    credentialFingerprint: string;
    checkinCredentialCipher?: string | null;
    checkinCredentialKeyId?: string | null;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE upstream_accounts SET
         credential_type = ?, credential_cipher = ?, credential_key_id = ?, credential_fingerprint = ?,
         checkin_credential_cipher = COALESCE(?, checkin_credential_cipher),
         checkin_credential_key_id = COALESCE(?, checkin_credential_key_id),
         updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      input.credentialType,
      input.credentialCipher,
      input.credentialKeyId,
      input.credentialFingerprint,
      input.checkinCredentialCipher ?? null,
      input.checkinCredentialKeyId ?? null,
      input.now,
      id,
    )
    .run();
}

/** 同步成功后更新积分与账号提示 */
export async function updateAccountSyncResult(
  db: D1Database,
  id: string,
  input: {
    creditBalance?: number;
    creditUpdatedAt?: number;
    avgDailyConsume?: number;
    externalHint?: string;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE upstream_accounts SET
         credit_balance = COALESCE(?, credit_balance),
         credit_updated_at = COALESCE(?, credit_updated_at),
         avg_daily_consume = COALESCE(?, avg_daily_consume),
         external_hint = COALESCE(?, external_hint),
         updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      input.creditBalance ?? null,
      input.creditUpdatedAt ?? null,
      input.avgDailyConsume ?? null,
      input.externalHint ?? null,
      input.now,
      id,
    )
    .run();
}

/** 记录成功并平滑延迟（3:1 指数平滑） */
export async function recordAccountSuccess(
  db: D1Database,
  id: string,
  latencyMs: number,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE upstream_accounts SET
         success_count = success_count + 1,
         consecutive_failures = 0,
         last_latency_ms = CASE WHEN last_latency_ms IS NULL THEN ? ELSE (last_latency_ms * 3 + ?) / 4 END,
         updated_at = ?
       WHERE id = ?`,
    )
    .bind(latencyMs, latencyMs, now, id)
    .run();
}

/** 记录失败；连续 5 次自动进入 cooldown 5 分钟 */
export async function recordAccountFailure(
  db: D1Database,
  id: string,
  input: { errorCode: string; now: number; cooldownMs: number },
): Promise<void> {
  const cooldownUntil = input.now + input.cooldownMs;
  await db
    .prepare(
      `UPDATE upstream_accounts SET
         failure_count = failure_count + 1,
         consecutive_failures = consecutive_failures + 1,
         last_error_code = ?,
         last_error_at = ?,
         status = CASE WHEN status = 'active' AND consecutive_failures + 1 >= 5 THEN 'cooldown' ELSE status END,
         status_reason = CASE WHEN status = 'active' AND consecutive_failures + 1 >= 5 THEN '连续失败达阈值' ELSE status_reason END,
         cooldown_until = CASE WHEN status = 'active' AND consecutive_failures + 1 >= 5 THEN ? ELSE cooldown_until END,
         updated_at = ?
       WHERE id = ?`,
    )
    .bind(input.errorCode, input.now, cooldownUntil, input.now, id)
    .run();
}

/** 凭证失效：置 invalid 并计数 */
export async function markAccountInvalid(
  db: D1Database,
  id: string,
  errorCode: string,
  reason: string,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE upstream_accounts SET
         status = 'invalid', status_reason = ?, failure_count = failure_count + 1,
         last_error_code = ?, last_error_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(reason, errorCode, now, now, id)
    .run();
}

/** 上游限流/积分不足：置 limited 并设置冷却 */
export async function markAccountLimited(
  db: D1Database,
  id: string,
  errorCode: string,
  reason: string,
  cooldownUntil: number,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE upstream_accounts SET
         status = 'limited', status_reason = ?, cooldown_until = ?, last_error_code = ?, last_error_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(reason, cooldownUntil, errorCode, now, now, id)
    .run();
}

/** 软删除账号 */
export async function softDeleteAccount(db: D1Database, id: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE upstream_accounts SET deleted_at = ?, status = 'disabled', status_reason = '已删除', updated_at = ? WHERE id = ?`,
    )
    .bind(now, now, id)
    .run();
}

/** 更新最近签到时间与失败连击 */
export async function updateCheckinResult(
  db: D1Database,
  id: string,
  input: { lastCheckinAt?: number; resetStreak?: boolean; incrementStreak?: boolean; now: number },
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const binds: unknown[] = [input.now];
  if (input.lastCheckinAt !== undefined) {
    sets.push('last_checkin_at = ?');
    binds.push(input.lastCheckinAt);
  }
  if (input.resetStreak) {
    sets.push('checkin_fail_streak = 0');
  }
  if (input.incrementStreak) {
    sets.push('checkin_fail_streak = checkin_fail_streak + 1');
  }
  binds.push(id);
  await db.prepare(`UPDATE upstream_accounts SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
}

/** 关闭自动签到 */
export async function disableAutoCheckin(db: D1Database, id: string, now: number): Promise<void> {
  await db
    .prepare('UPDATE upstream_accounts SET auto_checkin_enabled = 0, updated_at = ? WHERE id = ?')
    .bind(now, id)
    .run();
}

/** 账号模型可用性行 */
export interface AccountModelRow {
  model_id: string;
  model_key: string;
  display_name: string;
  available: number;
  last_checked_at: number;
  last_latency_ms: number | null;
}

/** 查询账号的模型可用性列表 */
export async function listAccountModels(db: D1Database, accountId: string): Promise<AccountModelRow[]> {
  const result = await db
    .prepare(
      `SELECT m.id AS model_id, m.model_key, m.display_name, s.available, s.last_checked_at, s.last_latency_ms
       FROM account_model_status s
       JOIN channel_models m ON m.id = s.model_id
       WHERE s.account_id = ?
       ORDER BY m.model_key ASC`,
    )
    .bind(accountId)
    .all<AccountModelRow>();
  return result.results ?? [];
}

/** 积分快照行 */
export interface CreditSnapshotRow {
  balance: number;
  delta: number | null;
  source: string;
  captured_at: number;
}

/** 查询最近积分快照 */
export async function listCreditSnapshots(
  db: D1Database,
  accountId: string,
  limit = 20,
): Promise<CreditSnapshotRow[]> {
  const result = await db
    .prepare(
      `SELECT balance, delta, source, captured_at FROM credit_snapshots
       WHERE account_id = ? ORDER BY captured_at DESC LIMIT ?`,
    )
    .bind(accountId, limit)
    .all<CreditSnapshotRow>();
  return result.results ?? [];
}
