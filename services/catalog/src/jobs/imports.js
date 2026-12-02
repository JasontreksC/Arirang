import fs from 'node:fs/promises';
import { config } from '../config.js';
import { enqueue } from './queue.js';
import { findRecordingFor, findRecordingsForQuery, importRecording } from './importer.js';
import { findReusableSearchJob } from '../db/jobs.js';

// 따옴표를 지원하는 최소 CSV 파서(시드 파일 전용: 헤더 artist,title,genre)
export function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    cells.push(cur.trim());
    rows.push(cells);
  }
  const [header, ...body] = rows;
  return body.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])));
}

// 시드: 큐레이션한 곡 목록을 MusicBrainz 에서 찾아 적재한다(FR-12)
export async function startSeedImport() {
  return enqueue('seed', { file: config.seedTracksPath }, null, async ({ start, progress }) => {
    const rows = parseCsv(await fs.readFile(config.seedTracksPath, 'utf8'));
    await start(rows.length);
    const failed = [];
    for (let i = 0; i < rows.length; i += 1) {
      const { artist, title, genre } = rows[i];
      try {
        const recording = await findRecordingFor(artist, title);
        if (!recording) failed.push(`${artist} - ${title}: 검색 결과 없음`);
        else await importRecording(recording, { genreSlug: genre || undefined });
      } catch (err) {
        failed.push(`${artist} - ${title}: ${err.message}`);
      }
      await progress(i + 1, rows.length);
    }
    if (failed.length) console.warn(`[seed] 실패 ${failed.length}건:\n  ${failed.join('\n  ')}`);
    return failed.length ? `${rows.length}건 중 ${failed.length}건 실패: ${failed.slice(0, 5).join(' / ')}` : null;
  });
}

// 검색 가져오기: DB에 없는 검색어로 외부에서 후보 곡을 찾아 적재한다(FR-06)
export async function startSearchImport(query, requestedBy) {
  const reusable = await findReusableSearchJob(query);
  if (reusable) return { jobId: reusable.sync_job_id, status: reusable.status };
  const jobId = await enqueue('search_import', { query }, requestedBy, async ({ start, progress }) => {
    await start(0);
    const recordings = await findRecordingsForQuery(query);
    await progress(0, recordings.length);
    const failed = [];
    for (let i = 0; i < recordings.length; i += 1) {
      try {
        await importRecording(recordings[i]);
      } catch (err) {
        failed.push(err.message);
      }
      await progress(i + 1, recordings.length);
    }
    if (recordings.length === 0) return '외부 데이터에서도 찾지 못했습니다';
    return failed.length ? `${failed.length}건 적재 실패` : null;
  });
  return { jobId, status: 'queued' };
}
