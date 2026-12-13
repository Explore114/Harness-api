// 统一认证仓储（oauth_states / oauth_identities）

/** oauth_states 行 */
export interface OAuthStateRow {
  state_hash: string;
  redirect_after: string;
  ua_hash: string | null;
  ip_hash: string | null;
  expires_at: number;
  used_at: number | null;
}

/** 写入 state（只存哈希） */
export async function insertOAuthState(
  db: D1Database,
  input: {
    stateHash: string;
    redirectAfter: string;
    uaHash: string | null;
    ipHash: string | null;
    expiresAt: number;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO oauth_states (state_hash, redirect_after, code_verifier, ua_hash, ip_hash, expires_at, used_at, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, NULL, ?)`,
    )
    .bind(input.stateHash, input.redirectAfter, input.uaHash, input.ipHash, input.expiresAt, input.now)
    .run();
}

/** 按哈希查询 state（仅用于失败原因判定） */
export async function findOAuthState(db: D1Database, stateHash: string): Promise<OAuthStateRow | null> {
  return db
    .prepare('SELECT state_hash, redirect_after, ua_hash, ip_hash, expires_at, used_at FROM oauth_states WHERE state_hash = ?')
    .bind(stateHash)
    .first<OAuthStateRow>();
}

/** 原子消费 state：未使用且未过期才成功 */
export async function consumeOAuthState(db: D1Database, stateHash: string, now: number): Promise<boolean> {
  const result = await db
    .prepare('UPDATE oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(now, stateHash, now)
    .run();
  return (result.meta.changes ?? 0) === 1;
}

/** 清理过期 state */
export async function deleteExpiredStates(db: D1Database, before: number): Promise<number> {
  const result = await db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(before).run();
  return result.meta.changes ?? 0;
}

/** oauth_identities 行 */
export interface IdentityRow {
  id: string;
  user_id: string;
  provider: string;
  subject: string;
  subject_hash: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  reauth_required: number;
  last_login_at: number | null;
}

/** 按 provider + subject 查询身份 */
export async function findIdentity(
  db: D1Database,
  provider: string,
  subject: string,
): Promise<IdentityRow | null> {
  return db
    .prepare(
      `SELECT id, user_id, provider, subject, subject_hash, display_name, email, avatar_url, reauth_required, last_login_at
       FROM oauth_identities WHERE provider = ? AND subject = ?`,
    )
    .bind(provider, subject)
    .first<IdentityRow>();
}

/** 按用户查询身份 */
export async function findIdentityByUserId(db: D1Database, userId: string): Promise<IdentityRow | null> {
  return db
    .prepare(
      `SELECT id, user_id, provider, subject, subject_hash, display_name, email, avatar_url, reauth_required, last_login_at
       FROM oauth_identities WHERE user_id = ? LIMIT 1`,
    )
    .bind(userId)
    .first<IdentityRow>();
}

/** 写入或更新身份（登录成功后同步资料） */
export async function upsertIdentity(
  db: D1Database,
  input: {
    id: string;
    userId: string;
    provider: string;
    subject: string;
    subjectHash: string;
    displayName: string | null;
    email: string | null;
    avatarUrl: string | null;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO oauth_identities
        (id, user_id, provider, subject, subject_hash, display_name, email, avatar_url,
         refresh_token_cipher, refresh_token_key_id, refresh_expires_at, reauth_required, last_login_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?, ?)
       ON CONFLICT(provider, subject) DO UPDATE SET
         display_name = COALESCE(excluded.display_name, oauth_identities.display_name),
         email = COALESCE(excluded.email, oauth_identities.email),
         avatar_url = COALESCE(excluded.avatar_url, oauth_identities.avatar_url),
         last_login_at = excluded.last_login_at,
         reauth_required = 0,
         updated_at = excluded.updated_at`,
    )
    .bind(
      input.id,
      input.userId,
      input.provider,
      input.subject,
      input.subjectHash,
      input.displayName,
      input.email,
      input.avatarUrl,
      input.now,
      input.now,
      input.now,
    )
    .run();
}

/** 保存 refresh_token 密文（可选能力） */
export async function saveRefreshToken(
  db: D1Database,
  input: { identityId: string; cipher: string; keyId: string; expiresAt: number; now: number },
): Promise<void> {
  await db
    .prepare(
      `UPDATE oauth_identities
       SET refresh_token_cipher = ?, refresh_token_key_id = ?, refresh_expires_at = ?, reauth_required = 0, updated_at = ?
       WHERE id = ?`,
    )
    .bind(input.cipher, input.keyId, input.expiresAt, input.now, input.identityId)
    .run();
}

/** 清除用户全部 refresh_token 密文并标记需重新授权 */
export async function clearRefreshTokensByUser(db: D1Database, userId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE oauth_identities
       SET refresh_token_cipher = NULL, refresh_token_key_id = NULL, refresh_expires_at = NULL, reauth_required = 1, updated_at = ?
       WHERE user_id = ?`,
    )
    .bind(now, userId)
    .run();
}
