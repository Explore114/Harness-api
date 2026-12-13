// 统一认证服务：state 生成/消费、准入判定、身份绑定、会话签发与登出

import type { Env } from '../../config/env';
import { readConfig } from '../../config/env';
import type { User } from '../../contracts/types';
import { aesGcmEncrypt, constantTimeEqual, randomBase64Url, sha256Hex } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { logEvent } from '../../lib/logger';
import { signSession } from '../../lib/jwt';
import { ulid } from '../../lib/ulid';
import { writeAudit } from '../audit/service';
import { getAuthSettings } from '../settings/service';
import {
  bumpSessionVersion,
  findUserById,
  insertUser,
  touchLastLogin,
  updateUserProfile,
} from '../user/repo';
import {
  clearRefreshTokensByUser,
  consumeOAuthState,
  findIdentity,
  findIdentityByUserId,
  findOAuthState,
  insertOAuthState,
  saveRefreshToken,
  upsertIdentity,
} from './repo';
import { exchangeAuthorizationCode, fetchUnifiedUserInfo } from './oauth-client';

/** 登录发起结果 */
export interface LoginStartResult {
  state: string;
  redirectUrl: string;
  redirectAfter: string;
}

/** 登录完成结果 */
export interface LoginCompleteResult {
  token: string;
  user: User;
  redirectAfter: string;
  expiresInSec: number;
}

/** 校验跳转路径，仅允许站内相对路径 */
export function sanitizeRedirectAfter(raw: string | undefined): string {
  const fallback = '/admin';
  if (!raw) {
    return fallback;
  }
  if (!raw.startsWith('/') || raw.includes('//') || raw.includes('\\')) {
    return fallback;
  }
  const lower = raw.toLowerCase();
  if (lower.includes('%2f%2f') || lower.includes('%5c') || /[\r\n]/.test(raw)) {
    return fallback;
  }
  return raw;
}

/** 记录 state 失败原因（仅服务端日志与审计，响应不区分） */
async function recordStateFailure(env: Env, reason: string, stateHashPrefix: string, ipHash: string): Promise<void> {
  logEvent('warn', 'auth', 'state_rejected', { reason, state_hash_prefix: stateHashPrefix });
  await writeAudit(env.DB, {
    actorType: 'system',
    actorId: 'system',
    action: 'auth.login_failure',
    targetType: 'oauth_state',
    targetId: stateHashPrefix,
    after: { reason },
    ipHash,
  });
}

/** 发起登录：生成 state 并返回授权跳转地址 */
export async function startLogin(
  env: Env,
  input: { redirect?: string; ua: string; ip: string },
): Promise<LoginStartResult> {
  const config = readConfig(env);
  const auth = await getAuthSettings(env);
  const now = Date.now();
  // 使用 32 字节随机 base64url（43 字符），禁止可预测值
  const secureState = randomBase64Url(32);
  const stateHash = await sha256Hex(secureState);
  const uaHash = await sha256Hex(input.ua || 'unknown');
  const ipHash = await sha256Hex(`${input.ip}:${config.ipSalt}`);
  const redirectAfter = sanitizeRedirectAfter(input.redirect);

  await insertOAuthState(env.DB, {
    stateHash,
    redirectAfter,
    uaHash: auth.strictUaBind ? uaHash : null,
    ipHash,
    expiresAt: now + auth.stateTtlSec * 1000,
    now,
  });

  const url = new URL(config.oauth.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.oauth.clientId);
  url.searchParams.set('redirect_uri', config.oauth.redirectUri);
  url.searchParams.set('state', secureState);

  await writeAudit(env.DB, {
    actorType: 'system',
    actorId: 'system',
    action: 'auth.login_start',
    targetType: 'oauth_state',
    targetId: stateHash.slice(0, 8),
    ipHash,
  });
  // state 明文只在跳转 URL 中出现一次，绝不落库/写日志
  return { state: secureState, redirectUrl: url.toString(), redirectAfter };
}

/** 自动创建 developer 用户（auth.auto_provision=true 时） */
async function provisionUser(env: Env, subjectHash: string, displayName: string | null, email: string | null): Promise<User> {
  const now = Date.now();
  let username = `u-${subjectHash.slice(0, 10)}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first<{ id: string }>();
    if (!exists) {
      break;
    }
    username = `u-${subjectHash.slice(0, 10 + attempt * 4)}`;
  }
  const id = ulid();
  await insertUser(env.DB, {
    id,
    username,
    displayName,
    email,
    role: 'developer',
    status: 'active',
    now,
  });
  const created = await findUserById(env.DB, id);
  if (!created) {
    throw new AppError(5001, '用户创建失败');
  }
  return created;
}

/** 校验并消费 state，失败统一 1007 但记录细分原因 */
async function consumeState(env: Env, state: string, ua: string, ipHash: string): Promise<{ redirectAfter: string }> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) {
    await recordStateFailure(env, 'state_invalid_format', 'unknown', ipHash);
    throw new AppError(1007, '登录已失效，请重新登录');
  }
  const stateHash = await sha256Hex(state);
  const row = await findOAuthState(env.DB, stateHash);
  if (!row) {
    await recordStateFailure(env, 'state_missing', stateHash.slice(0, 8), ipHash);
    throw new AppError(1007, '登录已失效，请重新登录');
  }
  const now = Date.now();
  if (row.expires_at <= now) {
    await recordStateFailure(env, 'state_expired', stateHash.slice(0, 8), ipHash);
    throw new AppError(1007, '登录已失效，请重新登录');
  }
  if (row.used_at !== null) {
    await recordStateFailure(env, 'state_used', stateHash.slice(0, 8), ipHash);
    throw new AppError(1007, '登录已失效，请重新登录');
  }
  const auth = await getAuthSettings(env);
  if (auth.strictUaBind && row.ua_hash) {
    const currentUaHash = await sha256Hex(ua || 'unknown');
    if (!constantTimeEqual(currentUaHash, row.ua_hash)) {
      await recordStateFailure(env, 'state_mismatch', stateHash.slice(0, 8), ipHash);
      throw new AppError(1007, '登录已失效，请重新登录');
    }
  }
  const consumed = await consumeOAuthState(env.DB, stateHash, now);
  if (!consumed) {
    await recordStateFailure(env, 'state_used', stateHash.slice(0, 8), ipHash);
    throw new AppError(1007, '登录已失效，请重新登录');
  }
  return { redirectAfter: sanitizeRedirectAfter(row.redirect_after) };
}

/** 完成回调：消费 state → 换令牌 → 取用户信息 → 准入 → 签发会话 */
export async function completeLogin(
  env: Env,
  input: { code: string; state: string; ua: string; ip: string },
): Promise<LoginCompleteResult> {
  const config = readConfig(env);
  const auth = await getAuthSettings(env);
  const ipHash = await sha256Hex(`${input.ip}:${config.ipSalt}`);
  const { redirectAfter } = await consumeState(env, input.state, input.ua, ipHash);

  const tokenSet = await exchangeAuthorizationCode(env, input.code);
  const info = await fetchUnifiedUserInfo(env, tokenSet.accessToken);
  const subjectHash = await sha256Hex(info.subject);

  let identity = await findIdentity(env.DB, auth.provider, info.subject);
  let user: User | null = null;
  if (identity) {
    user = await findUserById(env.DB, identity.user_id);
  } else if (auth.autoProvision) {
    user = await provisionUser(env, subjectHash, info.displayName, info.email);
  } else {
    await writeAudit(env.DB, {
      actorType: 'system',
      actorId: 'system',
      action: 'auth.login_failure',
      targetType: 'oauth_identity',
      targetId: subjectHash.slice(0, 8),
      after: { reason: 'not_provisioned' },
      ipHash,
    });
    throw new AppError(1002, '无访问权限，请联系管理员', { httpStatus: 403 });
  }
  if (!user) {
    throw new AppError(1002, '无访问权限，请联系管理员', { httpStatus: 403 });
  }
  if (user.status !== 'active') {
    await writeAudit(env.DB, {
      actorType: 'system',
      actorId: 'system',
      action: 'auth.login_failure',
      targetType: 'user',
      targetId: user.id,
      after: { reason: 'user_disabled' },
      ipHash,
    });
    throw new AppError(1003, '账号已停用', { httpStatus: 403 });
  }

  const now = Date.now();
  await upsertIdentity(env.DB, {
    id: identity?.id ?? ulid(),
    userId: user.id,
    provider: auth.provider,
    subject: info.subject,
    subjectHash,
    displayName: info.displayName,
    email: info.email,
    avatarUrl: info.avatarUrl,
    now,
  });
  await updateUserProfile(env.DB, user.id, {
    displayName: info.displayName,
    email: info.email,
    avatarUrl: info.avatarUrl,
    now,
  });
  await touchLastLogin(env.DB, user.id, now);
  identity = await findIdentity(env.DB, auth.provider, info.subject);

  // 可选：加密持久化 refresh_token（access_token 一律不落库）
  if (auth.persistRefreshToken && tokenSet.refreshToken && identity) {
    const cipher = await aesGcmEncrypt(tokenSet.refreshToken, config.masterKey);
    const expiresAt = now + Math.min(tokenSet.expiresIn * 1000, 30 * 24 * 60 * 60 * 1000);
    await saveRefreshToken(env.DB, { identityId: identity.id, cipher, keyId: 'k1', expiresAt, now });
  }

  const expiresInSec = auth.sessionTtlSec;
  const token = await signSession(
    {
      sub: user.id,
      role: user.role,
      sid: ulid(),
      sv: user.sessionVersion,
      iat: Math.floor(now / 1000),
      exp: Math.floor(now / 1000) + expiresInSec,
    },
    config.jwtSecret,
  );

  await writeAudit(env.DB, {
    actorType: 'user',
    actorId: user.id,
    action: 'auth.login_success',
    targetType: 'oauth_identity',
    targetId: subjectHash.slice(0, 8),
    after: { provider: auth.provider, subject_hash: subjectHash.slice(0, 16) },
    ipHash,
  });
  logEvent('info', 'auth', 'login_success', { user_id: user.id, trace: 'n/a' });
  return { token, user, redirectAfter, expiresInSec };
}

/** 登出：吊销该用户全部会话并清除 refresh_token 密文 */
export async function logout(env: Env, userId: string, ipHash: string | null): Promise<void> {
  await bumpSessionVersion(env.DB, userId, Date.now());
  await clearRefreshTokensByUser(env.DB, userId, Date.now());
  await writeAudit(env.DB, {
    actorType: 'user',
    actorId: userId,
    action: 'auth.logout',
    targetType: 'user',
    targetId: userId,
    ipHash,
  });
}

/** 查询用户绑定的统一认证身份（脱敏） */
export async function getIdentityBrief(
  env: Env,
  userId: string,
): Promise<{ provider: string; subject_hash: string; display_name: string | null; email: string | null; last_login_at: number | null; reauth_required: boolean } | null> {
  const row = await findIdentityByUserId(env.DB, userId);
  if (!row) {
    return null;
  }
  return {
    provider: row.provider,
    subject_hash: row.subject_hash.slice(0, 16),
    display_name: row.display_name,
    email: row.email,
    last_login_at: row.last_login_at,
    reauth_required: row.reauth_required === 1,
  };
}
