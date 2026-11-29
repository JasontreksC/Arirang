import { pool } from './pool.js';

// 곡 상세: v_track_detail 뷰가 앨범·커버·아티스트·누적 통계를 합쳐 준다
export async function findTrackDetail(trackId) {
  const [rows] = await pool.query('SELECT * FROM v_track_detail WHERE track_id = ?', [trackId]);
  return rows[0] ?? null;
}

// 평점 분포: ix_reviews_track_rating 커버링 인덱스로 집계한다
export async function ratingDistribution(trackId) {
  const [rows] = await pool.query(
    'SELECT rating, COUNT(*) AS cnt FROM reviews WHERE track_id = ? GROUP BY rating',
    [trackId],
  );
  const counts = new Map(rows.map((r) => [r.rating, r.cnt]));
  return Array.from({ length: 10 }, (_, i) => ({ rating: i + 1, count: counts.get(i + 1) ?? 0 }));
}
