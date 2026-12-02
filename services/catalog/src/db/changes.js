import { pool } from './pool.js';

// 필드 단위 변경 내역. 값이 같으면 null (행을 만들지 않는다).
export function fieldDiff(before, after, keys) {
  const out = {};
  for (const key of keys) {
    const from = before?.[key] ?? null;
    const to = after?.[key] ?? null;
    if (from == null && to == null) continue;
    if (from == null || to == null || String(from) !== String(to)) out[key] = { from, to };
  }
  return Object.keys(out).length ? out : null;
}

function clip(value, max) {
  if (value == null) return null;
  const text = String(value);
  return text.length <= max ? text : text.slice(0, max);
}

// 같은 트랜잭션(conn) 또는 풀에 변경 행을 넣는다. 자리표시자 개수는 행 수로만 만든다.
export async function insertChanges(conn, rows) {
  const list = rows.filter(Boolean);
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const sql = `INSERT INTO sync_job_changes
      (sync_job_id, entity_type, entity_id, action, changed_fields, message)
      VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`;
    const params = [];
    for (const row of chunk) {
      params.push(
        row.syncJobId,
        row.entityType,
        row.entityId ?? null,
        row.action,
        row.changedFields ? JSON.stringify(row.changedFields) : null,
        clip(row.message, 500),
      );
    }
    await conn.query(sql, params);
  }
}

// 작업 한 건의 action·대상별 건수. ix_sync_job_changes_job (sync_job_id, action, entity_type)
export async function summarizeChanges(jobId) {
  const [rows] = await pool.query(
    `SELECT action, entity_type, COUNT(*) AS n
       FROM sync_job_changes
      WHERE sync_job_id = ?
      GROUP BY action, entity_type`,
    [jobId],
  );
  return rows;
}
