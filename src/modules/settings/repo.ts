// 系统配置仓储（system_settings）

import type { SystemSetting } from '../../contracts/types';

/** 配置行 */
interface SettingRow {
  key: string;
  value_json: string;
  description: string | null;
  updated_at: number;
  updated_by: string | null;
}

/** 查询单个配置原始值 */
export async function findSettingValue(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value_json FROM system_settings WHERE key = ?').bind(key).first<{ value_json: string }>();
  return row?.value_json ?? null;
}

/** 列出全部配置 */
export async function listSettings(db: D1Database): Promise<SystemSetting[]> {
  const result = await db
    .prepare('SELECT key, value_json, description, updated_at, updated_by FROM system_settings ORDER BY key')
    .all<SettingRow>();
  return (result.results ?? []).map((row) => ({
    key: row.key,
    valueJson: row.value_json,
    description: row.description,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  }));
}

/** 写入配置（存在则覆盖） */
export async function upsertSetting(
  db: D1Database,
  input: { key: string; valueJson: string; description: string | null; updatedBy: string; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO system_settings (key, value_json, description, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         description = COALESCE(excluded.description, system_settings.description),
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
    )
    .bind(input.key, input.valueJson, input.description, input.now, input.updatedBy)
    .run();
}
