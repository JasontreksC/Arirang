import { pool } from './pool.js';

// mysql2 의 CALL 은 [결과집합 배열, 메타] 형태다. 프로시저는 결과 행을 하나만 돌려준다.
function firstRow(result) {
  const sets = result[0];
  if (Array.isArray(sets) && Array.isArray(sets[0])) return sets[0][0] ?? null;
  if (Array.isArray(sets)) return sets[0] ?? null;
  return null;
}

export async function issueEmailCode({ userId, purpose, codeHash, requestIp }) {
  const result = await pool.query('CALL sp_issue_email_code(?, ?, ?, ?)', [
    userId,
    purpose,
    codeHash,
    requestIp || null,
  ]);
  const row = firstRow(result);
  if (!row?.status) throw new Error('sp_issue_email_code 결과가 없습니다');
  return {
    status: row.status,
    retryAfterSec: Number(row.retry_after_sec ?? 0),
    emailCodeId: row.email_code_id == null ? null : Number(row.email_code_id),
  };
}

export async function consumeEmailCode({ userId, purpose, codeHash }) {
  const result = await pool.query('CALL sp_consume_email_code(?, ?, ?)', [userId, purpose, codeHash]);
  const row = firstRow(result);
  if (!row?.status) throw new Error('sp_consume_email_code 결과가 없습니다');
  return {
    status: row.status,
    attemptsLeft: Number(row.attempts_left ?? 0),
  };
}
