import { pool } from './pool.js';

// 기간을 주지 않으면 해당 유형의 최신 스냅숏을 고른다
export async function findSnapshot(chartType, periodStart) {
  const [rows] = periodStart
    ? await pool.query(
        'SELECT snapshot_id, chart_type, period_start, period_end FROM chart_snapshots WHERE chart_type = ? AND period_start = ?',
        [chartType, periodStart],
      )
    : await pool.query(
        `SELECT snapshot_id, chart_type, period_start, period_end FROM chart_snapshots
          WHERE chart_type = ? ORDER BY period_start DESC LIMIT 1`,
        [chartType],
      );
  return rows[0] ?? null;
}

// 순위 변동(movement, rank_change)은 v_chart_entry_detail 뷰가 계산한다
export async function listEntries(snapshotId) {
  const [rows] = await pool.query(
    `SELECT rank_no, prev_rank, movement, rank_change, score, avg_rating, review_count,
            track_id, title, title_ko, artist_names, album_title, cover_url,
            preview_url, preview_source, itunes_track_url
       FROM v_chart_entry_detail
      WHERE snapshot_id = ?
      ORDER BY rank_no`,
    [snapshotId],
  );
  return rows;
}

export async function listPeriods(chartType) {
  const [rows] = await pool.query(
    'SELECT period_start, period_end FROM chart_snapshots WHERE chart_type = ? ORDER BY period_start DESC LIMIT 30',
    [chartType],
  );
  return rows;
}
