// WebCrypto 封装：哈希、AES-256-GCM 加解密、安全随机与常量时间比较（禁止 Node crypto）

const textEncoder = new TextEncoder();
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** 二进制转 Base64 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Base64 转二进制 */
export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** 生成安全随机字节 */
export function randomBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** 生成 base64url 随机串（默认 32 字节 → 43 字符） */
export function randomBase64Url(byteLength = 32): string {
  return bytesToBase64(randomBytes(byteLength))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** 生成指定长度的 base62 随机串（用于 API Key） */
export function randomBase62(length = 32): string {
  const chars: string[] = [];
  while (chars.length < length) {
    const bytes = randomBytes(length - chars.length + 8);
    for (const byte of bytes) {
      // 拒绝采样，避免取模偏置
      if (byte < 248 && chars.length < length) {
        chars.push(BASE62[byte % 62] ?? '0');
      }
    }
  }
  return chars.join('');
}

/** 计算 SHA-256 十六进制摘要 */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 导入 AES-256-GCM 密钥 */
async function importAesKey(keyBase64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(keyBase64);
  if (raw.length !== 32) {
    throw new Error('MASTER_KEY 必须为 32 字节的 base64 编码');
  }
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** AES-256-GCM 加密，输出 base64(nonce[12] + ciphertext + tag) */
export async function aesGcmEncrypt(plaintext: string, keyBase64: string): Promise<string> {
  const key = await importAesKey(keyBase64);
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncoder.encode(plaintext));
  const merged = new Uint8Array(iv.length + ciphertext.byteLength);
  merged.set(iv, 0);
  merged.set(new Uint8Array(ciphertext), iv.length);
  return bytesToBase64(merged);
}

/** AES-256-GCM 解密，输入 base64(nonce[12] + ciphertext + tag) */
export async function aesGcmDecrypt(payloadBase64: string, keyBase64: string): Promise<string> {
  const key = await importAesKey(keyBase64);
  const merged = base64ToBytes(payloadBase64);
  if (merged.length <= 12) {
    throw new Error('凭证密文格式非法');
  }
  const iv = merged.subarray(0, 12);
  const ciphertext = merged.subarray(12);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

/** 常量时间字符串比较（避免时序侧信道） */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
