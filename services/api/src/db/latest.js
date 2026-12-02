import { pool } from './pool.js';

// v_latest_tracks 와 같은 규칙의 실시간 조회. 뷰는 조회하지 않는다.
// 뷰를 SELECT … LIMIT 하면 윈도우 임시 테이블을 만든 뒤 제목·커버 조인을 상한 적용 전 행 전체에 하고 나서야 LIMIT 이 온다.
// 날짜 조건은 베이스 테이블에 직접 걸어 ix_tracks_release_date 범위(곡 날짜)로 좁힌다.
// 앨범 상한은 발매된 곡 전체에 대한 윈도우라 그 임시 테이블은 남는다.
// LIMIT 이 있는 파생 테이블은 병합되지 않으므로, 제목·아티스트 조인은 페이지 행에만 한다.
// 정렬: 발매일 내림차순, 같은 날은 앨범 id · 트랙 번호 · 곡 id (안정적인 페이지).
const LATEST_SQL = `
WITH eligible AS (
  SELECT t.track_id, t.release_date AS release_date, t.album_id, t.track_no
    FROM tracks t
   WHERE t.release_date IS NOT NULL
     AND t.release_date <= CURDATE()
  UNION ALL
  SELECT t.track_id, a.release_date, t.album_id, t.track_no
    FROM albums a
    JOIN tracks t
      ON t.album_id = a.album_id
     AND t.release_date IS NULL
   WHERE a.release_date IS NOT NULL
     AND a.release_date <= CURDATE()
),
capped AS (
  SELECT track_id, release_date, album_id, track_no,
         ROW_NUMBER() OVER (
           PARTITION BY album_id, IF(album_id IS NULL, track_id, 0)
           ORDER BY release_date DESC, track_no IS NULL, track_no, track_id
         ) AS album_rn
    FROM eligible
)
SELECT p.track_id, t.title, t.title_ko, p.album_id, a.title AS album_title, a.cover_url,
       t.preview_url, t.preview_source, t.itunes_track_url,
       p.release_date, COALESCE(s.review_count, 0) AS review_count, s.avg_rating,
       (SELECT GROUP_CONCAT(COALESCE(ar.name_ko, ar.name) ORDER BY ta.position SEPARATOR ', ')
          FROM track_artists ta
          JOIN artists ar ON ar.artist_id = ta.artist_id
         WHERE ta.track_id = p.track_id) AS artist_names
  FROM (
    SELECT track_id, release_date, album_id, track_no
      FROM capped
     WHERE album_rn <= 2
     ORDER BY release_date DESC, album_id IS NULL, album_id, track_no IS NULL, track_no, track_id
     LIMIT ? OFFSET ?
  ) p
  JOIN tracks t           ON t.track_id = p.track_id
  LEFT JOIN albums a      ON a.album_id = p.album_id
  LEFT JOIN track_stats s ON s.track_id = p.track_id
 ORDER BY p.release_date DESC, p.album_id IS NULL, p.album_id, p.track_no IS NULL, p.track_no, p.track_id`;

// limit 보다 한 줄 더 읽어 hasMore 를 판단한다. 아티스트 이름은 반환 행에만 붙는다.
export async function listLatestTracks(limit, offset) {
  const [rows] = await pool.query(LATEST_SQL, [limit + 1, offset]);
  const hasMore = rows.length > limit;
  return { rows: hasMore ? rows.slice(0, limit) : rows, hasMore };
}
