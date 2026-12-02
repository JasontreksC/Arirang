import { pool, withDbRetry } from './pool.js';

const COVER_SOURCES = new Set(['caa', 'itunes', 'manual']);

function asId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function mapAlbum(row) {
  return {
    albumId: Number(row.album_id),
    title: row.title,
    titleKo: row.title_ko ?? null,
    albumType: row.album_type ?? null,
    releaseDate: row.release_date ?? null,
    artistId: asId(row.artist_id),
    artistName: row.artist_name ?? null,
    artistNameKo: row.artist_name_ko ?? null,
    artistSortName: row.artist_sort_name ?? null,
    itunesTrackId: asId(row.itunes_track_id),
    sampleTitle: row.sample_title ?? null,
    sampleTitleKo: row.sample_title_ko ?? null,
  };
}

// 커버가 비어 있는 앨범. 주 아티스트가 없으면 수록곡의 첫 크레딧으로 보완한다.
export async function listMissingCoverAlbums() {
  const [rows] = await withDbRetry(() => pool.query(
    `SELECT a.album_id, a.title, a.title_ko, a.album_type, a.release_date,
            ar.artist_id, ar.name AS artist_name, ar.name_ko AS artist_name_ko,
            ar.sort_name AS artist_sort_name,
            rep.itunes_track_id, rep.title AS sample_title, rep.title_ko AS sample_title_ko
       FROM albums a
       LEFT JOIN LATERAL (
         SELECT ta.artist_id
           FROM tracks t
           JOIN track_artists ta ON ta.track_id = t.track_id
          WHERE t.album_id = a.album_id
          ORDER BY ta.role = 'featured', ta.position, ta.artist_id
          LIMIT 1
       ) credit ON a.primary_artist_id IS NULL
       LEFT JOIN artists ar ON ar.artist_id = COALESCE(a.primary_artist_id, credit.artist_id)
       LEFT JOIN LATERAL (
         SELECT t.itunes_track_id, t.title, t.title_ko
           FROM tracks t
          WHERE t.album_id = a.album_id
          ORDER BY t.itunes_track_id IS NULL, t.track_no IS NULL, t.track_no, t.track_id
          LIMIT 1
       ) rep ON TRUE
      WHERE a.cover_url IS NULL
      ORDER BY a.album_id`,
  ));
  return rows.map(mapAlbum);
}

// 이미 커버가 있으면 덮어쓰지 않는다. ck_albums_cover 를 지키려고 URL 과 출처를 함께 넣는다.
export async function fillAlbumCoverIfMissing(albumId, coverUrl, coverSource = 'itunes') {
  const id = asId(albumId);
  if (!id) return false;
  if (typeof coverUrl !== 'string' || !coverUrl.startsWith('https://') || coverUrl.length > 500) return false;
  if (!COVER_SOURCES.has(coverSource)) return false;
  const [result] = await withDbRetry(() => pool.query(
    `UPDATE albums
        SET cover_url = ?, cover_source = ?
      WHERE album_id = ? AND cover_url IS NULL`,
    [coverUrl, coverSource, id],
  ));
  return result.affectedRows > 0;
}
