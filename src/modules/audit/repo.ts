// 审计日志仓储（audit_logs）

/** 插入审计日志 */
export async function insertAuditLog(
  db: D1Database,
  input: {
    id: string;
    actorType: string;
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    beforeJson: string | null;
    afterJson: string | null;
    ipHash: string | null;
    createdAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs
        (id, actor_type, actor_id, action, target_type, target_id, before_json, after_json, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.actorType,
      input.actorId,
      input.action,
      input.targetType,
      input.targetId,
      input.beforeJson,
      input.afterJson,
      input.ipHash,
      input.createdAt,
    )
    .run();
}

/** 审计日志行 */
export interface AuditRow {
  id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  target_type: string;
  target_id: string;
  before_json: string | null;
  after_json: string | null;
  ip_hash: string | null;
  created_at: number;
}

/** 分页检索审计日志 */
export async function queryAuditLogs(
  db: D1Database,
  filter: {
    actorId?: string;
    action?: string;
    targetId?: string;
    from?: number;
    to?: number;
    cursor?: string;
    limit: number;
  },
): Promise<AuditRow[]> {
  const clauses: string[] = [];
  const binds: unknown[] = [];
  if (filter.actorId) {
    clauses.push('actor_id = ?');
    binds.push(filter.actorId);
  }
  if (filter.action) {
    clauses.push('action = ?');
    binds.push(filter.action);
  }
  if (filter.targetId) {
    clauses.push('target_id = ?');
    binds.push(filter.targetId);
  }
  if (filter.from !== undefined) {
    clauses.push('created_at >= ?');
    binds.push(filter.from);
  }
  if (filter.to !== undefined) {
    clauses.push('created_at <= ?');
    binds.push(filter.to);
  }
  if (filter.cursor) {
    clauses.push('id < ?');
    binds.push(filter.cursor);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const statement = db.prepare(
    `SELECT id, actor_type, actor_id, action, target_type, target_id, before_json, after_json, ip_hash, created_at
     FROM audit_logs ${where} ORDER BY id DESC LIMIT ?`,
  );
  const result = await statement
    .bind(...binds, filter.limit + 1)
    .all<AuditRow>();
  return result.results ?? [];
}
