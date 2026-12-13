// 鉴权中间件：管理端会话（Cookie / Bearer JWT）与开放端 API Key

import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { readConfig } from '../config/env';
import type { SessionUser } from '../contracts/api';
import type { UserRole } from '../contracts/types';
import { AppError } from '../lib/errors';
import { parseBearer } from '../lib/http';
import { verifySession } from '../lib/jwt';
import { resolveApiKey } from '../modules/key/service';
import { findUserById } from '../modules/user/repo';
import type { AppContext } from './context';

/** 会话 Cookie 名称 */
export const SESSION_COOKIE = 'relay_session';

/** 要求已登录且角色在允许列表内 */
export function requireRoles(allowed: UserRole[]): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const config = readConfig(c.env);
    const token = parseBearer(c.req.header('Authorization')) ?? getCookie(c, SESSION_COOKIE) ?? null;
    if (!token) {
      throw new AppError(1001, '未提供凭证');
    }
    const payload = await verifySession(token, config.jwtSecret);
    const user = await findUserById(c.env.DB, payload.sub);
    if (!user) {
      throw new AppError(1001, '会话已失效，请重新登录');
    }
    if (user.status !== 'active') {
      throw new AppError(1003, '账号已停用', { httpStatus: 403 });
    }
    if (user.sessionVersion !== payload.sv) {
      throw new AppError(1001, '会话已失效，请重新登录');
    }
    c.set('user', {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      status: user.status,
      sessionVersion: user.sessionVersion,
    });
    if (!allowed.includes(user.role)) {
      throw new AppError(1005, '角色权限不足', { httpStatus: 403 });
    }
    await next();
  };
}

/** 任意已登录角色 */
export const requireSession = requireRoles(['admin', 'operator', 'developer', 'auditor']);

/** 运维及以上（admin / operator） */
export const requireOperator = requireRoles(['admin', 'operator']);

/** 管理员 */
export const requireAdmin = requireRoles(['admin']);

/** 审计及以上（只读视角） */
export const requireAuditor = requireRoles(['admin', 'operator', 'auditor']);

/** 开放端 API Key 鉴权 */
export const apiKeyAuth: MiddlewareHandler<AppContext> = async (c, next) => {
  const raw = parseBearer(c.req.header('Authorization'));
  if (!raw) {
    throw new AppError(1001, '未提供凭证');
  }
  const principal = await resolveApiKey(c.env, raw);
  c.set('apiKey', principal);
  await next();
};

/** 读取当前会话用户（鉴权中间件之后可用） */
export function currentUser(c: Context<AppContext>): SessionUser {
  const user = c.get('user');
  if (!user) {
    throw new AppError(1001, '未提供凭证');
  }
  return user;
}
