// 审计服务：所有写操作留痕，凭证类字段统一替换为 [redacted]

import type { AuditLogInput } from '../../contracts/types';
import { ulid } from '../../lib/ulid';
import { insertAuditLog } from './repo';

/** 敏感字段名（小写比较） */
const SENSITIVE_KEYS = new Set([
  'credential',
  'credential_cipher',
  'credentialcipher',
  'checkin_credential',
  'checkin_credential_cipher',
  'checkincredential',
  'secret',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'refresh_token_cipher',
  'authorization',
  'cookie',
  'password',
  'password_hash',
  'key',
  'key_hash',
  'keyhash',
  'client_secret',
]);

/** 递归脱敏对象 */
function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value ?? null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item, depth + 1));
  }
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      result[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[redacted]' : sanitize(item, depth + 1);
    }
    return result;
  }
  if (typeof value === 'string' && value.length > 1024) {
    return `${value.slice(0, 1024)}…`;
  }
  return value;
}

/** 序列化 before/after，超长截断 */
function serialize(value: unknown): string | null {
  if (value === undefined) {
    return null;
  }
  const text = JSON.stringify(sanitize(value));
  return text.length <= 8192 ? text : `${text.slice(0, 8192)}…`;
}

/** 写入审计日志 */
export async function writeAudit(db: D1Database, input: AuditLogInput): Promise<void> {
  await insertAuditLog(db, {
    id: ulid(),
    actorType: input.actorType,
    actorId: input.actorId,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    beforeJson: serialize(input.before),
    afterJson: serialize(input.after),
    ipHash: input.ipHash ?? null,
    createdAt: Date.now(),
  });
}
