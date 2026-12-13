// 渠道仓储（channels）

import type { AuthType, Channel, ChannelCode, CheckinProvider } from '../../contracts/types';

/** 渠道行 */
export interface ChannelRow {
  id: string;
  code: string;
  name: string;
  auth_type: string;
  base_url: string;
  adapter_version: string;
  checkin_provider: string;
  priority: number;
  enabled: number;
  default_concurrency: number;
  timeout_connect_ms: number;
  timeout_idle_ms: number;
  timeout_total_ms: number;
  config_json: string | null;
  created_at: number;
  updated_at: number;
}

/** 解析 config_json */
function parseConfig(value: string | null): Record<string, unknown> {
  if (!value) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 行转领域对象 */
export function mapChannel(row: ChannelRow): Channel {
  return {
    id: row.id,
    code: row.code as ChannelCode,
    name: row.name,
    authType: row.auth_type as AuthType,
    baseUrl: row.base_url,
    adapterVersion: row.adapter_version,
    checkinProvider: row.checkin_provider as CheckinProvider,
    priority: row.priority,
    enabled: row.enabled === 1,
    defaultConcurrency: row.default_concurrency,
    timeoutConnectMs: row.timeout_connect_ms,
    timeoutIdleMs: row.timeout_idle_ms,
    timeoutTotalMs: row.timeout_total_ms,
    config: parseConfig(row.config_json),
  };
}

/** 列出全部渠道 */
export async function listChannelRows(db: D1Database): Promise<ChannelRow[]> {
  const result = await db.prepare('SELECT * FROM channels ORDER BY priority ASC, code ASC').all<ChannelRow>();
  return result.results ?? [];
}

/** 按 ID 查询渠道 */
export async function findChannelById(db: D1Database, id: string): Promise<Channel | null> {
  const row = await db.prepare('SELECT * FROM channels WHERE id = ?').bind(id).first<ChannelRow>();
  return row ? mapChannel(row) : null;
}

/** 按编码查询渠道 */
export async function findChannelByCode(db: D1Database, code: string): Promise<Channel | null> {
  const row = await db.prepare('SELECT * FROM channels WHERE code = ?').bind(code).first<ChannelRow>();
  return row ? mapChannel(row) : null;
}

/** 更新渠道配置（动态字段，全部参数化） */
export async function updateChannelRow(
  db: D1Database,
  id: string,
  patch: {
    name?: string;
    baseUrl?: string;
    adapterVersion?: string;
    checkinProvider?: string;
    priority?: number;
    enabled?: boolean;
    defaultConcurrency?: number;
    timeoutConnectMs?: number;
    timeoutIdleMs?: number;
    timeoutTotalMs?: number;
    configJson?: string;
    now: number;
  },
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const binds: unknown[] = [patch.now];
  const columns: Array<[string, unknown]> = [
    ['name', patch.name],
    ['base_url', patch.baseUrl],
    ['adapter_version', patch.adapterVersion],
    ['checkin_provider', patch.checkinProvider],
    ['priority', patch.priority],
    ['enabled', patch.enabled === undefined ? undefined : patch.enabled ? 1 : 0],
    ['default_concurrency', patch.defaultConcurrency],
    ['timeout_connect_ms', patch.timeoutConnectMs],
    ['timeout_idle_ms', patch.timeoutIdleMs],
    ['timeout_total_ms', patch.timeoutTotalMs],
    ['config_json', patch.configJson],
  ];
  for (const [column, value] of columns) {
    if (value !== undefined) {
      sets.push(`${column} = ?`);
      binds.push(value);
    }
  }
  binds.push(id);
  await db.prepare(`UPDATE channels SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
}
