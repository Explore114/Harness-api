// 用户服务：创建、列表、角色与状态修改（含防管理员自锁）

import type { Env } from '../../config/env';
import type { User, UserRole, UserStatus } from '../../contracts/types';
import type { UserDTO } from '../../contracts/api';
import { AppError } from '../../lib/errors';
import { ulid } from '../../lib/ulid';
import { writeAudit } from '../audit/service';
import {
  bumpSessionVersion,
  countActiveAdmins,
  findUserById,
  findUserByUsername,
  insertUser,
  listUsers as listUserRows,
  mapUser,
  updateUserRoleStatus,
} from './repo';

/** 领域对象转 DTO */
export function toUserDto(user: User, createdAt = 0): UserDTO {
  return {
    id: user.id,
    username: user.username,
    display_name: user.displayName,
    email: user.email,
    avatar_url: user.avatarUrl,
    role: user.role,
    status: user.status,
    last_login_at: user.lastLoginAt,
    created_at: createdAt,
  };
}

/** 创建用户 */
export async function createUser(
  env: Env,
  input: { username: string; displayName?: string; email?: string; role: UserRole },
  actorId: string,
): Promise<User> {
  const exists = await findUserByUsername(env.DB, input.username);
  if (exists) {
    throw new AppError(4001, '用户名已存在');
  }
  const id = ulid();
  await insertUser(env.DB, {
    id,
    username: input.username,
    displayName: input.displayName ?? null,
    email: input.email ?? null,
    role: input.role,
    status: 'active',
    now: Date.now(),
  });
  await writeAudit(env.DB, {
    actorType: 'user',
    actorId,
    action: 'user.create',
    targetType: 'user',
    targetId: id,
    after: { username: input.username, role: input.role },
  });
  const created = await findUserById(env.DB, id);
  if (!created) {
    throw new AppError(5001, '用户创建失败');
  }
  return created;
}

/** 分页列出用户 */
export async function listUsers(
  env: Env,
  filter: { cursor?: string; limit: number },
): Promise<{ items: UserDTO[]; nextCursor: string | null }> {
  const rows = await listUserRows(env.DB, filter);
  const hasMore = rows.length > filter.limit;
  const page = hasMore ? rows.slice(0, filter.limit) : rows;
  const items = page.map((row) => toUserDto(mapUser(row), row.created_at));
  return { items, nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null };
}

/** 修改角色或状态；禁用/降级管理员时吊销其会话 */
export async function patchUser(
  env: Env,
  targetId: string,
  patch: { role?: UserRole; status?: UserStatus },
  actorId: string,
): Promise<User> {
  const target = await findUserById(env.DB, targetId);
  if (!target) {
    throw new AppError(4001, '用户不存在');
  }
  if (targetId === actorId && (patch.status === 'disabled' || (patch.role && patch.role !== 'admin'))) {
    throw new AppError(4001, '不能降级或禁用当前登录账号');
  }
  if (target.role === 'admin' && ((patch.role !== undefined && patch.role !== 'admin') || patch.status === 'disabled')) {
    const admins = await countActiveAdmins(env.DB);
    if (admins <= 1) {
      throw new AppError(4001, '至少保留一个启用的管理员');
    }
  }
  await updateUserRoleStatus(env.DB, targetId, { ...patch, now: Date.now() });
  if (patch.status === 'disabled' || (patch.role && patch.role !== target.role)) {
    await bumpSessionVersion(env.DB, targetId, Date.now());
  }
  await writeAudit(env.DB, {
    actorType: 'user',
    actorId,
    action: 'user.update',
    targetType: 'user',
    targetId,
    before: { role: target.role, status: target.status },
    after: { role: patch.role ?? target.role, status: patch.status ?? target.status },
  });
  const updated = await findUserById(env.DB, targetId);
  if (!updated) {
    throw new AppError(5001, '用户更新失败');
  }
  return updated;
}
