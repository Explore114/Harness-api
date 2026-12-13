// 管理端认证接口：当前用户、登出、绑定身份（脱敏）

import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { readConfig } from '../../config/env';
import type { AppContext } from '../../middleware/context';
import { SESSION_COOKIE, currentUser, requireAdmin, requireSession } from '../../middleware/auth';
import { AppError } from '../../lib/errors';
import { clientIp, hashIp } from '../../lib/http';
import { ok } from '../../lib/result';
import { getIdentityBrief, logout } from '../../modules/auth/service';

/** 管理端认证路由 */
export const adminAuthRoutes = new Hono<AppContext>();

/** 当前登录用户 */
adminAuthRoutes.get('/me', requireSession, async (c) => {
  const user = currentUser(c);
  return c.json(
    ok(
      {
        id: user.id,
        username: user.username,
        display_name: user.displayName,
        role: user.role,
        status: user.status,
        last_login_at: null,
      },
      c.get('traceId'),
    ),
  );
});

/** 登出：清除 Cookie、吊销会话、清除 refresh_token 密文 */
adminAuthRoutes.post('/logout', requireSession, async (c) => {
  const user = currentUser(c);
  const config = readConfig(c.env);
  const ipHash = await hashIp(clientIp(c), config.ipSalt);
  await logout(c.env, user.id, ipHash);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json(ok({ logged_out: true }, c.get('traceId')));
});

/** 查看当前账号绑定的统一认证身份（仅管理员） */
adminAuthRoutes.get('/identities', requireAdmin, async (c) => {
  const user = currentUser(c);
  const identity = await getIdentityBrief(c.env, user.id);
  if (!identity) {
    throw new AppError(4001, '未绑定统一认证身份');
  }
  return c.json(ok(identity, c.get('traceId')));
});
