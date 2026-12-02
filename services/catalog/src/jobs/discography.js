import { pool, withDbRetry } from '../db/pool.js';
import {
  findAlbumByMbid, findArtistByMbid, findArtistsByMbids, findCreditsByTrackIds, findTracksByMbids,
  isrcAvailable, linkTrackArtist, linkTrackGenre, upsertAlbumRelease, upsertArtist, upsertTrack,
} from '../db/catalog.js';
import { fieldDiff, insertChanges } from '../db/changes.js';
import { browseReleasesByArtist, lookupRelease } from '../clients/musicbrainz.js';
import { resolveCover } from './importer.js';
import { cleanMbid, hasHangul, keepReleaseGroup, pickRepresentativeRelease, releaseGroupType } from './select.js';

const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ARTIST_TYPES = new Set(['person', 'group', 'orchestra', 'choir', 'character', 'other']);
const ALBUM_TYPES = new Set(['album', 'single', 'ep']);
const ARTIST_FIELDS = ['name', 'name_ko', 'sort_name', 'artist_type', 'country'];
const ALBUM_FIELDS = ['title', 'title_ko', 'album_type', 'release_date', 'release_mbid', 'primary_artist_id'];
const TRACK_FIELDS = ['title', 'title_ko', 'isrc', 'album_id', 'track_no', 'duration_ms', 'release_date'];
const PAGE = 10;
const MAX_RELEASES = 1500;
const TYPE_ORDER = { album: 0, ep: 1, single: 2 };

const clip = (value, max = 255) => {
  if (value == null) return null;
  const text = String(value);
  return text.length <= max ? text : text.slice(0, max);
};
const fullDate = (value) => (value && FULL_DATE.test(value) ? value : null);
const positiveInt = (value) => (Number.isInteger(value) && value > 0 ? value : null);

function koreanAlias(detail) {
  if (hasHangul(detail?.name)) return detail.name;
  const korean = (detail?.aliases ?? []).filter((alias) => alias.locale === 'ko' || hasHangul(alias.name));
  const picked = korean.find((alias) => alias.primary && alias.locale === 'ko')
    ?? korean.find((alias) => alias.locale === 'ko')
    ?? korean[0];
  return picked?.name ?? null;
}

export function hasKoreanName(detail) {
  return Boolean(koreanAlias(detail));
}

// upsertArtist 의 COALESCE 와 같은 결과. 이 값과 DB 행이 같을 때만 변경 행을 생략한다.
function projectArtist(existing, stub) {
  return {
    name: stub.name,
    name_ko: stub.nameKo ?? existing?.name_ko ?? null,
    sort_name: stub.sortName ?? existing?.sort_name ?? null,
    artist_type: stub.type ?? existing?.artist_type ?? null,
    country: stub.country ?? existing?.country ?? null,
  };
}

function projectAlbum(existing, incoming) {
  const coverUrl = existing?.cover_url ?? incoming.coverUrl ?? null;
  return {
    title: incoming.title,
    title_ko: incoming.titleKo ?? existing?.title_ko ?? null,
    album_type: incoming.type ?? existing?.album_type ?? null,
    release_date: incoming.releaseDate ?? existing?.release_date ?? null,
    release_mbid: incoming.releaseMbid ?? existing?.release_mbid ?? null,
    primary_artist_id: existing?.primary_artist_id ?? incoming.primaryArtistId ?? null,
    cover_url: coverUrl,
    cover_source: existing?.cover_url ? existing.cover_source : (coverUrl ? incoming.coverSource ?? null : null),
  };
}

function projectTrack(existing, incoming) {
  return {
    title: incoming.title,
    title_ko: incoming.titleKo ?? existing?.title_ko ?? null,
    isrc: existing?.isrc ?? incoming.isrc ?? null,
    album_id: existing?.album_id ?? incoming.albumId ?? null,
    // 같은 녹음이 앨범·싱글에 다른 번호로 실리면 처리 순서마다 번호가 바뀐다. 앨범처럼 처음 값을 유지한다.
    track_no: existing?.track_no ?? incoming.trackNo ?? null,
    duration_ms: incoming.durationMs ?? existing?.duration_ms ?? null,
    release_date: existing?.release_date ?? incoming.releaseDate ?? null,
  };
}

export function artistStubFromDetail(detail, mbid) {
  const type = detail?.type?.toLowerCase();
  const country = detail?.country ?? '';
  return {
    mbid,
    name: clip(detail?.name) || mbid,
    nameKo: clip(koreanAlias(detail)),
    sortName: clip(detail?.['sort-name'] ?? null),
    type: ARTIST_TYPES.has(type) ? type : null,
    country: /^[A-Z]{2}$/.test(country) ? country : null,
  };
}

function creditStub(credit) {
  const mbid = cleanMbid(credit?.artist?.id);
  if (!mbid) return null;
  const name = credit.artist?.name || credit.name;
  return {
    mbid,
    name: clip(name) || mbid,
    nameKo: hasHangul(name) ? clip(name) : null,
    sortName: clip(credit.artist?.['sort-name'] ?? null),
    type: null,
    country: null,
  };
}

function extractRecordings(release) {
  const recordings = [];
  const seen = new Set();
  let number = 0;
  for (const medium of release?.media ?? []) {
    for (const track of medium.tracks ?? []) {
      const recording = track.recording;
      const mbid = cleanMbid(recording?.id);
      if (!mbid || recording.video || seen.has(mbid)) continue;
      const title = clip(recording.title || track.title);
      if (!title) continue;
      seen.add(mbid);
      number += 1;
      recordings.push({
        mbid,
        title,
        titleKo: hasHangul(recording.title || track.title) ? title : null,
        length: positiveInt(recording.length) ?? positiveInt(track.length),
        isrcs: recording.isrcs ?? [],
        credits: recording['artist-credit'] ?? track['artist-credit'] ?? [],
        trackNo: number,
        firstRelease: recording['first-release-date'] ?? null,
      });
    }
  }
  return recordings;
}

function creditPlan(credits, idByMbid, fallbackArtistId) {
  const plan = [];
  const seen = new Set();
  let featured = false;
  for (const credit of credits) {
    const artistId = idByMbid.get(cleanMbid(credit?.artist?.id));
    const join = credit?.joinphrase ?? '';
    if (!artistId || seen.has(artistId)) {
      if (/feat|with|prod/i.test(join)) featured = true;
      continue;
    }
    seen.add(artistId);
    plan.push({ artist_id: Number(artistId), position: plan.length + 1, role: featured ? 'featured' : 'main' });
    if (/feat|with|prod/i.test(join)) featured = true;
  }
  if (plan.length === 0 && fallbackArtistId) {
    plan.push({ artist_id: Number(fallbackArtistId), position: 1, role: 'main' });
  }
  return plan;
}

function creditSig(list) {
  return [...list]
    .map((credit) => ({ ...credit, artist_id: Number(credit.artist_id), position: Number(credit.position) }))
    .sort((a, b) => a.position - b.position || a.artist_id - b.artist_id)
    .map((credit) => `${credit.position}:${credit.role}:${credit.artist_id}`)
    .join('|');
}

function ownedByArtist(release, artistMbid) {
  return (release?.['release-group']?.['artist-credit'] ?? []).some((credit) => credit.artist?.id === artistMbid);
}

// 발매를 페이지로 모아 릴리스 그룹별로 묶는다. 그룹 크레딧에 이 아티스트가 있는 것만 자신의 앨범으로 본다.
async function loadDiscography(artistMbid) {
  const byGroup = new Map();
  let offset = 0;
  let total = Infinity;
  while (offset < total && offset < MAX_RELEASES) {
    const page = await browseReleasesByArtist(artistMbid, offset, PAGE);
    if (page.missing) throw new Error('발매 목록을 찾지 못했습니다');
    total = page.count;
    if (page.releases.length === 0) break;
    for (const release of page.releases) {
      const group = release['release-group'];
      if (!group?.id || !ownedByArtist(release, artistMbid)) continue;
      const list = byGroup.get(group.id) ?? [];
      list.push(release);
      byGroup.set(group.id, list);
    }
    offset += page.releases.length;
    if (page.releases.length < PAGE) break;
  }
  const chosen = [];
  for (const releases of byGroup.values()) {
    const group = releases[0]['release-group'];
    if (!keepReleaseGroup(group)) continue;
    const release = pickRepresentativeRelease(releases);
    if (!release) continue;
    chosen.push({ release, group, date: release.date || '9999' });
  }
  chosen.sort((a, b) => {
    const typeDelta = (TYPE_ORDER[releaseGroupType(a.group)] ?? 9) - (TYPE_ORDER[releaseGroupType(b.group)] ?? 9);
    if (typeDelta) return typeDelta;
    return String(a.date).localeCompare(String(b.date));
  });
  return { chosen, seen: byGroup.size, truncated: offset < total, total };
}

async function withTransaction(work) {
  return withDbRetry(async () => {
    const conn = await pool.getConnection();
    let committed = false;
    try {
      await conn.beginTransaction();
      const result = await work(conn);
      await conn.commit();
      committed = true;
      return result;
    } catch (err) {
      if (!committed) await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  });
}

// 확정된 아티스트 상세를 한 트랜잭션으로 반영하고, 값이 바뀔 때만 이력을 남긴다.
export async function saveResolvedArtist(detail, mbid, jobId) {
  const existing = await findArtistByMbid(pool, mbid);
  const stub = artistStubFromDetail(detail, mbid);
  return withTransaction(async (conn) => {
    const artistId = await upsertArtist(conn, stub);
    const projected = projectArtist(existing, stub);
    if (!existing) {
      await insertChanges(conn, [{
        syncJobId: jobId, entityType: 'artist', entityId: artistId, action: 'inserted',
        message: `${stub.name} (${mbid})`,
      }]);
    } else {
      const diff = fieldDiff(existing, projected, ARTIST_FIELDS);
      if (diff) {
        await insertChanges(conn, [{
          syncJobId: jobId, entityType: 'artist', entityId: artistId, action: 'updated', changedFields: diff,
          message: stub.name,
        }]);
      }
    }
    return artistId;
  });
}

function blankEffects() {
  return {
    artistInserted: 0, albumInserted: 0, albumUpdated: 0, albumUnchanged: 0,
    trackInserted: 0, trackUpdated: 0, trackUnchanged: 0, coverInserted: 0,
  };
}

function addEffects(stats, effects) {
  for (const [key, value] of Object.entries(effects)) {
    const base = Number.isFinite(stats[key]) ? stats[key] : 0;
    const add = Number.isFinite(value) ? value : 0;
    stats[key] = base + add;
  }
}

async function importRelease(release, opts) {
  const group = release['release-group'];
  const groupMbid = cleanMbid(group?.id);
  const primary = releaseGroupType(group);
  if (!groupMbid || !ALBUM_TYPES.has(primary) || (group['secondary-types'] ?? []).length > 0) return;
  const recordings = extractRecordings(release);
  if (recordings.length === 0) return;

  const stubs = [];
  const seenStub = new Set();
  for (const recording of recordings) {
    for (const credit of recording.credits) {
      const stub = creditStub(credit);
      if (!stub || seenStub.has(stub.mbid)) continue;
      seenStub.add(stub.mbid);
      stubs.push(stub);
    }
  }
  const artistMap = await withDbRetry(() => findArtistsByMbids(pool, stubs.map((stub) => stub.mbid)));
  const existingAlbum = await withDbRetry(() => findAlbumByMbid(pool, groupMbid));
  const trackMap = await withDbRetry(() => findTracksByMbids(pool, recordings.map((recording) => recording.mbid)));
  const creditMap = await withDbRetry(() => findCreditsByTrackIds(pool, [...trackMap.values()].map((track) => track.track_id)));

  const title = clip(group.title || release.title) || groupMbid;
  let cover = { coverUrl: null, coverSource: null };
  if (!existingAlbum?.cover_url) {
    const itunes = opts.itunesAlbums && primary === 'album';
    cover = await resolveCover(groupMbid, opts.artistName, title, { itunes });
  }
  const releaseDate = fullDate(release.date);
  const incomingAlbum = {
    mbid: groupMbid,
    releaseMbid: cleanMbid(release.id),
    title,
    titleKo: hasHangul(title) ? title : null,
    type: primary,
    releaseDate,
    coverUrl: cover.coverUrl,
    coverSource: cover.coverSource,
  };

  const effects = await withTransaction(async (conn) => {
    const effects = blankEffects();
    const idByMbid = new Map();
    const changes = [];
    for (const stub of stubs) {
      const existing = artistMap.get(stub.mbid) ?? null;
      const artistId = await upsertArtist(conn, stub);
      idByMbid.set(stub.mbid, artistId);
      if (!existing) {
        changes.push({
          syncJobId: opts.jobId, entityType: 'artist', entityId: artistId, action: 'inserted', message: stub.name,
        });
        effects.artistInserted += 1;
      } else {
        const diff = fieldDiff(existing, projectArtist(existing, stub), ARTIST_FIELDS);
        if (diff) {
          changes.push({
            syncJobId: opts.jobId, entityType: 'artist', entityId: artistId, action: 'updated',
            changedFields: diff, message: stub.name,
          });
        }
      }
    }

    const primaryArtistId = idByMbid.get(cleanMbid(recordings[0]?.credits?.[0]?.artist?.id)) ?? opts.artistId;
    const albumProjected = projectAlbum(existingAlbum, { ...incomingAlbum, primaryArtistId });
    const albumId = await upsertAlbumRelease(conn, { ...incomingAlbum, primaryArtistId });
    if (!existingAlbum) {
      changes.push({
        syncJobId: opts.jobId, entityType: 'album', entityId: albumId, action: 'inserted', message: title,
      });
      effects.albumInserted += 1;
    } else {
      const diff = fieldDiff(existingAlbum, albumProjected, ALBUM_FIELDS);
      if (diff) {
        changes.push({
          syncJobId: opts.jobId, entityType: 'album', entityId: albumId, action: 'updated',
          changedFields: diff, message: title,
        });
        effects.albumUpdated += 1;
      } else effects.albumUnchanged += 1;
    }
    if (!existingAlbum?.cover_url && cover.coverUrl) {
      changes.push({
        syncJobId: opts.jobId, entityType: 'cover', entityId: albumId, action: 'inserted',
        changedFields: { cover_url: { from: null, to: cover.coverUrl }, cover_source: { from: null, to: cover.coverSource } },
        message: title,
      });
      effects.coverInserted += 1;
    }

    for (const recording of recordings) {
      const existing = trackMap.get(recording.mbid) ?? null;
      const rawIsrc = (recording.isrcs ?? []).map((code) => String(code).toUpperCase()).find((code) => ISRC.test(code)) ?? null;
      const isrc = rawIsrc && await isrcAvailable(conn, rawIsrc, recording.mbid) ? rawIsrc : null;
      const incoming = {
        mbid: recording.mbid,
        isrc,
        title: recording.title,
        titleKo: recording.titleKo,
        albumId,
        trackNo: recording.trackNo,
        durationMs: recording.length,
        releaseDate: fullDate(recording.firstRelease) ?? releaseDate,
      };
      const trackId = await upsertTrack(conn, incoming);
      const plan = creditPlan(recording.credits, idByMbid, opts.artistId);
      const projected = projectTrack(existing, incoming);
      let creditDiff = null;
      if (!existing) {
        for (const credit of plan) {
          await linkTrackArtist(conn, trackId, credit.artist_id, credit.position, credit.role);
        }
        changes.push({
          syncJobId: opts.jobId, entityType: 'track', entityId: trackId, action: 'inserted', message: recording.title,
        });
        effects.trackInserted += 1;
      } else {
        const previous = creditMap.get(existing.track_id) ?? [];
        if (creditSig(previous) !== creditSig(plan)) {
          creditDiff = { from: creditSig(previous), to: creditSig(plan) };
          const keep = plan.map((credit) => credit.artist_id);
          if (keep.length === 0) {
            await conn.query('DELETE FROM track_artists WHERE track_id = ?', [trackId]);
          } else {
            await conn.query(
              `DELETE FROM track_artists WHERE track_id = ? AND artist_id NOT IN (${keep.map(() => '?').join(', ')})`,
              [trackId, ...keep],
            );
          }
          for (const credit of plan) {
            await linkTrackArtist(conn, trackId, credit.artist_id, credit.position, credit.role);
          }
        }
        const diff = fieldDiff(existing, projected, TRACK_FIELDS) ?? (creditDiff ? {} : null);
        if (diff && creditDiff) diff.credits = creditDiff;
        if (diff) {
          changes.push({
            syncJobId: opts.jobId, entityType: 'track', entityId: trackId, action: 'updated',
            changedFields: diff, message: recording.title,
          });
          effects.trackUpdated += 1;
        } else effects.trackUnchanged += 1;
      }
      if (opts.genreSlug) await linkTrackGenre(conn, trackId, opts.genreSlug);
    }
    if (changes.length) await insertChanges(conn, changes);
    return effects;
  });
  addEffects(opts.stats, effects);
}

/**
 * 아티스트의 공식 Album/Single/EP 를 적재한다.
 * 발매 browse 응답에 수록곡이 있으면 그대로 쓰고, 없으면 그 릴리스만 다시 조회한다.
 */
export async function importArtistDiscography(artistMbid, opts) {
  const loaded = await loadDiscography(artistMbid);
  const { chosen } = loaded;
  opts.stats.groupsSeen += loaded.seen;
  opts.stats.groupsKept += chosen.length;
  for (let i = 0; i < chosen.length; i += 1) {
    const item = chosen[i];
    try {
      let release = item.release;
      if (extractRecordings(release).length === 0) {
        release = await lookupRelease(release.id);
        if (!release?.id) throw new Error('릴리스 응답 없음');
      }
      await importRelease(release, opts);
    } catch (err) {
      opts.stats.releaseFailed += 1;
      await insertChanges(pool, [{
        syncJobId: opts.jobId,
        entityType: 'album',
        entityId: null,
        action: 'failed',
        message: `${item.group?.title ?? item.release?.id}: ${err.message}`,
      }]);
    }
    if ((i + 1) % 10 === 0 || i + 1 === chosen.length) {
      console.log(`[sync] ${opts.label} 릴리스 ${i + 1}/${chosen.length}`);
    }
  }
  return { seen: loaded.seen, kept: chosen.length, truncated: loaded.truncated, total: loaded.total };
}
