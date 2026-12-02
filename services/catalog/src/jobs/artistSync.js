import fs from 'node:fs/promises';
import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { insertChanges } from '../db/changes.js';
import { findArtistByMbid } from '../db/catalog.js';
import {
  countMissingAlbumCovers, findTrackedByMbid, finishTracked, linkTracked, listEnabledArtists, upsertSeedArtist,
} from '../db/tracked.js';
import { createJob, findOpenJob, finishJob, markRunning } from '../db/jobs.js';
import { countUncheckedPreviews } from '../db/previews.js';
import { startPreviewBackfill } from './previewBackfill.js';
import { enqueue } from './queue.js';
import { lookupArtist, searchArtists } from '../clients/musicbrainz.js';
import { parseCsv } from './imports.js';
import { chooseArtist, cleanMbid, hasHangul, isKoreanArtist } from './select.js';
import { hasKoreanName, importArtistDiscography, saveResolvedArtist } from './discography.js';

// 요청 수: MusicBrainz 는 release-group browse 의 inc=releases 를 400 으로 거절한다.
// 그래서 발매 browse(inc=release-groups+recordings+…)를 10건씩 페이지한다. 아이유는 발매 134건이라 약 14요청.
// 75명 * (검색 1 + 발매 페이지 약 8) * 1.1초 ≈ 12분. 커버(CAA 0.5초, 그룹당 1회)는 그 위에 더해진다.
// 정기 갱신은 같은 조회를 다시 한다. iTunes(약 3초)는 커버가 없는 정규 앨범만 재시도한다.

let importGate = false;
let refreshGate = false;

function emptyStats() {
  return {
    resolved: 0, skipped: 0, skippedSame: 0, failedArtists: 0,
    artistInserted: 0, albumInserted: 0, albumUpdated: 0, albumUnchanged: 0,
    trackInserted: 0, trackUpdated: 0, trackUnchanged: 0, coverInserted: 0,
    releaseFailed: 0, groupsSeen: 0, groupsKept: 0,
  };
}

function clipNote(value) {
  if (!value) return null;
  const text = String(value);
  return text.length <= 500 ? text : text.slice(0, 500);
}

async function loadSeedArtists() {
  const [genreRows] = await pool.query('SELECT slug FROM genres');
  const slugs = new Set(genreRows.map((row) => row.slug));
  const text = (await fs.readFile(config.seedArtistsPath, 'utf8')).replace(/^\uFEFF/, '');
  const rows = parseCsv(text);
  let count = 0;
  for (const row of rows) {
    const name = (row.name ?? '').trim();
    if (!name) continue;
    const genre = slugs.has(row.genre) ? row.genre : null;
    if (row.genre && !genre) console.warn(`[sync] 알 수 없는 장르 ${row.genre} (${name})`);
    await upsertSeedArtist({ name: name.slice(0, 255), mbid: cleanMbid(row.mbid), genreSlug: genre });
    count += 1;
  }
  console.log(`[sync] 추적 아티스트 ${count}명 반영 (${config.seedArtistsPath})`);
}

async function warnMissingSeedArtists() {
  try {
    const text = (await fs.readFile(config.seedTracksPath, 'utf8')).replace(/^\uFEFF/, '');
    const names = [...new Set(parseCsv(text).map((row) => (row.artist ?? '').trim()).filter(Boolean))];
    const [rows] = await pool.query('SELECT name FROM tracked_artists');
    const have = new Set(rows.map((row) => row.name));
    const missing = names.filter((name) => !have.has(name));
    if (missing.length) console.warn(`[sync] 시드 곡 아티스트가 추적 목록에 없습니다: ${missing.join(', ')}`);
  } catch (err) {
    console.warn('[sync] 시드 곡 목록 대조 실패:', err.message);
  }
}

async function recordUnresolved(row, ctx, { status, note, action, enabled = true, mbid = null }) {
  const same = row.resolve_status === status && (row.resolve_note ?? '') === (note ?? '');
  await finishTracked(row.tracked_artist_id, {
    status, note: clipNote(note), enabled, jobId: ctx.jobId, touch: 0,
  });
  if (mbid === null && row.mbid && status === 'duplicate') {
    await linkTracked(row.tracked_artist_id, { artistId: row.artist_id, mbid: null, jobId: ctx.jobId });
  }
  if (status === 'failed') ctx.stats.failedArtists += 1;
  else if (same) ctx.stats.skippedSame += 1;
  else ctx.stats.skipped += 1;
  if (!same) {
    await insertChanges(pool, [{
      syncJobId: ctx.jobId, entityType: 'artist', entityId: row.artist_id, action,
      message: `${row.name}: ${note}`,
    }]);
    ctx.notes.push(`${row.name}: ${note}`);
  }
  console.warn(`[sync] ${action} ${row.name}: ${note}`);
}

async function resolveIdentity(row, ctx) {
  if (row.mbid && row.resolve_status === 'resolved') {
    const existing = await findArtistByMbid(pool, row.mbid);
    if (existing && (existing.name_ko || hasHangul(existing.name))) {
      return { mbid: row.mbid, artistId: existing.artist_id, name: existing.name };
    }
  }

  let mbid = cleanMbid(row.mbid);
  let detail = null;
  if (!mbid) {
    const candidates = await searchArtists(row.name, 8);
    let decision = chooseArtist(candidates, row.name);
    if (decision.status === 'not_found') {
      const korean = candidates
        .filter((artist) => isKoreanArtist(artist) && (artist.score ?? 0) >= 95)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      if (korean.length === 1) {
        const lookedUp = await lookupArtist(korean[0].id);
        if (lookedUp) {
          decision = chooseArtist([{ ...lookedUp, score: korean[0].score }], row.name);
          if (decision.status === 'resolved') detail = decision.artist;
        }
      }
    }
    if (decision.status !== 'resolved') {
      const status = decision.status === 'ambiguous' ? 'ambiguous' : 'not_found';
      await recordUnresolved(row, ctx, { status, note: decision.note, action: 'skipped' });
      return null;
    }
    mbid = decision.artist.id;
    detail = detail ?? decision.artist;
  }

  const duplicate = await findTrackedByMbid(mbid, row.tracked_artist_id);
  if (duplicate) {
    await recordUnresolved(row, ctx, {
      status: 'duplicate',
      note: `같은 MBID가 이미 추적됨: ${duplicate.name} (${mbid})`,
      action: 'skipped',
      enabled: false,
      mbid: null,
    });
    return null;
  }

  if (!detail || !hasKoreanName(detail)) {
    const lookedUp = await lookupArtist(mbid);
    if (lookedUp) detail = { ...detail, ...lookedUp };
    else if (!detail) {
      await recordUnresolved(row, ctx, { status: 'failed', note: 'MusicBrainz에 아티스트가 없습니다', action: 'failed', mbid });
      return null;
    }
  }

  const artistId = await saveResolvedArtist(detail, mbid, ctx.jobId);
  await linkTracked(row.tracked_artist_id, { artistId, mbid, jobId: ctx.jobId });
  console.log(`[sync] ${row.name} → ${detail.name} ${mbid}`);
  return { mbid, artistId, name: detail.name || row.name };
}

async function syncOne(row, ctx) {
  let identity = null;
  try {
    identity = await resolveIdentity(row, ctx);
    if (!identity) return;
    const result = await importArtistDiscography(identity.mbid, {
      jobId: ctx.jobId,
      stats: ctx.stats,
      label: row.name,
      artistId: identity.artistId,
      artistName: identity.name,
      genreSlug: row.genre_slug || null,
      itunesAlbums: ctx.itunesAlbums,
    });
    ctx.stats.resolved += 1;
    const note = result.truncated ? `발매 ${result.total}건 중 일부만 읽어 나머지를 건너뜀` : null;
    await finishTracked(row.tracked_artist_id, {
      status: 'resolved', note, enabled: true, jobId: ctx.jobId, touch: 1,
    });
    if (result.truncated) {
      await insertChanges(pool, [{
        syncJobId: ctx.jobId, entityType: 'artist', entityId: identity.artistId, action: 'skipped', message: `${row.name}: ${note}`,
      }]);
    }
    console.log(`[sync] ${row.name} 완료 (그룹 ${result.kept}/${result.seen})`);
  } catch (err) {
    ctx.stats.failedArtists += 1;
    await finishTracked(row.tracked_artist_id, {
      status: 'failed', note: clipNote(err.message), enabled: true, jobId: ctx.jobId, touch: 1,
    }).catch(() => {});
    await insertChanges(pool, [{
      syncJobId: ctx.jobId, entityType: 'artist', entityId: identity?.artistId ?? row.artist_id, action: 'failed',
      message: `${row.name}: ${err.message}`,
    }]).catch(() => {});
    console.error(`[sync] ${row.name} 실패:`, err.message);
  }
}

function formatSummary(stats, notes, elapsedMs, missingCovers) {
  const head = [
    `확정 ${stats.resolved}`,
    `건너뜀 ${stats.skipped}`,
    stats.skippedSame ? `같은사유 ${stats.skippedSame}` : null,
    `아티스트실패 ${stats.failedArtists}`,
    `그룹 ${stats.groupsKept}/${stats.groupsSeen}`,
    `앨범 +${stats.albumInserted}/변경 ${stats.albumUpdated}/유지 ${stats.albumUnchanged}`,
    `곡 +${stats.trackInserted}/변경 ${stats.trackUpdated}/유지 ${stats.trackUnchanged}`,
    `아티스트 +${stats.artistInserted}`,
    `커버 +${stats.coverInserted}`,
    `릴리스실패 ${stats.releaseFailed}`,
    `커버없는정규 ${missingCovers}`,
    `소요 ${Math.round(elapsedMs / 1000)}초`,
  ].filter(Boolean).join(' · ');
  const tail = notes.length ? ` · ${notes.slice(0, 8).join(' / ')}` : '';
  return `${head}${tail}`.slice(0, 900);
}

export async function runSync(ctx, { mode }) {
  const started = Date.now();
  const stats = emptyStats();
  const notes = [];
  if (mode === 'import') {
    await loadSeedArtists();
    await warnMissingSeedArtists();
  }
  const artists = await listEnabledArtists();
  console.log(`[sync] ${mode} 시작: 활성 ${artists.length}명 (MusicBrainz 평균 1 req/s, 발매는 10건씩 조회)`);
  await ctx.start(artists.length);
  const shared = { jobId: ctx.jobId, stats, notes, itunesAlbums: mode === 'refresh' };
  for (let i = 0; i < artists.length; i += 1) {
    const row = artists[i];
    if (mode === 'import' && row.resolve_status === 'resolved' && row.mbid && row.last_synced_at) {
      stats.resolved += 1;
      console.log(`[sync] ${row.name} 이미 적재되어 건너뜀`);
      await ctx.progress(i + 1, artists.length);
      continue;
    }
    try {
      await syncOne(row, shared);
    } catch (err) {
      stats.failedArtists += 1;
      console.error(`[sync] ${artists[i].name} 중단:`, err.message);
    }
    await ctx.progress(i + 1, artists.length);
  }
  const missingCovers = await countMissingAlbumCovers().catch(() => -1);
  const summary = formatSummary(stats, notes, Date.now() - started, missingCovers);
  if (artists.length > 0 && stats.resolved === 0 && stats.failedArtists > 0) throw new Error(summary);
  return summary;
}

async function recordRefreshSkip(message, extra = {}) {
  const jobId = await createJob('refresh', { source: 'skip', ...extra });
  try {
    await markRunning(jobId, 0);
    await finishJob(jobId, 'succeeded', message);
  } catch (err) {
    await finishJob(jobId, 'failed', err.message).catch(() => {});
    throw err;
  }
  console.log(`[refresh] 건너뜀 #${jobId}: ${message}`);
  return { jobId, status: 'succeeded', skipped: true };
}

export async function startArtistImport() {
  if (importGate) {
    const open = await findOpenJob('artist_import');
    if (open) return { jobId: open.sync_job_id, status: open.status };
    throw new Error('아티스트 적재가 이미 시작되는 중입니다');
  }
  importGate = true;
  try {
    const open = await findOpenJob('artist_import');
    if (open) {
      importGate = false;
      return { jobId: open.sync_job_id, status: open.status };
    }
    const jobId = await enqueue('artist_import', { file: 'seed_artists.csv' }, null, async (ctx) => {
      try {
        return await runSync(ctx, { mode: 'import' });
      } finally {
        importGate = false;
      }
    });
    return { jobId, status: 'queued' };
  } catch (err) {
    importGate = false;
    throw err;
  }
}

// 갱신 작업이 끝난 뒤에 큐에 붙인다. 이 함수는 백필이 끝날 때까지 기다리지 않는다.
async function queueUncheckedPreviewBackfill() {
  if (!config.itunesEnabled) return;
  try {
    const pending = await countUncheckedPreviews();
    if (!pending) return;
    const result = await startPreviewBackfill({ mode: 'unchecked' });
    console.log(`[refresh] 미조회 미리듣기 ${pending}곡 백필 연결 #${result.jobId} (${result.status})`);
  } catch (err) {
    console.warn(`[refresh] 미리듣기 백필을 시작하지 못했습니다: ${err.message}`);
  }
}

export async function startRefresh(source) {
  if (refreshGate) return recordRefreshSkip('이전 갱신이 아직 끝나지 않아 건너뜀', { source });
  refreshGate = true;
  try {
    const open = await findOpenJob('refresh');
    if (open) {
      refreshGate = false;
      return recordRefreshSkip(`이전 갱신 #${open.sync_job_id} 이 ${open.status} 이라 건너뜀`, {
        source, blockingJobId: open.sync_job_id,
      });
    }
    const jobId = await enqueue('refresh', { source }, null, async (ctx) => {
      try {
        const summary = await runSync(ctx, { mode: 'refresh' });
        await queueUncheckedPreviewBackfill();
        return summary;
      } finally {
        refreshGate = false;
      }
    });
    return { jobId, status: 'queued', skipped: false };
  } catch (err) {
    refreshGate = false;
    throw err;
  }
}
