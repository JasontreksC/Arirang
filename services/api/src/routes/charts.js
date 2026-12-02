import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { notFound } from '../lib/errors.js';
import { findSnapshot, listEntries, listPeriods } from '../db/charts.js';
import { listLatestTracks } from '../db/latest.js';

export const chartsRouter = Router();

export const chartType = z.enum(['daily', 'weekly', 'monthly'], { error: '차트 유형은 daily, weekly, monthly 중 하나여야 합니다.' });
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '날짜는 YYYY-MM-DD 형식이어야 합니다.');

const latestQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(10_000).optional(),
});

// /charts/:chartType 보다 먼저 둔다. 'latest' 는 스냅숏 유형이 아니다.
chartsRouter.get('/charts/latest', async (req, res) => {
  const q = parse(latestQuery, req.query);
  const limit = q.limit ?? 50;
  const offset = q.offset ?? 0;
  const { rows, hasMore } = await listLatestTracks(limit, offset);
  res.json({
    limit,
    offset,
    hasMore,
    entries: rows.map((e) => ({
      releaseDate: e.release_date,
      track: {
        id: e.track_id,
        title: e.title,
        titleKo: e.title_ko,
        artistNames: e.artist_names,
        albumId: e.album_id,
        albumTitle: e.album_title,
        coverUrl: e.cover_url,
        previewUrl: e.preview_url ?? null,
        previewSource: e.preview_source ?? null,
        itunesTrackUrl: e.itunes_track_url ?? null,
        reviewCount: e.review_count,
        avgRating: e.avg_rating,
      },
    })),
  });
});

chartsRouter.get('/charts/:chartType', async (req, res) => {
  const type = parse(chartType, req.params.chartType);
  const { periodStart } = parse(z.object({ periodStart: dateString.optional() }), req.query);
  const snapshot = await findSnapshot(type, periodStart);
  if (!snapshot) throw notFound('아직 집계된 차트가 없습니다.');
  const entries = await listEntries(snapshot.snapshot_id);
  res.json({
    chartType: snapshot.chart_type,
    periodStart: snapshot.period_start,
    periodEnd: snapshot.period_end,
    entries: entries.map((e) => ({
      rank: e.rank_no,
      prevRank: e.prev_rank,
      movement: e.movement,
      rankChange: e.rank_change,
      score: e.score,
      avgRating: e.avg_rating,
      reviewCount: e.review_count,
      track: {
        id: e.track_id,
        title: e.title,
        titleKo: e.title_ko,
        artistNames: e.artist_names,
        albumTitle: e.album_title,
        coverUrl: e.cover_url,
        previewUrl: e.preview_url ?? null,
        previewSource: e.preview_source ?? null,
        itunesTrackUrl: e.itunes_track_url ?? null,
      },
    })),
  });
});

chartsRouter.get('/charts/:chartType/periods', async (req, res) => {
  const type = parse(chartType, req.params.chartType);
  const rows = await listPeriods(type);
  res.json({ periods: rows.map((r) => ({ periodStart: r.period_start, periodEnd: r.period_end })) });
});
