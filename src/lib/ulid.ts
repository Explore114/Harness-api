// ULID 生成（26 位 Crockford Base32，字典序即时间序，同毫秒内单调递增）

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LEN = 10;
const RANDOM_LEN = 16;

let lastTime = -1;
let lastRandom: number[] = [];

/** 生成指定数量的随机 0-31 字符下标 */
function randomChars(size: number): number[] {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  const chars: number[] = [];
  for (let i = 0; i < size; i += 1) {
    chars.push((bytes[i] ?? 0) % 32);
  }
  return chars;
}

/** 对随机部分做 +1（含进位），保证同毫秒内严格递增 */
function incrementRandom(chars: number[]): number[] {
  const next = [...chars];
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const value = next[i] ?? 0;
    if (value < 31) {
      next[i] = value + 1;
      return next;
    }
    next[i] = 0;
  }
  return next;
}

/** 生成一个 ULID（默认使用当前时间） */
export function ulid(now: number = Date.now()): string {
  let time = Math.floor(now);
  if (time < lastTime) {
    time = lastTime;
  }
  let random: number[];
  if (time === lastTime && lastRandom.length > 0) {
    random = incrementRandom(lastRandom);
  } else {
    random = randomChars(RANDOM_LEN);
  }
  lastTime = time;
  lastRandom = random;

  let encodedTime = '';
  let remainder = time;
  for (let i = 0; i < TIME_LEN; i += 1) {
    const index = remainder % 32;
    encodedTime = `${ALPHABET[index]}${encodedTime}`;
    remainder = Math.floor(remainder / 32);
  }
  return encodedTime + random.map((index) => ALPHABET[index]).join('');
}

/** 校验字符串是否为合法 ULID */
export function isUlid(value: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value);
}
