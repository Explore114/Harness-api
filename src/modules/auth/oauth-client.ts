// OAuth2 服务端调用：授权码换令牌、Bearer 获取用户信息（码一次性，4xx 不重试）

import type { Env } from '../../config/env';
import { readConfig } from '../../config/env';
import { AppError } from '../../lib/errors';
import { fetchWithTimeout, readString, truncate } from '../../lib/http';
import { logEvent } from '../../lib/logger';

/** 令牌集合 */
export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  scope: string | null;
}

/** 统一认证用户信息 */
export interface UnifiedUserInfo {
  subject: string;
  displayName: string | null;
  email: string | null;
  avatarUrl: string | null;
}

/** 安全解析 JSON 对象 */
function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 以授权码换取令牌；4xx 禁止重试，仅在无响应时重试 1 次 */
export async function exchangeAuthorizationCode(env: Env, code: string): Promise<TokenSet> {
  const config = readConfig(env);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: config.oauth.clientId,
    client_secret: config.oauth.clientSecret,
    redirect_uri: config.oauth.redirectUri,
  });

  let response: Response | null = null;
  let networkError = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await fetchWithTimeout(
        config.oauth.tokenUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: body.toString(),
        },
        5000,
      );
      networkError = false;
      break;
    } catch {
      networkError = true;
    }
  }
  if (!response) {
    logEvent('warn', 'auth', 'token_endpoint_unreachable', { network_error: networkError });
    throw new AppError(1008, '认证服务暂不可用，请稍后重试');
  }

  const text = await response.text();
  const payload = parseJsonObject(text);
  if (response.status >= 400 && response.status < 500) {
    const errorCode = readString(payload, 'error') ?? 'unknown';
    const errorDescription = readString(payload, 'error_description');
    if (errorCode === 'redirect_uri_mismatch') {
      logEvent('error', 'auth', 'AUTH_CONFIG_ERROR', { error: errorCode });
      throw new AppError(1006, '登录配置错误，请联系管理员', { httpStatus: 400 });
    }
    logEvent('warn', 'auth', 'token_rejected', {
      upstream_status: response.status,
      error: errorCode,
      error_description: truncate(errorDescription ?? '', 128),
    });
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }
  if (!response.ok) {
    logEvent('warn', 'auth', 'token_endpoint_error', {
      upstream_status: response.status,
      excerpt: truncate(text, 256),
    });
    throw new AppError(1008, '认证服务暂不可用，请稍后重试');
  }
  if (!payload) {
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }

  const accessToken = readString(payload, 'access_token');
  const tokenType = readString(payload, 'token_type');
  const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : Number(payload.expires_in);
  if (!accessToken || accessToken.length >= 4096) {
    logEvent('warn', 'auth', 'token_protocol_error', { reason: 'access_token_invalid' });
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }
  if (!tokenType || tokenType.toLowerCase() !== 'bearer') {
    logEvent('warn', 'auth', 'token_protocol_error', { reason: 'token_type_invalid' });
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
    logEvent('warn', 'auth', 'token_protocol_error', { reason: 'expires_in_invalid' });
    throw new AppError(1006, '登录失败，请重试', { httpStatus: 401 });
  }
  return {
    accessToken,
    refreshToken: readString(payload, 'refresh_token'),
    expiresIn: Math.floor(expiresIn),
    scope: readString(payload, 'scope'),
  };
}

/** 携带 Bearer Token 获取用户信息；5xx/超时重试 1 次，401 不重试 */
export async function fetchUnifiedUserInfo(env: Env, accessToken: string): Promise<UnifiedUserInfo> {
  const config = readConfig(env);
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await fetchWithTimeout(
        config.oauth.userinfoUrl,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        },
        5000,
      );
    } catch {
      response = null;
      if (attempt === 1) {
        throw new AppError(1008, '认证服务暂不可用，请稍后重试');
      }
      continue;
    }
    if (response.status === 401) {
      logEvent('warn', 'auth', 'token_revoked');
      throw new AppError(1006, '登录状态无效，请重新登录', { httpStatus: 401 });
    }
    if (response.ok) {
      break;
    }
    if (attempt === 1) {
      logEvent('warn', 'auth', 'userinfo_error', { upstream_status: response.status });
      throw new AppError(1008, '认证服务暂不可用，请稍后重试');
    }
  }
  if (!response) {
    throw new AppError(1008, '认证服务暂不可用，请稍后重试');
  }

  const text = (await response.text()).slice(0, 64 * 1024);
  const payload = parseJsonObject(text);
  if (!payload) {
    logEvent('warn', 'auth', 'userinfo_parse_error', { has_sub: false, has_email: false });
    throw new AppError(1006, '登录失败（身份信息不完整）', { httpStatus: 401 });
  }
  const subject = readString(payload, 'sub') ?? readString(payload, 'id');
  const email = readString(payload, 'email');
  if (!subject) {
    logEvent('warn', 'auth', 'userinfo_missing_subject', { has_sub: false, has_email: email !== null });
    throw new AppError(1006, '登录失败（身份信息不完整）', { httpStatus: 401 });
  }

  const displayName =
    readString(payload, 'username') ?? readString(payload, 'nickname') ?? readString(payload, 'name');
  const rawAvatar = readString(payload, 'avatar') ?? readString(payload, 'avatar_url');
  let avatarUrl: string | null = null;
  if (rawAvatar) {
    try {
      const parsed = new URL(rawAvatar);
      avatarUrl = parsed.protocol === 'https:' ? parsed.toString() : null;
    } catch {
      avatarUrl = null;
    }
  }
  logEvent('info', 'auth', 'userinfo_ok', { has_sub: true, has_email: email !== null });
  return { subject, displayName, email, avatarUrl };
}
