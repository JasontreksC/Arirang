import {
  albumsMatch,
  artistHasNonLatin,
  artistSearchTerms,
  datesWithin,
  hasHangul,
  titlesMatch,
  artistCreditMatches,
} from './previewMatcher.js';

let coverGate = false;

function validArtwork(url) {
  return typeof url === 'string' && url.startsWith('https://') && url.length <= 500;
}

function artistOf(album) {
  return {
    name: album?.artistName ?? album?.artist?.name ?? null,
    nameKo: album?.artistNameKo ?? album?.artist?.nameKo ?? album?.artist?.name_ko ?? null,
    sortName: album?.artistSortName ?? album?.artist?.sortName ?? album?.artist?.sort_name ?? null,
  };
}

function sampleTitles(album) {
  return [album?.sampleTitle, album?.sampleTitleKo, album?.trackTitle, album?.trackTitleKo].filter(Boolean);
}

// 검색 결과에서 아티스트·앨범이 맞는 커버만 고른다. 틀린 후보의 이미지는 넣지 않는다.
export function pickVerifiedAlbumCover(album, candidates) {
  const artist = artistOf(album);
  const artists = [artist];
  const nonLatin = artistHasNonLatin(artist);
  const title = album?.title ?? null;
  const titleKo = album?.titleKo ?? album?.title_ko ?? null;
  const releaseDate = album?.releaseDate ?? album?.release_date ?? null;
  for (let i = 0; i < (candidates ?? []).length; i += 1) {
    const cand = candidates[i];
    const url = cand?.artworkUrl600;
    if (!validArtwork(url)) continue;
    const creditOk = artistCreditMatches(artists, cand.artistName);
    const albumOk = albumsMatch(title, titleKo, cand.collectionName);
    const dateOk = datesWithin(releaseDate, cand.releaseDate, 3);
    const trackOk = sampleTitles(album).some((sample) => titlesMatch(sample, cand.trackName));
    const albumConfirmed = albumOk || dateOk || (trackOk && creditOk);
    if (!albumConfirmed) continue;
    const rank = Number.isInteger(cand.rank) ? cand.rank : i;
    const hangulFirst = Boolean(cand.hangulQuery) && rank === 0 && nonLatin && (albumOk || dateOk);
    if (creditOk || hangulFirst) return url;
  }
  return null;
}

function searchTerm(album) {
  return artistSearchTerms(artistOf(album))[0] ?? '';
}

function albumQueryTitle(album) {
  return String(album?.title || album?.titleKo || '').trim();
}

// 대표 곡 제목이 앨범명과 다르거나, 영문·한글 표기가 나뉠 때만 곡 검색을 한 번 더 한다.
function songQueryTitle(album) {
  const sample = String(album?.sampleTitle ?? '').trim();
  const sampleKo = String(album?.sampleTitleKo ?? '').trim();
  if (!sample && !sampleKo) return '';
  const albumTitle = String(album?.title ?? '').trim();
  const albumKo = String(album?.titleKo ?? '').trim();
  const differs = [sample, sampleKo].filter(Boolean).some((value) => {
    if (albumTitle && titlesMatch(albumTitle, value)) return false;
    if (albumKo && titlesMatch(albumKo, value)) return false;
    return true;
  });
  const variant = (albumTitle && albumKo && !titlesMatch(albumTitle, albumKo))
    || (sample && sampleKo && !titlesMatch(sample, sampleKo));
  if (!differs && !variant) return '';
  if (sample && (!albumTitle || !titlesMatch(albumTitle, sample))) return sample;
  return sampleKo || sample;
}

function tagHits(hits, hangulQuery) {
  return (hits ?? []).map((hit, rank) => ({ ...hit, rank, hangulQuery }));
}

async function searchCover(album, itunes) {
  const artist = searchTerm(album);
  const albumTitle = albumQueryTitle(album);
  if (!artist || !albumTitle) return null;
  const hangulQuery = hasHangul(artist);
  const albums = tagHits(await itunes.searchItunesAlbums(`${artist} ${albumTitle}`, 8), hangulQuery);
  const fromAlbum = pickVerifiedAlbumCover(album, albums);
  if (fromAlbum) return fromAlbum;
  const trackTitle = songQueryTitle(album);
  if (!trackTitle) return null;
  const songs = tagHits(await itunes.searchItunesSongs(`${artist} ${trackTitle}`, 8), hangulQuery);
  return pickVerifiedAlbumCover(album, songs);
}

async function recordCover(jobId, albumId, url, db) {
  if (!jobId) return;
  await db.withDbRetry(() => db.insertChanges(db.pool, [{
    syncJobId: jobId,
    entityType: 'cover',
    entityId: albumId,
    action: 'inserted',
    changedFields: {
      cover_url: { from: null, to: url },
      cover_source: { from: null, to: 'itunes' },
    },
  }]));
}

async function findOpenCoverJob(db) {
  const [rows] = await db.withDbRetry(() => db.pool.query(
    `SELECT sync_job_id, status
       FROM sync_jobs
      WHERE job_type = 'refresh'
        AND status IN ('queued', 'running')
        AND JSON_UNQUOTE(JSON_EXTRACT(params, '$.kind')) = 'cover_backfill'
      ORDER BY sync_job_id DESC
      LIMIT 1`,
  ));
  return rows[0] ?? null;
}

export async function runCoverBackfill(ctx) {
  const { listMissingCoverAlbums, fillAlbumCoverIfMissing } = await import('../db/covers.js');
  const itunes = await import('../clients/itunes.js');
  const { config } = await import('../config.js');
  const { insertChanges } = await import('../db/changes.js');
  const { pool, withDbRetry } = await import('../db/pool.js');
  const db = { insertChanges, pool, withDbRetry };
  const started = Date.now();
  const albums = await listMissingCoverAlbums();
  await ctx.start(albums.length);
  const stats = { pass1: 0, pass2: 0, unmatched: 0, errors: 0 };
  if (!config.itunesEnabled) {
    const sec = Math.round((Date.now() - started) / 1000);
    return `대상 ${albums.length} · 보충 0 (ID배치 0 / 검색 0) · 미보충 ${albums.length} · 오류 0 · 소요 ${sec}초`;
  }

  const byTrack = new Map();
  const ids = [...new Set(albums.map((album) => album.itunesTrackId).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const songs = await itunes.lookupItunesTracksByIds(ids.slice(i, i + 50));
      for (const song of songs) {
        if (song.trackId) byTrack.set(song.trackId, song);
      }
    } catch (err) {
      console.warn(`[cover] iTunes id 배치 조회 실패: ${err.message}`);
    }
  }

  let done = 0;
  for (const album of albums) {
    const label = `${album.title}${album.artistNameKo || album.artistName ? ` / ${album.artistNameKo || album.artistName}` : ''}`;
    try {
      const fromId = byTrack.get(album.itunesTrackId)?.artworkUrl600 ?? null;
      if (validArtwork(fromId) && await fillAlbumCoverIfMissing(album.albumId, fromId, 'itunes')) {
        stats.pass1 += 1;
        await recordCover(ctx.jobId, album.albumId, fromId, db);
        console.log(`[cover] ID배치 #${album.albumId} ${label}`);
      } else {
        const fromSearch = await searchCover(album, itunes);
        if (validArtwork(fromSearch) && await fillAlbumCoverIfMissing(album.albumId, fromSearch, 'itunes')) {
          stats.pass2 += 1;
          await recordCover(ctx.jobId, album.albumId, fromSearch, db);
          console.log(`[cover] 검색 #${album.albumId} ${label}`);
        } else {
          stats.unmatched += 1;
          const reason = album.itunesTrackId
            ? 'id 조회와 검색 후보가 맞지 않음'
            : '저장된 iTunes 곡이 없고 검색 후보가 맞지 않음';
          console.log(`[cover] 미보충 #${album.albumId} ${label}: ${reason}`);
        }
      }
    } catch (err) {
      stats.errors += 1;
      console.warn(`[cover] 앨범 ${album.albumId} 실패: ${err.message}`);
    }
    done += 1;
    if (done === albums.length || done % 5 === 0) await ctx.progress(done, albums.length);
  }

  const filled = stats.pass1 + stats.pass2;
  const sec = Math.round((Date.now() - started) / 1000);
  return `대상 ${albums.length} · 보충 ${filled} (ID배치 ${stats.pass1} / 검색 ${stats.pass2}) · 미보충 ${stats.unmatched} · 오류 ${stats.errors} · 소요 ${sec}초`;
}

export async function startCoverBackfill() {
  const { enqueue } = await import('./queue.js');
  const db = await import('../db/pool.js');
  if (coverGate) {
    const open = await findOpenCoverJob(db);
    if (open) return { jobId: open.sync_job_id, status: open.status };
    throw new Error('커버 보충이 이미 시작되는 중입니다');
  }
  coverGate = true;
  try {
    const open = await findOpenCoverJob(db);
    if (open) {
      coverGate = false;
      return { jobId: open.sync_job_id, status: open.status };
    }
    const jobId = await enqueue('refresh', { kind: 'cover_backfill' }, null, async (ctx) => {
      try {
        return await runCoverBackfill(ctx);
      } finally {
        coverGate = false;
      }
    });
    return { jobId, status: 'queued' };
  } catch (err) {
    coverGate = false;
    throw err;
  }
}
