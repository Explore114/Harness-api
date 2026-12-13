// 管理端会话 JWT（HS256，2 小时有效，payload 含 session_version 用于吊销）

import { sign, verify } from 'hono/jwt';
import type { SessionTokenPayload } from '../contracts/api';
import { AppError } from './errors';

/** 签发会话 JWT */
export async function signSession(payload: SessionTokenPayload, secret: string): Promise<string> {
  return sign(
    {
      sub: payload.sub,
      role: payload.role,
      sid: payload.sid,
      sv: payload.sv,
      iat: payload.iat,
      exp: payload.exp,
    },
    secret,
    'HS256',
  );
}

/** 校验会话 JWT，非法或过期统一抛 1001 */
export async function verifySession(token: string, secret: string): Promise<SessionTokenPayload> {
  try {
    const payload = (await verify(token, secret, 'HS256')) as Record<string, unknown>;
    const sub = payload.sub;
    const role = payload.role;
    const sid = payload.sid;
    const sv = payload.sv;
    const iat = payload.iat;
    const exp = payload.exp;
    if (
      typeof sub !== 'string' ||
      typeof role !== 'string' ||
      typeof sid !== 'string' ||
      typeof sv !== 'number' ||
      typeof iat !== 'number' ||
      typeof exp !== 'number'
    ) {
      throw new AppError(1001, '会话无效');
    }
    return { sub, role, sid, sv, iat, exp };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(1001, '会话已失效，请重新登录');
  }
}
