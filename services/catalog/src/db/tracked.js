import { pool } from './pool.js';

// 시드 CSV 한 줄을 추적 목록에 넣는다. 이미 확정된 MBID 는 비우지 않는다.
export async function upsertSeedArtist({ name, mbid, genreSlug }) {
  await pool.query(
    `INSERT INTO tracked_artists (name, mbid, genre_slug, enabled, resolve_status)
     VALUES (?, ?, ?, 1, 'pending') AS new
     ON DUPLICATE KEY UPDATE
       genre_slug = new.genre_slug,
       mbid = COALESCE(tracked_artists.mbid, new.mbid)`,
    [name, mbid, genreSlug],
  );
}

// 정기 갱신·초기 적재 대상. ix_tracked_artists_enabled (enabled, tracked_artist_id)
export async function listEnabledArtists() {
  const [rows] = await pool.query(
    `SELECT tracked_artist_id, artist_id, name, mbid, genre_slug, resolve_status, resolve_note, last_synced_at
       FROM tracked_artists
      WHERE enabled = 1
      ORDER BY tracked_artist_id`,
  );
  return rows;
}

export async function findTrackedByMbid(mbid, exceptId) {
  const [rows] = await pool.query(
    `SELECT tracked_artist_id, name
       FROM tracked_artists
      WHERE mbid = ? AND tracked_artist_id <> ?
      LIMIT 1`,
    [mbid, exceptId],
  );
  return rows[0] ?? null;
}

// MBID 를 확정한 직후 상태값은 그대로 두고 연결만 저장한다(재검색 방지).
export async function linkTracked(id, { artistId, mbid, jobId }) {
  await pool.query(
    `UPDATE tracked_artists
        SET artist_id = ?, mbid = ?, last_sync_job_id = ?
      WHERE tracked_artist_id = ?`,
    [artistId, mbid, jobId, id],
  );
}

export async function finishTracked(id, { status, note, enabled, jobId, touch }) {
  await pool.query(
    `UPDATE tracked_artists
        SET resolve_status = ?, resolve_note = ?, enabled = ?, last_sync_job_id = ?,
            last_synced_at = IF(? = 1, NOW(), last_synced_at)
      WHERE tracked_artist_id = ?`,
    [status, note, enabled ? 1 : 0, jobId, touch ? 1 : 0, id],
  );
}

// 커버가 아직 없는 정규 앨범 수. ix_albums_artist_type_cover, ix_tracked_artists_artist
export async function countMissingAlbumCovers() {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS n
       FROM albums a
       JOIN tracked_artists t ON t.artist_id = a.primary_artist_id
      WHERE t.enabled = 1 AND a.album_type = 'album' AND a.cover_url IS NULL`,
  );
  return Number(rows[0]?.n ?? 0);
}
