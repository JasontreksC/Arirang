import { pool, withDbRetry } from './pool.js';

// sync_jobs: 외부 API 가져오기·차트 집계 작업 이력(쓰기 소유: catalog)

export async function createJob(jobType, params, requestedBy = null) {
  const [r] = await pool.query(
    'INSERT INTO sync_jobs (job_type, status, params, requested_by) VALUES (?, \'queued\', ?, ?)',
    [jobType, JSON.stringify(params ?? {}), requestedBy],
  );
  return r.insertId;
}

export async function markRunning(jobId, itemsTotal) {
  await withDbRetry(() => pool.query(
    'UPDATE sync_jobs SET status = \'running\', started_at = NOW(), items_total = ? WHERE sync_job_id = ?',
    [itemsTotal, jobId],
  ));
}

export async function setProgress(jobId, itemsDone, itemsTotal) {
  await withDbRetry(() => pool.query(
    'UPDATE sync_jobs SET items_done = ?, items_total = ? WHERE sync_job_id = ?',
    [itemsDone, itemsTotal, jobId],
  ));
}

export async function finishJob(jobId, status, errorMessage = null) {
  await withDbRetry(() => pool.query(
    'UPDATE sync_jobs SET status = ?, finished_at = NOW(), error_message = ? WHERE sync_job_id = ?',
    [status, errorMessage ? errorMessage.slice(0, 1000) : null, jobId],
  ));
}

export async function getJob(jobId) {
  const [rows] = await withDbRetry(() => pool.query(
    'SELECT sync_job_id, job_type, status, items_total, items_done, error_message FROM sync_jobs WHERE sync_job_id = ?',
    [jobId],
  ));
  return rows[0] ?? null;
}

// 같은 검색어로 진행 중이거나 10분 안에 끝난 작업이 있으면 다시 만들지 않는다(외부 API 호출 절약)
export async function findReusableSearchJob(query) {
  const [rows] = await pool.query(
    `SELECT sync_job_id, status FROM sync_jobs
      WHERE job_type = 'search_import'
        AND JSON_UNQUOTE(JSON_EXTRACT(params, '$.query')) = ?
        AND (status IN ('queued', 'running') OR (status = 'succeeded' AND created_at > NOW() - INTERVAL 10 MINUTE))
      ORDER BY sync_job_id DESC LIMIT 1`,
    [query],
  );
  return rows[0] ?? null;
}

// 같은 종류가 이미 큐에 있거나 실행 중인지. ix_sync_jobs_type_status (job_type, status, sync_job_id)
export async function findOpenJob(jobType) {
  const [rows] = await pool.query(
    `SELECT sync_job_id, status
       FROM sync_jobs
      WHERE job_type = ? AND status IN ('queued', 'running')
      ORDER BY sync_job_id DESC
      LIMIT 1`,
    [jobType],
  );
  return rows[0] ?? null;
}

// 재시작 전에 큐에 있던 작업은 메모리와 함께 사라졌으므로 실패로 정리한다
export async function failInterruptedJobs() {
  const [r] = await pool.query(
    `UPDATE sync_jobs SET status = 'failed', finished_at = NOW(), error_message = 'catalog 재시작으로 중단됨'
      WHERE status IN ('queued', 'running')`,
  );
  return r.affectedRows;
}
