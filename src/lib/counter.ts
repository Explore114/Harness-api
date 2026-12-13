// KV 固定窗口计数器（限流与软配额）：KV 不可用时放行，避免影响可用性

/** 累加计数并判断是否仍在限额内 */
export async function acquireCounter(
  kv: KVNamespace,
  key: string,
  limit: number,
  ttlSec: number,
  amount = 1,
): Promise<boolean> {
  try {
    const raw = await kv.get(key);
    const current = raw ? Number.parseInt(raw, 10) : 0;
    const next = (Number.isFinite(current) ? current : 0) + amount;
    if (next > limit) {
      return false;
    }
    await kv.put(key, String(next), { expirationTtl: ttlSec });
    return true;
  } catch {
    return true;
  }
}

/** 读取计数当前值（KV 不可用返回 0） */
export async function readCounter(kv: KVNamespace, key: string): Promise<number> {
  try {
    const raw = await kv.get(key);
    const value = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}
