// 环境变量类型与运行时配置读取：缺失即抛配置错误（不泄露具体值）

import { base64ToBytes } from '../lib/crypto';
import { AppError } from '../lib/errors';
import type {
  AccountingQueueMessage,
  ArchiveQueueMessage,
  CheckinQueueMessage,
  SyncQueueMessage,
} from '../contracts/queue';

/** Worker 绑定与变量（与 wrangler.toml 保持一致） */
export interface Env {
  DB: D1Database;
  KV_STATE: KVNamespace;
  LOG_BUCKET: R2Bucket;
  ROUTER_DO?: DurableObjectNamespace;
  QUEUE_SYNC?: Queue<SyncQueueMessage>;
  QUEUE_CHECKIN?: Queue<CheckinQueueMessage>;
  QUEUE_ACCOUNTING?: Queue<AccountingQueueMessage>;
  QUEUE_ARCHIVE?: Queue<ArchiveQueueMessage>;

  APP_ENV?: string;
  APP_VERSION?: string;
  ADMIN_ORIGIN?: string;

  MASTER_KEY: string;
  MASTER_KEY_PREVIOUS?: string;
  ADMIN_JWT_SECRET: string;
  IP_SALT: string;

  OAUTH_CLIENT_ID: string;
  OAUTH_CLIENT_SECRET: string;
  OAUTH_REDIRECT_URI: string;
  OAUTH_AUTHORIZE_URL: string;
  OAUTH_TOKEN_URL: string;
  OAUTH_USERINFO_URL: string;
}

/** 统一认证配置 */
export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
}

/** 运行时配置 */
export interface RuntimeConfig {
  appEnv: string;
  appVersion: string;
  adminOrigins: string[];
  masterKey: string;
  masterKeyPrevious: string | null;
  jwtSecret: string;
  ipSalt: string;
  oauth: OAuthConfig;
}

/** 读取必填字符串，缺失即抛 5001 */
function required(value: string | undefined, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AppError(5001, `服务配置缺失：${name}`);
  }
  return value.trim();
}

/** 读取并校验运行时配置 */
export function readConfig(env: Env): RuntimeConfig {
  const masterKey = required(env.MASTER_KEY, 'MASTER_KEY');
  if (base64ToBytes(masterKey).length !== 32) {
    throw new AppError(5001, '服务配置错误：MASTER_KEY 必须为 32 字节 base64');
  }
  const jwtSecret = required(env.ADMIN_JWT_SECRET, 'ADMIN_JWT_SECRET');
  if (jwtSecret.length < 32) {
    throw new AppError(5001, '服务配置错误：ADMIN_JWT_SECRET 长度不足 32');
  }
  return {
    appEnv: env.APP_ENV?.trim() || 'development',
    appVersion: env.APP_VERSION?.trim() || '1.0.0',
    adminOrigins: (env.ADMIN_ORIGIN ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
    masterKey,
    masterKeyPrevious: env.MASTER_KEY_PREVIOUS?.trim() || null,
    jwtSecret,
    ipSalt: required(env.IP_SALT, 'IP_SALT'),
    oauth: {
      clientId: required(env.OAUTH_CLIENT_ID, 'OAUTH_CLIENT_ID'),
      clientSecret: required(env.OAUTH_CLIENT_SECRET, 'OAUTH_CLIENT_SECRET'),
      redirectUri: required(env.OAUTH_REDIRECT_URI, 'OAUTH_REDIRECT_URI'),
      authorizeUrl: required(env.OAUTH_AUTHORIZE_URL, 'OAUTH_AUTHORIZE_URL'),
      tokenUrl: required(env.OAUTH_TOKEN_URL, 'OAUTH_TOKEN_URL'),
      userinfoUrl: required(env.OAUTH_USERINFO_URL, 'OAUTH_USERINFO_URL'),
    },
  };
}
