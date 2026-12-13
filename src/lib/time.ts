// 时间工具：统一 Unix 毫秒（UTC），业务日按 Asia/Shanghai 计算

const SHANGHAI_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 当前毫秒时间戳 */
export function nowMs(): number {
  return Date.now();
}

/** 按 Asia/Shanghai 计算业务日 YYYY-MM-DD */
export function businessDate(ms: number = Date.now()): string {
  const parts = SHANGHAI_FORMATTER.formatToParts(new Date(ms));
  const year = parts.find((part) => part.type === 'year')?.value ?? '1970';
  const month = parts.find((part) => part.type === 'month')?.value ?? '01';
  const day = parts.find((part) => part.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/** 解析时间入参（毫秒时间戳或 ISO-8601），失败回退默认值 */
export function parseTimeInput(value: string | number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/** 指标窗口转毫秒 */
export function windowToMs(window: string): number {
  const map: Record<string, number> = {
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  };
  return map[window] ?? map['24h'] ?? 86400000;
}

/** 毫秒转 ISO 字符串（仅用于日志展示） */
export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}
