import { config } from '../config.js';
import { pool, withDbRetry } from '../db/pool.js';
import { insertChanges } from '../db/changes.js';
import { findOpenJob } from '../db/jobs.js';
import {
  countArtistMainTracks,
  listArtistAlbumTitles,
  listArtistTrackTitles,
  listPreviewTargets,
  listReservedItunesTrackIds,
  markTrackPreviewChecked,
  updateTrackPreview,
} from '../db/previews.js';
import {
  lookupItunesArtistAlbums,
  lookupItunesArtistSongs,
  lookupItunesCollectionsSongs,
  searchItunesArtists,
  searchItunesSongs,
  upgradeArtworkUrl,
} from '../clients/itunes.js';
import { fillAlbumCoverIfMissing } from '../db/covers.js';
import { enqueue } from './queue.js';
import {
  albumsMatch,
  artistHasNonLatin,
  artistSearchTerms,
  assessArtistName,
  buildTier2Queries,
  classifyGenre,
  countAlbumDateOverlap,
  countAlbumOverlap,
  countTrackOverlap,
  datesWithin,
  DURATION,
  isNonLatinOnlyArtist,
  isValidPreviewUrl,
  matchTier1,
  pickTier2,
  primaryArtist,
  sameAlbum,
  selectItunesArtist,
  shouldSkipTier2FollowUp,
} from './previewMatcher.js';

// 프로세스 안 중복 실행을 막는다. DB 의 queued/running 과 함께 본다.
let previewGate = false;

function uniqueAlbums(tracks) {
  const map = new Map();
  for (const track of tracks) {
    if (!track.albumTitle && !track.albumTitleKo && !track.albumReleaseDate) continue;
    const key = `${track.albumId ?? ''}|${track.albumTitle ?? ''}|${track.albumTitleKo ?? ''}`;
    if (!map.has(key)) {
      map.set(key, {
        title: track.albumTitle,
        titleKo: track.albumTitleKo,
        releaseDate: track.albumReleaseDate ?? track.releaseDate ?? null,
      });
    }
  }
  return [...map.values()];
}

function groupByArtist(tracks) {
  const groups = new Map();
  for (const track of tracks) {
    const artist = primaryArtist(track);
    const nameKo = artist?.nameKo ?? artist?.name_ko ?? '';
    const key = artist?.artistId ? `id:${artist.artistId}` : `name:${artist?.name ?? ''}|${nameKo}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        artist: artist ? {
          artistId: artist.artistId ?? null,
          name: artist.name ?? '',
          nameKo: nameKo || null,
          sortName: artist.sortName ?? artist.sort_name ?? null,
        } : null,
        tracks: [],
      };
      groups.set(key, group);
    }
    if (group.artist && !group.artist.sortName && (artist?.sortName || artist?.sort_name)) {
      group.artist.sortName = artist.sortName ?? artist.sort_name;
    }
    group.tracks.push(track);
  }
  return [...groups.values()].sort((a, b) => (
    b.tracks.length - a.tracks.length || (a.artist?.artistId ?? 0) - (b.artist?.artistId ?? 0)
  ));
}

function collectionRank(collection, albums) {
  const preferred = (albums ?? []).some((album) => (
    albumsMatch(album.title, album.titleKo ?? album.title_ko, collection.collectionName)
    || datesWithin(album.releaseDate ?? album.release_date, collection.releaseDate, DURATION.albumDateDays)
  ));
  return preferred ? 0 : 1;
}

function trackCovered(track, collections, fetchedIds) {
  const related = (collections ?? []).filter((collection) => sameAlbum(track, {
    collectionName: collection.collectionName,
    releaseDate: collection.releaseDate,
    collectionId: collection.collectionId,
  }));
  if (!related.length) return false;
  return related.every((collection) => fetchedIds.has(collection.collectionId));
}

async function loadCorpus(artist, tracks) {
  if (!artist?.artistId) {
    return { albums: uniqueAlbums(tracks), titles: tracks.map((track) => ({ title: track.title, titleKo: track.titleKo })) };
  }
  const [albums, titles] = await Promise.all([
    listArtistAlbumTitles(artist.artistId),
    listArtistTrackTitles(artist.artistId),
  ]);
  const normalized = albums.map((row) => ({
    title: row.title,
    titleKo: row.title_ko ?? row.titleKo ?? null,
    releaseDate: row.release_date ?? row.releaseDate ?? null,
  }));
  return {
    albums: normalized.length ? normalized : uniqueAlbums(tracks),
    titles: titles.length ? titles : tracks.map((track) => ({ title: track.title, titleKo: track.titleKo })),
  };
}

// 이름이 맞는 후보와, 비라틴 아티스트의 검색 상위 음악 후보를 앨범·발매일·곡 겹침으로 확인한다.
export async function resolveArtist(group) {
  const artist = group.artist;
  if (!artist || (!artist.name && !artist.nameKo)) return null;
  const terms = artistSearchTerms(artist);
  if (!terms.length) return null;
  const nonLatin = artistHasNonLatin(artist);
  const found = new Map();
  const extras = [];
  const seenExtra = new Set();
  for (const term of terms) {
    const rows = await searchItunesArtists(term, 5);
    rows.forEach((row, index) => {
      if (!row.artistId) return;
      const assessed = assessArtistName(artist, row.artistName);
      const genreClass = classifyGenre(row.primaryGenreName);
      if (genreClass === 'rejected') return;
      const base = {
        ...row,
        ...assessed,
        genreClass,
        albumOverlap: 0,
        albumDateOverlap: 0,
        trackOverlap: 0,
        collections: [],
        songs: null,
        nonLatinCandidate: false,
      };
      if (assessed.nameMatch) {
        const extraIndex = extras.findIndex((item) => item.artistId === row.artistId);
        if (extraIndex >= 0) extras.splice(extraIndex, 1);
        if (!found.has(row.artistId)) found.set(row.artistId, base);
        return;
      }
      if (!nonLatin || index >= 2 || genreClass !== 'music') return;
      if (found.has(row.artistId) || seenExtra.has(row.artistId)) return;
      seenExtra.add(row.artistId);
      extras.push({ ...base, nonLatinCandidate: true });
    });
  }
  const named = [...found.values()].sort((a, b) => (
    Number(b.nameExact) - Number(a.nameExact) || Number(a.artistId) - Number(b.artistId)
  ));
  const shortlist = [...named, ...extras].slice(0, 3);
  if (!shortlist.length) return null;

  const corpus = await loadCorpus(artist, group.tracks);
  for (const candidate of shortlist) {
    candidate.collections = await lookupItunesArtistAlbums(candidate.artistId);
    candidate.albumOverlap = countAlbumOverlap(corpus.albums, candidate.collections);
    candidate.albumDateOverlap = countAlbumDateOverlap(corpus.albums, candidate.collections);
  }
  let chosen = selectItunesArtist(shortlist);
  if (!chosen) {
    for (const probe of shortlist) {
      if (probe.songs) continue;
      probe.songs = await lookupItunesArtistSongs(probe.artistId);
      probe.trackOverlap = countTrackOverlap(corpus.titles, probe.songs);
      chosen = selectItunesArtist(shortlist);
      if (chosen) break;
    }
  }
  if (!chosen) return null;
  // select 는 복사본을 돌려준다. 조회해 둔 앨범·곡은 원본에 있으므로 다시 붙인다.
  const source = shortlist.find((candidate) => candidate.artistId === chosen.artistId) ?? chosen;
  source.corpusAlbums = corpus.albums;
  source.albumOverlap = chosen.albumOverlap;
  source.albumDateOverlap = chosen.albumDateOverlap;
  source.trackOverlap = chosen.trackOverlap;
  source.score = chosen.score;
  return source;
}

// 배치에 두 곡만 있어도 DB 전체 곡이 많은 아티스트는 Tier 1 을 유지한다.
// 소규모(전체 2곡 이하)만 곡별 검색으로 넘겨 불필요한 앨범 조회를 줄인다.
async function discographySize(group) {
  const inBatch = group.tracks?.length ?? 0;
  if (!group.artist?.artistId) return inBatch;
  const total = await countArtistMainTracks(group.artist.artistId);
  return Math.max(inBatch, total);
}

export async function matchGroupTier1(group) {
  const size = await discographySize(group);
  if (size <= 2) return { matches: new Map(), alias: null, chosen: null, skipped: true, collectionCount: 0, fetchedCollections: 0 };
  const chosen = await resolveArtist(group);
  if (!chosen) return { matches: new Map(), alias: null, chosen: null, skipped: false, collectionCount: 0, fetchedCollections: 0 };

  const albums = chosen.corpusAlbums ?? [];
  const ordered = [...(chosen.collections ?? [])].sort((a, b) => (
    collectionRank(a, albums) - collectionRank(b, albums) || Number(a.collectionId) - Number(b.collectionId)
  ));
  const fetchAll = ordered.length <= 100;
  const toFetch = fetchAll ? ordered : ordered.slice(0, 100);
  const albumSongs = toFetch.length
    ? await lookupItunesCollectionsSongs(toFetch.map((collection) => ({
      collectionId: collection.collectionId,
      trackCount: collection.trackCount,
    })))
    : [];
  const fetchedIds = new Set(toFetch.map((collection) => collection.collectionId));
  const uncovered = (group.tracks ?? []).some((track) => !trackCovered(track, chosen.collections ?? [], fetchedIds));
  let artistSongs = chosen.songs ?? [];
  if ((!fetchAll || uncovered) && !chosen.songs) {
    artistSongs = await lookupItunesArtistSongs(chosen.artistId);
  }
  const reservedTrackIds = group.artist?.artistId
    ? await listReservedItunesTrackIds(group.artist.artistId, (group.tracks ?? []).map((track) => track.trackId))
    : [];
  const matches = matchTier1(group.tracks, {
    collections: chosen.collections ?? [],
    albumSongs,
    artistSongs,
    reservedTrackIds,
  });
  const label = group.artist?.nameKo || group.artist?.name || '아티스트';
  console.log(`[preview] ${label} → ${chosen.artistName} (${chosen.artistId}) 앨범 ${ordered.length}장 중 ${toFetch.length}장 조회, Tier1 ${matches.size}/${group.tracks.length}`);
  return {
    matches,
    alias: chosen.artistName ?? null,
    chosen,
    skipped: false,
    collectionCount: ordered.length,
    fetchedCollections: toFetch.length,
  };
}

async function matchTrackTier2(track, { resolvedArtistAlias = null, allowTranslatedArtist = false } = {}) {
  const queries = buildTier2Queries(track, { resolvedArtistAlias });
  let previous = null;
  for (let i = 0; i < queries.length; i += 1) {
    const query = queries[i];
    if (i > 0 && previous && shouldSkipTier2FollowUp(track, previous.hits, previous.query, query, { resolvedArtistAlias })) {
      continue;
    }
    const hits = await searchItunesSongs(query.q, 10);
    const picked = pickTier2(track, hits, { hangulQuery: query.hangul, resolvedArtistAlias, allowTranslatedArtist });
    if (picked) return picked;
    previous = { hits, query };
  }
  return null;
}

const coverFilledAlbums = new Set();

// 미리듣기를 저장한 곡의 앨범 커버가 비어 있으면 같은 응답의 이미지 URL 만 채운다.
async function maybeFillAlbumCover(jobId, track, song) {
  if (!track?.albumId || track.albumCoverUrl || !song?.artworkUrl100) return;
  if (coverFilledAlbums.has(track.albumId)) return;
  const url = upgradeArtworkUrl(song.artworkUrl100);
  if (!url) return;
  try {
    const filled = await fillAlbumCoverIfMissing(track.albumId, url, 'itunes');
    coverFilledAlbums.add(track.albumId);
    if (!filled) return;
    track.albumCoverUrl = url;
    if (!jobId) return;
    await withDbRetry(() => insertChanges(pool, [{
      syncJobId: jobId,
      entityType: 'cover',
      entityId: track.albumId,
      action: 'inserted',
      changedFields: {
        cover_url: { from: null, to: url },
        cover_source: { from: null, to: 'itunes' },
      },
    }]));
  } catch (err) {
    console.warn(`[preview] 앨범 커버 보충 실패 (${track.albumId}): ${err.message}`);
  }
}

async function persistMatch(jobId, track, song, message) {
  await maybeFillAlbumCover(jobId, track, song);
  if (!isValidPreviewUrl(song.previewUrl)) {
    await markTrackPreviewChecked(track.trackId);
    return 'invalid';
  }
  const saved = await updateTrackPreview(track.trackId, {
    previewUrl: song.previewUrl,
    previewSource: 'itunes',
    itunesTrackId: song.trackId,
    itunesTrackUrl: song.trackViewUrl,
  });
  if (jobId && saved && (saved.action === 'inserted' || saved.action === 'updated')) {
    await withDbRetry(() => insertChanges(pool, [{
      syncJobId: jobId,
      entityType: 'preview',
      entityId: track.trackId,
      action: saved.action,
      changedFields: {
        preview_url: { from: saved.before.preview_url ?? null, to: song.previewUrl },
        preview_source: { from: saved.before.preview_source ?? null, to: 'itunes' },
        itunes_track_id: { from: saved.before.itunes_track_id ?? null, to: song.trackId ?? null },
        itunes_track_url: { from: saved.before.itunes_track_url ?? null, to: song.trackViewUrl ?? null },
      },
      message,
    }]));
  }
  return saved?.action ?? 'missing';
}

// 검색 가져오기·시드가 곡을 넣은 뒤, 트랜잭션 밖에서 미리듣기 URL 을 찾아 저장한다.
export async function resolvePreviewForTrack(track) {
  if (!config.itunesEnabled || !track?.trackId) return null;
  const picked = await matchTrackTier2(track, {
    allowTranslatedArtist: isNonLatinOnlyArtist(track.artists),
  });
  if (!picked) {
    await markTrackPreviewChecked(track.trackId);
    return null;
  }
  await persistMatch(null, track, picked.hit, 'import');
  return picked;
}

async function runPreviewBackfill(ctx, { mode, limit }) {
  const started = Date.now();
  if (!config.itunesEnabled) {
    await ctx.start(0);
    return 'iTunes 비활성화(ITUNES_ENABLED)로 미리듣기 조회를 건너뜀';
  }
  const tracks = await listPreviewTargets({ mode, limit });
  await ctx.start(tracks.length);
  const stats = { tier1: 0, tier2: 0, unmatched: 0, errors: 0 };
  let done = 0;
  for (const group of groupByArtist(tracks)) {
    let tier1 = { matches: new Map(), alias: null, skipped: false };
    try {
      tier1 = await matchGroupTier1(group);
    } catch (err) {
      const label = group.artist?.nameKo || group.artist?.name || '아티스트 없음';
      console.warn(`[preview] 아티스트 일괄 조회 실패 (${label}): ${err.message}`);
    }
    for (const track of group.tracks) {
      try {
        const batch = tier1.matches.get(track.trackId);
        if (batch) {
          const outcome = await persistMatch(ctx.jobId, track, batch.song, `Tier${batch.pass}`);
          if (outcome === 'invalid') stats.unmatched += 1;
          else {
            stats.tier1 += 1;
            console.log(`[preview] Tier${batch.pass} #${track.trackId} ${track.title}`);
          }
        } else {
          const picked = await matchTrackTier2(track, {
            resolvedArtistAlias: tier1.alias,
            allowTranslatedArtist: Boolean(tier1.skipped),
          });
          if (picked) {
            const outcome = await persistMatch(ctx.jobId, track, picked.hit, 'Tier2');
            if (outcome === 'invalid') stats.unmatched += 1;
            else {
              stats.tier2 += 1;
              console.log(`[preview] Tier2 #${track.trackId} ${track.title}`);
            }
          } else {
            await markTrackPreviewChecked(track.trackId);
            stats.unmatched += 1;
          }
        }
      } catch (err) {
        stats.errors += 1;
        console.warn(`[preview] 곡 ${track.trackId} 실패: ${err.message}`);
      }
      done += 1;
      if (done === tracks.length || done % 5 === 0) await ctx.progress(done, tracks.length);
    }
  }
  const matched = stats.tier1 + stats.tier2;
  const sec = Math.round((Date.now() - started) / 1000);
  return `대상 ${tracks.length} · 매칭 ${matched} (Tier1 ${stats.tier1} / Tier2 ${stats.tier2}) · 미매칭 ${stats.unmatched} · 오류 ${stats.errors} · 소요 ${sec}초`;
}

export async function startPreviewBackfill({ mode = 'unchecked', limit = null } = {}) {
  if (previewGate) {
    const open = await findOpenJob('preview_backfill');
    if (open) return { jobId: open.sync_job_id, status: open.status };
    throw new Error('미리듣기 백필이 이미 시작되는 중입니다');
  }
  previewGate = true;
  try {
    const open = await findOpenJob('preview_backfill');
    if (open) {
      previewGate = false;
      return { jobId: open.sync_job_id, status: open.status };
    }
    const jobId = await enqueue('preview_backfill', { mode, limit }, null, async (ctx) => {
      try {
        return await runPreviewBackfill(ctx, { mode, limit });
      } finally {
        previewGate = false;
      }
    });
    return { jobId, status: 'queued' };
  } catch (err) {
    previewGate = false;
    throw err;
  }
}
