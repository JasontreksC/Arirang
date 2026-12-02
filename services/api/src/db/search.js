import { pool } from './pool.js';

const NGRAM_MIN = 2; // ngram_token_size 기본값

// FULLTEXT 불리언 모드 연산자를 지우고 낱말로 나눈다(사용자 입력을 연산자로 해석하지 않게)
function terms(query) {
  return query.replace(/[+\-<>()~*"@]/g, ' ').split(/\s+/).filter(Boolean);
}

// 일치한 곡 ID 목록(matchSql)에 곡 정보를 붙인다.
// v_track_detail 은 SELECT 절 서브쿼리 때문에 병합되지 않고 전체가 임시 테이블로 만들어지므로,
// 검색에서는 뷰 대신 FULLTEXT 로 먼저 ID를 좁힌 뒤 PK 조인으로 필요한 행만 읽는다(EXPLAIN: docs/ERD.md).
function withTrackInfo(matchSql) {
  return `
    SELECT t.track_id, t.title, t.title_ko, al.album_id, al.title AS album_title, al.cover_url,
           t.preview_url, t.preview_source, t.itunes_track_url,
           COALESCE(s.review_count, 0) AS review_count, s.avg_rating,
           (SELECT GROUP_CONCAT(COALESCE(ar.name_ko, ar.name) ORDER BY ta2.position SEPARATOR ', ')
              FROM track_artists ta2 JOIN artists ar ON ar.artist_id = ta2.artist_id
             WHERE ta2.track_id = t.track_id) AS artist_names
      FROM (${matchSql}) m
      JOIN tracks t            ON t.track_id = m.track_id
      LEFT JOIN albums al      ON al.album_id = t.album_id
      LEFT JOIN track_stats s  ON s.track_id = t.track_id
     ORDER BY review_count DESC, t.track_id
     LIMIT ?`;
}

/**
 * 곡명·한글명·아티스트명 검색.
 * - 2자 이상 낱말: ngram FULLTEXT(불리언 모드, 모든 낱말 포함 +w1 +w2)
 * - 전부 1자면: 접두 LIKE (ngram 은 1자 토큰을 만들지 않는다)
 */
export async function searchTracks(query, limit = 50) {
  const words = terms(query);
  const longWords = words.filter((w) => [...w].length >= NGRAM_MIN);

  if (longWords.length > 0) {
    const against = longWords.map((w) => `+${w}`).join(' ');
    const [rows] = await pool.query(
      withTrackInfo(`
        SELECT track_id FROM tracks WHERE MATCH (title, title_ko) AGAINST (? IN BOOLEAN MODE)
        UNION
        SELECT ta.track_id FROM artists a JOIN track_artists ta ON ta.artist_id = a.artist_id
         WHERE MATCH (a.name, a.name_ko) AGAINST (? IN BOOLEAN MODE)`),
      [against, against, limit],
    );
    return rows;
  }

  if (words.length === 0) return [];
  // 1자 검색어는 '좋은 날'의 '날'처럼 중간에 있어도 찾도록 포함 검색(LIKE %x%)을 한다.
  // 인덱스를 못 쓰는 전체 스캔이지만 1자 검색에만 쓰이고 곡 수가 수백 곡 규모라 감수한다. 와일드카드 문자는 이스케이프
  const pattern = `%${words[0].replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [rows] = await pool.query(
    withTrackInfo(`
      SELECT track_id FROM tracks WHERE title LIKE ? OR title_ko LIKE ?
      UNION
      SELECT ta.track_id FROM artists a JOIN track_artists ta ON ta.artist_id = a.artist_id
       WHERE a.name LIKE ? OR a.name_ko LIKE ?`),
    [pattern, pattern, pattern, pattern, limit],
  );
  return rows;
}

// 검색어로 시작된 외부 가져오기 작업 상태(sync_jobs 는 catalog 가 쓰고 api 는 읽기만 한다)
export async function findImportJob(jobId) {
  const [rows] = await pool.query(
    `SELECT sync_job_id, status, items_total, items_done, error_message
       FROM sync_jobs WHERE sync_job_id = ? AND job_type = 'search_import'`,
    [jobId],
  );
  return rows[0] ?? null;
}
