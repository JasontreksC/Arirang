import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { notFound } from '../lib/errors.js';
import { trackSummary } from '../lib/format.js';
import { findImportJob, searchTracks } from '../db/search.js';
import { requestSearchImport } from '../services/catalogClient.js';

export const searchRouter = Router();

searchRouter.get('/search', async (req, res) => {
  const { q } = parse(z.object({ q: z.string().trim().min(1, '검색어를 입력해 주세요.').max(100) }), req.query);
  const rows = await searchTracks(q);

  // DB 우선: 결과가 없을 때만 catalog 에 외부 가져오기를 요청한다(사용자 요청 경로에서 외부 API 동기 호출 금지, AGENTS 6장)
  let importJob = null;
  if (rows.length === 0 && [...q].length >= 2) {
    try {
      const job = await requestSearchImport(q, req.user?.user_id ?? null);
      importJob = { id: job.jobId, status: job.status };
    } catch (err) {
      // 가져오기 요청이 실패해도 검색 응답은 돌려준다
      console.error('[search] 가져오기 요청 실패:', err.code ?? err.message);
    }
  }
  res.json({ query: q, tracks: rows.map(trackSummary), importJob });
});

searchRouter.get('/search/jobs/:id', async (req, res) => {
  const jobId = parse(z.coerce.number().int().positive(), req.params.id);
  const job = await findImportJob(jobId);
  if (!job) throw notFound('작업을 찾을 수 없습니다.');
  res.json({
    id: job.sync_job_id,
    status: job.status,
    itemsTotal: job.items_total,
    itemsDone: job.items_done,
    errorMessage: job.error_message,
  });
});
