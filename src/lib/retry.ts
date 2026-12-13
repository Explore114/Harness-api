// 指数退避计算（仅用于队列重投延迟，不在请求路径内 sleep）

/** 计算第 attempt 次失败后的退避毫秒：2s / 8s / 30s */
export function expBackoffMs(attempt: number, baseMs = 2000, factor = 4, maxMs = 30000): number {
  const value = baseMs * Math.pow(factor, Math.max(0, attempt - 1));
  return Math.min(Math.round(value), maxMs);
}

/** 签到重试退避：30s / 120s / 600s */
export function checkinBackoffMs(attempt: number): number {
  const table = [30, 120, 600];
  const index = Math.min(Math.max(attempt - 1, 0), table.length - 1);
  return (table[index] ?? 600) * 1000;
}

/** 线性退避（用于冷却时间：now + 60s * n） */
export function cooldownMs(attempt: number): number {
  return 60_000 * Math.max(1, attempt);
}
