import { pool, withDbRetry } from './pool.js';

// 백필 대상 필터. 문자열은 이 맵에만 있고 요청 값을 SQL 에 붙이지 않는다.
const MODE_SQL = {
  unchecked: 'preview_checked_at IS NULL',
  missing: 'preview_url IS NULL',
  all: '1 = 1',
};

function httpsOrNull(url) {
  if (typeof url !== 'string' || !url.startsWith('https://') || url.length > 500) return null;
  return url;
}

function asItunesId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function groupTrackRows(rows) {
  const tracks = [];
  const byId = new Map();
  for (const row of rows) {
    let track = byId.get(row.track_id);
    if (!track) {
      track = {
        trackId: row.track_id,
        title: row.title,
        titleKo: row.title_ko ?? null,
        trackNo: row.track_no ?? null,
        durationMs: row.duration_ms ?? null,
        albumId: row.album_id ?? null,
        albumTitle: row.album_title ?? null,
        albumTitleKo: row.album_title_ko ?? null,
        albumReleaseDate: row.album_release_date ?? null,
        albumCoverUrl: row.album_cover_url ?? null,
        releaseDate: row.track_release_date ?? null,
        previewUrl: row.preview_url ?? null,
        artists: [],
      };
      byId.set(row.track_id, track);
      tracks.push(track);
    }
    if (row.artist_id) {
      track.artists.push({
        artistId: row.artist_id,
        name: row.artist_name,
        nameKo: row.artist_name_ko ?? null,
        sortName: row.artist_sort_name ?? null,
        position: row.credit_position,
        role: row.credit_role,
      });
    }
  }
  return tracks;
}

// 곡 + 앨범 + 모든 크레딧. limit 는 곡 수이고, 크레딧 조인 앞에서 자른다.
export async function listPreviewTargets({ mode = 'unchecked', limit = null } = {}) {
  const where = MODE_SQL[mode];
  if (!where) throw new Error('미리듣기 조회 모드가 올바르지 않습니다');
  const limited = Number.isInteger(limit) && limit > 0;
  const sql = `
    SELECT t.track_id, t.title, t.title_ko, t.track_no, t.duration_ms,
           t.release_date AS track_release_date,
           t.preview_url, t.preview_source, t.itunes_track_id, t.itunes_track_url,
           a.album_id, a.title AS album_title, a.title_ko AS album_title_ko,
           a.release_date AS album_release_date, a.cover_url AS album_cover_url,
           ar.artist_id, ar.name AS artist_name, ar.name_ko AS artist_name_ko,
           ar.sort_name AS artist_sort_name,
           ta.position AS credit_position, ta.role AS credit_role
      FROM (
        SELECT track_id
          FROM tracks
         WHERE ${where}
         ORDER BY track_id
         ${limited ? 'LIMIT ?' : ''}
      ) picked
      JOIN tracks t ON t.track_id = picked.track_id
      LEFT JOIN albums a ON a.album_id = t.album_id
      LEFT JOIN track_artists ta ON ta.track_id = t.track_id
      LEFT JOIN artists ar ON ar.artist_id = ta.artist_id
     ORDER BY t.track_id, ta.position`;
  const [rows] = await withDbRetry(() => pool.query(sql, limited ? [limit] : []));
  return groupTrackRows(rows);
}

const PREVIEW_COLUMNS = `
  SELECT t.track_id, t.title, t.title_ko, t.track_no, t.duration_ms,
         t.release_date AS track_release_date,
         t.preview_url, t.preview_source, t.itunes_track_id, t.itunes_track_url,
         a.album_id, a.title AS album_title, a.title_ko AS album_title_ko,
         a.release_date AS album_release_date, a.cover_url AS album_cover_url,
         ar.artist_id, ar.name AS artist_name, ar.name_ko AS artist_name_ko,
         ar.sort_name AS artist_sort_name,
         ta.position AS credit_position, ta.role AS credit_role`;

// 드라이런·검증용. 주 크레딧이 이 아티스트인 곡과 그 곡의 모든 크레딧을 읽기만 한다.
export async function listPreviewTracksByMainArtist(artistId) {
  const id = Number(artistId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('아티스트 id가 올바르지 않습니다');
  const [rows] = await withDbRetry(() => pool.query(
    `${PREVIEW_COLUMNS}
       FROM tracks t
       JOIN track_artists main
         ON main.track_id = t.track_id AND main.artist_id = ? AND main.role = 'main'
       LEFT JOIN albums a ON a.album_id = t.album_id
       LEFT JOIN track_artists ta ON ta.track_id = t.track_id
       LEFT JOIN artists ar ON ar.artist_id = ta.artist_id
      ORDER BY t.track_id, ta.position`,
    [id],
  ));
  return groupTrackRows(rows);
}

// 이번 배치에 없는 곡이 이미 차지한 iTunes 곡. 유일 길이 판정이 그 곡을 다시 후보로 세지 않게 한다.
export async function listReservedItunesTrackIds(artistId, exceptTrackIds = []) {
  const id = Number(artistId);
  if (!Number.isInteger(id) || id <= 0) return [];
  const except = new Set((exceptTrackIds ?? []).map(Number));
  const [rows] = await withDbRetry(() => pool.query(
    `SELECT t.track_id, t.itunes_track_id
       FROM track_artists ta
       JOIN tracks t ON t.track_id = ta.track_id
      WHERE ta.artist_id = ? AND ta.role = 'main' AND t.itunes_track_id IS NOT NULL`,
    [id],
  ));
  const ids = [];
  for (const row of rows) {
    if (except.has(Number(row.track_id))) continue;
    const itunesId = Number(row.itunes_track_id);
    if (itunesId > 0) ids.push(itunesId);
  }
  return ids;
}

export async function countArtistMainTracks(artistId) {
  const [rows] = await withDbRetry(() => pool.query(
    `SELECT COUNT(*) AS n FROM track_artists WHERE artist_id = ? AND role = 'main'`,
    [artistId],
  ));
  return Number(rows[0]?.n ?? 0);
}

export async function countUncheckedPreviews() {
  const [rows] = await withDbRetry(() => pool.query(
    'SELECT COUNT(*) AS n FROM tracks WHERE preview_checked_at IS NULL',
  ));
  return Number(rows[0]?.n ?? 0);
}

// 동명이인 확인용. 주 크레딧으로 실린 앨범 제목.
export async function listArtistAlbumTitles(artistId) {
  const [rows] = await withDbRetry(() => pool.query(
    `SELECT DISTINCT a.album_id, a.title, a.title_ko, a.release_date
       FROM track_artists ta
       JOIN tracks t ON t.track_id = ta.track_id
       JOIN albums a ON a.album_id = t.album_id
      WHERE ta.artist_id = ? AND ta.role = 'main'`,
    [artistId],
  ));
  return rows;
}

export async function listArtistTrackTitles(artistId) {
  const [rows] = await withDbRetry(() => pool.query(
    `SELECT t.title, t.title_ko
       FROM track_artists ta
       JOIN tracks t ON t.track_id = ta.track_id
      WHERE ta.artist_id = ? AND ta.role = 'main'
      ORDER BY t.track_id
      LIMIT 120`,
    [artistId],
  ));
  return rows;
}

// URL 과 출처를 한 트랜잭션에서 갱신하고 조회 시각을 남긴다. 같으면 unchanged.
export async function updateTrackPreview(trackId, fields) {
  const previewUrl = httpsOrNull(fields.previewUrl);
  const previewSource = previewUrl ? (fields.previewSource === 'itunes' ? 'itunes' : null) : null;
  if (previewUrl && !previewSource) throw new Error('미리듣기 URL과 출처는 함께 저장해야 합니다');
  const itunesTrackUrl = httpsOrNull(fields.itunesTrackUrl);
  const itunesTrackId = asItunesId(fields.itunesTrackId);

  return withDbRetry(async () => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT preview_url, preview_source, itunes_track_id, itunes_track_url
           FROM tracks WHERE track_id = ? FOR UPDATE`,
        [trackId],
      );
      if (!rows[0]) {
        await conn.rollback();
        return null;
      }
      const before = rows[0];
      await conn.query(
        `UPDATE tracks
            SET preview_url = ?, preview_source = ?, itunes_track_id = ?, itunes_track_url = ?,
                preview_checked_at = NOW()
          WHERE track_id = ?`,
        [previewUrl, previewSource, itunesTrackId, itunesTrackUrl, trackId],
      );
      await conn.commit();
      const hadUrl = before.preview_url != null && before.preview_url !== '';
      let action = 'unchanged';
      if ((before.preview_url ?? null) !== previewUrl || (before.itunes_track_url ?? null) !== itunesTrackUrl) {
        action = hadUrl ? 'updated' : (previewUrl ? 'inserted' : 'updated');
      }
      return { action, before };
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  });
}

// 못 찾은 곡도 조회 시각을 남겨 다음 실행이 같은 곡에서 다시 시작하지 않게 한다.
export async function markTrackPreviewChecked(trackId) {
  await withDbRetry(() => pool.query(
    'UPDATE tracks SET preview_checked_at = NOW() WHERE track_id = ?',
    [trackId],
  ));
}
