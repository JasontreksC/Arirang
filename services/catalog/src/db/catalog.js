import { pool } from './pool.js';

// 카탈로그 적재. mbid UNIQUE 를 기준으로 UPSERT 해서 재수집해도 중복이 생기지 않는다(RFP 6장).
// `id = LAST_INSERT_ID(id)` 는 기존 행을 갱신한 경우에도 insertId 로 그 행의 PK를 돌려받기 위한 관용구다.

export async function findArtistByMbid(conn, mbid) {
  const [rows] = await conn.query(
    'SELECT artist_id, mbid, name, name_ko, sort_name, artist_type, country FROM artists WHERE mbid = ?',
    [mbid],
  );
  return rows[0] ?? null;
}

export async function upsertArtist(conn, a) {
  const [r] = await conn.query(
    `INSERT INTO artists (mbid, name, name_ko, sort_name, artist_type, country)
     VALUES (?, ?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE
       artist_id   = LAST_INSERT_ID(artists.artist_id),
       name        = new.name,
       name_ko     = COALESCE(new.name_ko, artists.name_ko),
       sort_name   = COALESCE(new.sort_name, artists.sort_name),
       artist_type = COALESCE(new.artist_type, artists.artist_type),
       country     = COALESCE(new.country, artists.country)`,
    [a.mbid, a.name, a.nameKo, a.sortName, a.type, a.country],
  );
  return r.insertId;
}

export async function findAlbumByMbid(conn, mbid) {
  const [rows] = await conn.query(
    `SELECT album_id, mbid, release_mbid, title, title_ko, album_type, release_date,
            primary_artist_id, cover_url, cover_source
       FROM albums WHERE mbid = ?`,
    [mbid],
  );
  return rows[0] ?? null;
}

// 디스크 전체 적재용. 대표 릴리스의 날짜·MBID 를 새 값이 있을 때 반영한다(시드 단건 적재의 upsertAlbum 은 기존 값을 유지).
export async function upsertAlbumRelease(conn, al) {
  const [r] = await conn.query(
    `INSERT INTO albums (mbid, release_mbid, title, title_ko, album_type, release_date, primary_artist_id, cover_url, cover_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE
       album_id          = LAST_INSERT_ID(albums.album_id),
       release_mbid      = COALESCE(new.release_mbid, albums.release_mbid),
       title             = new.title,
       title_ko          = COALESCE(new.title_ko, albums.title_ko),
       album_type        = COALESCE(new.album_type, albums.album_type),
       release_date      = COALESCE(new.release_date, albums.release_date),
       primary_artist_id = COALESCE(albums.primary_artist_id, new.primary_artist_id),
       cover_source      = IF(albums.cover_url IS NULL, new.cover_source, albums.cover_source),
       cover_url         = COALESCE(albums.cover_url, new.cover_url)`,
    [al.mbid, al.releaseMbid, al.title, al.titleKo, al.type, al.releaseDate, al.primaryArtistId, al.coverUrl, al.coverSource],
  );
  return r.insertId;
}

export async function upsertAlbum(conn, al) {
  const [r] = await conn.query(
    `INSERT INTO albums (mbid, release_mbid, title, title_ko, album_type, release_date, primary_artist_id, cover_url, cover_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE
       album_id          = LAST_INSERT_ID(albums.album_id),
       release_mbid      = COALESCE(albums.release_mbid, new.release_mbid),
       title             = new.title,
       title_ko          = COALESCE(new.title_ko, albums.title_ko),
       album_type        = COALESCE(new.album_type, albums.album_type),
       release_date      = COALESCE(albums.release_date, new.release_date),
       primary_artist_id = COALESCE(albums.primary_artist_id, new.primary_artist_id),
       -- 주의: SET 은 왼쪽부터 평가되므로 cover_source 를 cover_url 보다 먼저 둬서 '갱신 전' cover_url 을 보게 한다
       cover_source      = IF(albums.cover_url IS NULL, new.cover_source, albums.cover_source),
       cover_url         = COALESCE(albums.cover_url, new.cover_url)`,
    [al.mbid, al.releaseMbid, al.title, al.titleKo, al.type, al.releaseDate, al.primaryArtistId, al.coverUrl, al.coverSource],
  );
  return r.insertId;
}

// ISRC 는 UNIQUE 라, 이미 다른 곡이 가진 값이면 넣지 않는다(ODKU 가 엉뚱한 행을 갱신하지 않도록)
export async function isrcAvailable(conn, isrc, mbid) {
  const [rows] = await conn.query('SELECT mbid FROM tracks WHERE isrc = ?', [isrc]);
  return rows.length === 0 || rows[0].mbid === mbid;
}

export async function upsertTrack(conn, t) {
  const [r] = await conn.query(
    `INSERT INTO tracks (mbid, isrc, title, title_ko, album_id, track_no, duration_ms, release_date, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'musicbrainz') AS new
     ON DUPLICATE KEY UPDATE
       track_id     = LAST_INSERT_ID(tracks.track_id),
       isrc         = COALESCE(tracks.isrc, new.isrc),
       title        = new.title,
       title_ko     = COALESCE(new.title_ko, tracks.title_ko),
       album_id     = COALESCE(tracks.album_id, new.album_id),
       -- 번호는 처음 넣은 값을 유지한다. 새 번호를 우선하면 앨범/싱글 순서마다 갱신 이력이 생긴다
       track_no     = COALESCE(tracks.track_no, new.track_no),
       duration_ms  = COALESCE(new.duration_ms, tracks.duration_ms),
       release_date = COALESCE(tracks.release_date, new.release_date)`,
    [t.mbid, t.isrc, t.title, t.titleKo, t.albumId, t.trackNo ?? null, t.durationMs, t.releaseDate],
  );
  return r.insertId;
}

function inList(ids) {
  return ids.map(() => '?').join(', ');
}

export async function findArtistsByMbids(conn, mbids) {
  if (mbids.length === 0) return new Map();
  const [rows] = await conn.query(
    `SELECT artist_id, mbid, name, name_ko, sort_name, artist_type, country
       FROM artists WHERE mbid IN (${inList(mbids)})`,
    mbids,
  );
  return new Map(rows.map((row) => [row.mbid, row]));
}

export async function findTracksByMbids(conn, mbids) {
  if (mbids.length === 0) return new Map();
  const [rows] = await conn.query(
    `SELECT track_id, mbid, isrc, title, title_ko, album_id, track_no, duration_ms, release_date
       FROM tracks WHERE mbid IN (${inList(mbids)})`,
    mbids,
  );
  return new Map(rows.map((row) => [row.mbid, row]));
}

export async function findCreditsByTrackIds(conn, trackIds) {
  const grouped = new Map();
  if (trackIds.length === 0) return grouped;
  const [rows] = await conn.query(
    `SELECT track_id, artist_id, position, role
       FROM track_artists WHERE track_id IN (${inList(trackIds)})`,
    trackIds,
  );
  for (const row of rows) {
    const list = grouped.get(row.track_id) ?? [];
    list.push(row);
    grouped.set(row.track_id, list);
  }
  return grouped;
}

export async function linkTrackArtist(conn, trackId, artistId, position, role) {
  await conn.query(
    `INSERT INTO track_artists (track_id, artist_id, position, role) VALUES (?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE position = new.position, role = new.role`,
    [trackId, artistId, position, role],
  );
}

export async function linkTrackGenre(conn, trackId, genreSlug) {
  const [rows] = await conn.query('SELECT genre_id FROM genres WHERE slug = ?', [genreSlug]);
  if (!rows[0]) return false;
  await conn.query(
    'INSERT INTO track_genres (track_id, genre_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE genre_id = genre_id',
    [trackId, rows[0].genre_id],
  );
  return true;
}

export async function findTrackByMbid(mbid) {
  const [rows] = await pool.query('SELECT track_id FROM tracks WHERE mbid = ?', [mbid]);
  return rows[0]?.track_id ?? null;
}
