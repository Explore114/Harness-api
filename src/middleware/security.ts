// 安全响应头与 CORS 白名单（管理端白名单，/v1 不开放通配 CORS）

import type { MiddlewareHandler } from 'hono';
import type { AppContext } from './context';

/** 安全响应头中间件 */
export const securityHeaders: MiddlewareHandler<AppContext> = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
  if (c.req.path === '/admin' || c.req.path.startsWith('/admin/')) {
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
    );
  }
};

/** 解析管理端 CORS 白名单 */
function allowedOrigins(env: { ADMIN_ORIGIN?: string }): string[] {
  return (env.ADMIN_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/** 管理端 CORS：仅白名单来源可跨域调用 */
export const adminCors: MiddlewareHandler<AppContext> = async (c, next) => {
  const origin = c.req.header('Origin');
  const origins = allowedOrigins(c.env);
  const allowed = origin !== undefined && origins.includes(origin);

  if (c.req.method === 'OPTIONS') {
    if (!allowed) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Trace-Id,X-Requested-With',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      },
    });
  }

  await next();
  if (allowed) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'false');
    c.header('Vary', 'Origin');
  }
};

/** 禁止缓存的响应（登录/回调等敏感路径） */
export const noStore: MiddlewareHandler<AppContext> = async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
};
