import { pool } from './pool.js';

// 곡 상세: v_track_detail 뷰가 앨범·커버·아티스트·누적 통계를 합쳐 준다
export async function findTrackDetail(trackId) {
  const [rows] = await pool.query('SELECT * FROM v_track_detail WHERE track_id = ?', [trackId]);
  return rows[0] ?? null;
}

// 앨범 유형·수록 곡 수. tracks PK 와 ix_tracks_album(album_id, track_no) 로 좁힌다.
export async function findTrackExtraMeta(trackId) {
  const [rows] = await pool.query(
    `SELECT t.track_no, t.source, a.album_type, a.release_date AS album_release_date,
            (SELECT COUNT(*) FROM tracks t2 WHERE t2.album_id = t.album_id) AS album_track_count
       FROM tracks t
       LEFT JOIN albums a ON a.album_id = t.album_id
      WHERE t.track_id = ?`,
    [trackId],
  );
  return rows[0] ?? null;
}

// 크레딧. track_artists PK (track_id, artist_id) 로 한 곡만 읽는다.
export async function listTrackArtists(trackId) {
  const [rows] = await pool.query(
    `SELECT ar.artist_id, ar.name, ar.name_ko, ar.country, ta.position, ta.role
       FROM track_artists ta
       JOIN artists ar ON ar.artist_id = ta.artist_id
      WHERE ta.track_id = ?
      ORDER BY ta.position`,
    [trackId],
  );
  return rows;
}

// 장르. track_genres PK (track_id, genre_id) 로 한 곡만 읽는다.
export async function listTrackGenres(trackId) {
  const [rows] = await pool.query(
    `SELECT g.genre_id, g.name, g.slug
       FROM track_genres tg
       JOIN genres g ON g.genre_id = tg.genre_id
      WHERE tg.track_id = ?
      ORDER BY g.genre_id`,
    [trackId],
  );
  return rows;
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
