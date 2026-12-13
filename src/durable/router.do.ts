// 路由并发计数与粘性会话 Durable Object（每个账号一个实例，粘性单独实例）

import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../config/env';

/** 并发计数条目 */
interface ConcurrencyEntry {
  count: number;
  updatedAt: number;
}

/** 粘性条目 */
interface StickyEntry {
  accountId: string;
  expiresAt: number;
}

/** 并发计数过期时间（防止实例异常导致计数泄漏） */
const CONCURRENCY_STALE_MS = 5 * 60 * 1000;

/** Durable Object：acquire/release 并发计数 + sticky 会话粘性 + alarm 清理 */
export class RouterDurableObject extends DurableObject<Env> {
  /** 处理 DO 内部 RPC 请求 */
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? ((await request.json()) as Record<string, unknown>) : {};
    switch (url.pathname) {
      case '/acquire':
        return this.acquire(Number(body.limit ?? 0));
      case '/release':
        return this.release();
      case '/sticky/get':
        return this.getSticky(String(body.key ?? ''));
      case '/sticky/set':
        return this.setSticky(String(body.key ?? ''), String(body.accountId ?? ''), Number(body.ttlSec ?? 600));
      default:
        return new Response('not found', { status: 404 });
    }
  }

  /** 申请一个并发槽位，超出上限返回 ok=false */
  private async acquire(limit: number): Promise<Response> {
    const now = Date.now();
    const entry = (await this.ctx.storage.get<ConcurrencyEntry>('count')) ?? { count: 0, updatedAt: now };
    if (entry.count >= Math.max(1, limit)) {
      return Response.json({ ok: false, active: entry.count });
    }
    await this.ctx.storage.put<ConcurrencyEntry>('count', { count: entry.count + 1, updatedAt: now });
    await this.ensureAlarm(now);
    return Response.json({ ok: true, active: entry.count + 1 });
  }

  /** 释放一个并发槽位 */
  private async release(): Promise<Response> {
    const entry = await this.ctx.storage.get<ConcurrencyEntry>('count');
    if (!entry || entry.count <= 0) {
      return Response.json({ ok: true, active: 0 });
    }
    const next = entry.count - 1;
    if (next <= 0) {
      await this.ctx.storage.delete('count');
    } else {
      await this.ctx.storage.put<ConcurrencyEntry>('count', { count: next, updatedAt: Date.now() });
    }
    return Response.json({ ok: true, active: Math.max(0, next) });
  }

  /** 读取粘性账号 */
  private async getSticky(key: string): Promise<Response> {
    if (!key) {
      return Response.json({ accountId: null });
    }
    const entry = await this.ctx.storage.get<StickyEntry>(`s:${key}`);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) {
        await this.ctx.storage.delete(`s:${key}`);
      }
      return Response.json({ accountId: null });
    }
    return Response.json({ accountId: entry.accountId });
  }

  /** 写入粘性账号 */
  private async setSticky(key: string, accountId: string, ttlSec: number): Promise<Response> {
    if (!key || !accountId) {
      return Response.json({ ok: false });
    }
    const now = Date.now();
    await this.ctx.storage.put<StickyEntry>(`s:${key}`, {
      accountId,
      expiresAt: now + Math.max(1, ttlSec) * 1000,
    });
    await this.ensureAlarm(now);
    return Response.json({ ok: true });
  }

  /** 确保有 alarm 用于清理过期数据 */
  private async ensureAlarm(now: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null) {
      await this.ctx.storage.setAlarm(now + 60_000);
    }
  }

  /** alarm 清理过期并发计数与粘性记录 */
  override async alarm(): Promise<void> {
    const now = Date.now();
    const concurrency = await this.ctx.storage.get<ConcurrencyEntry>('count');
    if (concurrency && now - concurrency.updatedAt > CONCURRENCY_STALE_MS) {
      await this.ctx.storage.delete('count');
    }
    const stickyEntries = await this.ctx.storage.list<StickyEntry>({ prefix: 's:' });
    for (const [key, entry] of stickyEntries) {
      if (entry.expiresAt <= now) {
        await this.ctx.storage.delete(key);
      }
    }
    const remaining = await this.ctx.storage.list({ limit: 1 });
    if (remaining.size > 0) {
      await this.ctx.storage.setAlarm(now + 60_000);
    }
  }
}
