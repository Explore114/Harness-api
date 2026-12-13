// 凭证加解密：AES-256-GCM + 密钥版本（k1 当前，k0 上一版本），密文永不返回前端

import type { Env } from '../../config/env';
import { readConfig } from '../../config/env';
import { aesGcmDecrypt, aesGcmEncrypt, sha256Hex } from '../../lib/crypto';
import { AppError } from '../../lib/errors';

/** 当前密钥版本 */
export const CURRENT_KEY_ID = 'k1';

/** 上一版本密钥 ID */
const PREVIOUS_KEY_ID = 'k0';

/** 加密凭证并生成指纹 */
export async function encryptCredential(
  env: Env,
  secret: string,
): Promise<{ cipher: string; keyId: string; fingerprint: string }> {
  const config = readConfig(env);
  const cipher = await aesGcmEncrypt(secret, config.masterKey);
  const fingerprint = await sha256Hex(secret);
  return { cipher, keyId: CURRENT_KEY_ID, fingerprint };
}

/** 解析密钥版本对应的密钥 */
function keyForVersion(env: Env, keyId: string): { current: string; previous: string | null } {
  const config = readConfig(env);
  if (keyId === PREVIOUS_KEY_ID) {
    return { current: config.masterKeyPrevious ?? config.masterKey, previous: null };
  }
  return { current: config.masterKey, previous: config.masterKeyPrevious };
}

/** 解密凭证（支持上一版本密钥回退） */
export async function decryptCredential(env: Env, cipher: string, keyId: string): Promise<string> {
  const keys = keyForVersion(env, keyId);
  try {
    return await aesGcmDecrypt(cipher, keys.current);
  } catch {
    if (keys.previous) {
      try {
        return await aesGcmDecrypt(cipher, keys.previous);
      } catch {
        throw new AppError(5001, '凭证解密失败，请重新轮换凭证');
      }
    }
    throw new AppError(5001, '凭证解密失败，请重新轮换凭证');
  }
}

/** 凭证指纹后四位（用于界面展示） */
export function fingerprintLast4(fingerprint: string): string {
  return fingerprint.slice(-4);
}
