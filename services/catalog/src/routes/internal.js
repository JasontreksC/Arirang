import { Router } from 'express';
import { z } from 'zod';
import { requireInternalToken } from '../middleware/internalAuth.js';
import { startSearchImport, startSeedImport } from '../jobs/imports.js';
import { startArtistImport, startRefresh } from '../jobs/artistSync.js';
import { startPreviewBackfill } from '../jobs/previewBackfill.js';
import { startCoverBackfill } from '../jobs/coverBackfill.js';
import { buildChart } from '../jobs/charts.js';
import { getJob } from '../db/jobs.js';
import { summarizeChanges } from '../db/changes.js';

// /internal/* : api 서비스만 호출하는 내부 계약(docs/API.md). gateway 는 이 경로를 외부로 라우팅하지 않는다.
export const internalRouter = Router();
internalRouter.use(requireInternalToken);

function parse(schema, input, res) {
  const r = schema.safeParse(input);
  if (!r.success) {
    res.status(400).json({ error: 'validation_failed', message: '요청 값이 올바르지 않습니다.', details: r.error.issues });
    return null;
  }
  return r.data;
}

internalRouter.get('/ping', (_req, res) => {
  res.json({ status: 'ok', service: 'catalog' });
});

internalRouter.post('/import/search', async (req, res) => {
  const input = parse(z.object({
    query: z.string().trim().min(2).max(100),
    requestedBy: z.number().int().positive().nullish(),
  }), req.body, res);
  if (!input) return;
  res.status(202).json(await startSearchImport(input.query, input.requestedBy ?? null));
});

internalRouter.post('/import/seed', async (_req, res) => {
  const jobId = await startSeedImport();
  res.status(202).json({ jobId, status: 'queued' });
});

// 추적 아티스트 CSV 를 반영한 뒤 공식 Album/Single/EP 를 적재한다. 이미 돌고 있으면 그 작업을 돌려준다.
internalRouter.post('/catalog/import', async (_req, res) => {
  res.status(202).json(await startArtistImport());
});

// 활성 추적 아티스트를 다시 맞춘다. 이전 갱신이 끝나지 않았으면 건너뛰고 그 사실을 작업 행으로 남긴다.
internalRouter.post('/catalog/refresh', async (_req, res) => {
  res.status(202).json(await startRefresh('manual'));
});

// 이미 돌고 있으면 그 작업을 돌려준다. limit 를 생략하면 모드에 해당하는 곡을 모두 본다.
internalRouter.post('/catalog/backfill-previews', async (req, res) => {
  const input = parse(z.object({
    mode: z.enum(['unchecked', 'missing', 'all']).default('unchecked'),
    limit: z.number().int().min(1).max(50000).optional(),
  }), req.body ?? {}, res);
  if (!input) return;
  res.status(202).json(await startPreviewBackfill({ mode: input.mode, limit: input.limit ?? null }));
});

// 비어 있는 앨범 커버만 iTunes URL 로 채운다. 이미 있는 커버는 바꾸지 않는다.
internalRouter.post('/catalog/backfill-covers', async (_req, res) => {
  res.status(202).json(await startCoverBackfill());
});

internalRouter.post('/charts/build', async (req, res) => {
  const input = parse(z.object({
    chartType: z.enum(['daily', 'weekly', 'monthly']),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }), req.body, res);
  if (!input) return;
  res.json(await buildChart(input.chartType, input.date));
});

function jobIdParam(req) {
  const id = Number(req.params.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

internalRouter.get('/jobs/:id/changes', async (req, res) => {
  const id = jobIdParam(req);
  const job = id ? await getJob(id) : null;
  if (!job) return res.status(404).json({ error: 'not_found' });
  const rows = await summarizeChanges(id);
  const counts = { inserted: 0, updated: 0, skipped: 0, failed: 0 };
  for (const row of rows) counts[row.action] = (counts[row.action] ?? 0) + Number(row.n);
  res.json({
    counts,
    byEntity: rows.map((row) => ({ action: row.action, entityType: row.entity_type, n: Number(row.n) })),
  });
});

internalRouter.get('/jobs/:id', async (req, res) => {
  const id = jobIdParam(req);
  const job = id ? await getJob(id) : null;
  if (!job) return res.status(404).json({ error: 'not_found' });
  res.json({
    id: job.sync_job_id, jobType: job.job_type, status: job.status,
    itemsTotal: job.items_total, itemsDone: job.items_done, errorMessage: job.error_message,
  });
});
