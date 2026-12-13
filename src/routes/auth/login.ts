// 登录路由：GET /auth/login（生成 state 并 302）与 GET /auth/callback（换令牌并签发会话）

import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import type { AppContext } from '../../middleware/context';
import { SESSION_COOKIE } from '../../middleware/auth';
import { loginRateLimit } from '../../middleware/ratelimit';
import { noStore } from '../../middleware/security';
import { AppError } from '../../lib/errors';
import { clientIp } from '../../lib/http';
import { ok } from '../../lib/result';
import { queryParams } from '../../lib/validate';
import { loginQuerySchema } from '../../contracts/schemas';
import { completeLogin, startLogin } from '../../modules/auth/service';

/** 登录相关路由（位于根路径，避免被 SPA 静态资源接管） */
export const authRoutes = new Hono<AppContext>();

/** 步骤一：引导浏览器跳转统一认证授权页 */
authRoutes.get('/login', loginRateLimit, noStore, queryParams(loginQuerySchema), async (c) => {
  const query = c.req.valid('query');
  const result = await startLogin(c.env, {
    redirect: query.redirect,
    ua: c.req.header('User-Agent') ?? '',
    ip: clientIp(c),
  });
  return c.redirect(result.redirectUrl, 302);
});

/** 步骤二/三：回调换取令牌、获取身份并签发会话 */
authRoutes.get('/callback', loginRateLimit, noStore, async (c) => {
  const error = c.req.query('error');
  if (error) {
    if (error === 'access_denied') {
      throw new AppError(1006, '已取消授权', { httpStatus: 403 });
    }
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }
  const code = c.req.query('code');
  const state = c.req.query('state') ?? '';
  if (!code) {
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }
  const result = await completeLogin(c.env, {
    code,
    state,
    ua: c.req.header('User-Agent') ?? '',
    ip: clientIp(c),
  });
  setCookie(c, SESSION_COOKIE, result.token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: result.expiresInSec,
  });
  return c.redirect(result.redirectAfter, 302);
});

/** 已登录后的会话信息（供 SPA 初始化） */
authRoutes.get('/session', async (c) => {
  const traceId = c.get('traceId');
  return c.json(ok({ authenticated: false }, traceId));
});
