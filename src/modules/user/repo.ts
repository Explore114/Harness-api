// 用户仓储（users）

import type { User, UserRole, UserStatus } from '../../contracts/types';

/** 用户行 */
export interface UserRow {
  id: string;
  username: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  role: string;
  status: string;
  session_version: number;
  last_login_at: number | null;
  created_at: number;
  updated_at: number;
}

/** 行转领域对象 */
export function mapUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    avatarUrl: row.avatar_url,
    role: row.role as UserRole,
    status: row.status as UserStatus,
    sessionVersion: row.session_version,
    lastLoginAt: row.last_login_at,
  };
}

/** 按 ID 查询用户 */
export async function findUserById(db: D1Database, id: string): Promise<User | null> {
  const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
  return row ? mapUser(row) : null;
}

/** 按用户名查询用户 */
export async function findUserByUsername(db: D1Database, username: string): Promise<User | null> {
  const row = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first<UserRow>();
  return row ? mapUser(row) : null;
}

/** 插入用户 */
export async function insertUser(
  db: D1Database,
  input: {
    id: string;
    username: string;
    displayName: string | null;
    email: string | null;
    role: UserRole;
    status: UserStatus;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (id, username, display_name, email, avatar_url, role, status, session_version, last_login_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, 1, NULL, ?, ?)`,
    )
    .bind(input.id, input.username, input.displayName, input.email, input.role, input.status, input.now, input.now)
    .run();
}

/** 更新用户资料（来自统一认证 userinfo） */
export async function updateUserProfile(
  db: D1Database,
  id: string,
  profile: { displayName: string | null; email: string | null; avatarUrl: string | null; now: number },
): Promise<void> {
  await db
    .prepare(
      `UPDATE users SET
         display_name = COALESCE(?, display_name),
         email = COALESCE(?, email),
         avatar_url = COALESCE(?, avatar_url),
         updated_at = ?
       WHERE id = ?`,
    )
    .bind(profile.displayName, profile.email, profile.avatarUrl, profile.now, id)
    .run();
}

/** 更新最近登录时间 */
export async function touchLastLogin(db: D1Database, id: string, now: number): Promise<void> {
  await db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').bind(now, now, id).run();
}

/** 更新角色与状态 */
export async function updateUserRoleStatus(
  db: D1Database,
  id: string,
  patch: { role?: UserRole; status?: UserStatus; now: number },
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const binds: unknown[] = [patch.now];
  if (patch.role) {
    sets.push('role = ?');
    binds.push(patch.role);
  }
  if (patch.status) {
    sets.push('status = ?');
    binds.push(patch.status);
  }
  binds.push(id);
  await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
}

/** 自增会话版本，吊销该用户全部会话 */
export async function bumpSessionVersion(db: D1Database, id: string, now: number): Promise<void> {
  await db
    .prepare('UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE id = ?')
    .bind(now, id)
    .run();
}

/** 游标分页列出用户 */
export async function listUsers(
  db: D1Database,
  filter: { cursor?: string; limit: number },
): Promise<UserRow[]> {
  const statement = filter.cursor
    ? db.prepare('SELECT * FROM users WHERE id < ? ORDER BY id DESC LIMIT ?').bind(filter.cursor, filter.limit + 1)
    : db.prepare('SELECT * FROM users ORDER BY id DESC LIMIT ?').bind(filter.limit + 1);
  const result = await statement.all<UserRow>();
  return result.results ?? [];
}

/** 统计指定角色的启用用户数（用于防止管理员自锁） */
export async function countActiveAdmins(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND status = 'active'")
    .first<{ total: number }>();
  return row?.total ?? 0;
}
