import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { conflict, notFound } from '../lib/errors.js';
import { review as formatReview, trackSummary } from '../lib/format.js';
import {
  findTrackDetail, findTrackExtraMeta, listTrackArtists, listTrackGenres, ratingDistribution,
} from '../db/tracks.js';
import {
  countTrackReviews, findReview, findUserReviewForTrack, insertReview, listTrackReviews,
} from '../db/reviews.js';

export const tracksRouter = Router();

const idParam = z.coerce.number().int().positive();
export const ratingSchema = z.number().int('평점은 정수여야 합니다.').min(1, '평점은 1~10입니다.').max(10, '평점은 1~10입니다.');
export const bodySchema = z.string().trim().max(5000, '리뷰는 5000자 이하여야 합니다.')
  .transform((s) => (s === '' ? null : s));

tracksRouter.get('/tracks/:id', async (req, res) => {
  const trackId = parse(idParam, req.params.id);
  const row = await findTrackDetail(trackId);
  if (!row) throw notFound('곡을 찾을 수 없습니다.');
  const [extra, artists, genres, distribution, mine] = await Promise.all([
    findTrackExtraMeta(trackId),
    listTrackArtists(trackId),
    listTrackGenres(trackId),
    ratingDistribution(trackId),
    req.user ? findUserReviewForTrack(trackId, req.user.user_id) : null,
  ]);
  const albumTrackCount = extra?.album_track_count ? Number(extra.album_track_count) : null;
  res.json({
    track: {
      ...trackSummary(row),
      isrc: row.isrc,
      durationMs: row.duration_ms,
      trackNo: extra?.track_no ?? null,
      source: extra?.source ?? row.source ?? 'musicbrainz',
      releaseDate: row.release_date ?? extra?.album_release_date ?? null,
      album: row.album_id
        ? {
          id: row.album_id,
          title: row.album_title,
          titleKo: row.album_title_ko,
          coverUrl: row.cover_url,
          coverSource: row.cover_source,
          albumType: extra?.album_type ?? null,
          releaseDate: extra?.album_release_date ?? null,
          trackCount: albumTrackCount,
        }
        : null,
      artists: artists.map((a) => ({
        id: a.artist_id,
        name: a.name,
        nameKo: a.name_ko ?? null,
        role: a.role,
        country: a.country ?? null,
      })),
      genres: genres.map((g) => ({ id: g.genre_id, name: g.name, slug: g.slug })),
      ratingDistribution: distribution,
      myReview: mine ? formatReview(mine, req.user.user_id) : null,
    },
  });
});

tracksRouter.get('/tracks/:id/reviews', async (req, res) => {
  const trackId = parse(idParam, req.params.id);
  const q = parse(z.object({
    sort: z.enum(['latest', 'helpful']).default('latest'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  }), req.query);
  const viewerId = req.user?.user_id ?? null;
  const [rows, total] = await Promise.all([
    listTrackReviews(trackId, { sort: q.sort, limit: q.pageSize, offset: (q.page - 1) * q.pageSize, viewerId }),
    countTrackReviews(trackId),
  ]);
  res.json({ reviews: rows.map((r) => formatReview(r, viewerId)), page: q.page, pageSize: q.pageSize, total });
});

tracksRouter.post('/tracks/:id/reviews', requireAuth, async (req, res) => {
  const trackId = parse(idParam, req.params.id);
  const input = parse(z.object({ rating: ratingSchema, body: bodySchema.nullish() }), req.body);
  let reviewId;
  try {
    reviewId = await insertReview({ userId: req.user.user_id, trackId, rating: input.rating, body: input.body ?? null });
  } catch (err) {
    // 1인 1곡 1리뷰는 UNIQUE(user_id, track_id), 없는 곡은 FK가 막는다
    if (err.errno === 1062) throw conflict('already_reviewed', '이미 이 곡에 리뷰를 남겼습니다.');
    if (err.errno === 1452) throw notFound('곡을 찾을 수 없습니다.');
    throw err;
  }
  const created = await findReview(reviewId, req.user.user_id);
  res.status(201).json({ review: formatReview(created, req.user.user_id) });
});
