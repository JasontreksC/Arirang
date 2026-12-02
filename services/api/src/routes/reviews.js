import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { forbidden, notFound } from '../lib/errors.js';
import { review as formatReview } from '../lib/format.js';
import { bodySchema, ratingSchema } from './tracks.js';
import {
  deleteLike, deleteReview, findReview, findReviewOwner, insertLike, listUserReviews, updateReview,
} from '../db/reviews.js';

export const reviewsRouter = Router();

const idParam = z.coerce.number().int().positive();

// 본인 리뷰인지 확인. 없으면 404, 남의 것이면 403
async function assertOwner(reviewId, userId) {
  const owner = await findReviewOwner(reviewId);
  if (owner === null) throw notFound('리뷰를 찾을 수 없습니다.');
  if (owner !== userId) throw forbidden('본인 리뷰만 수정·삭제할 수 있습니다.');
}

reviewsRouter.patch('/reviews/:id', requireAuth, async (req, res) => {
  const reviewId = parse(idParam, req.params.id);
  const changes = parse(z.object({ rating: ratingSchema.optional(), body: bodySchema.nullable().optional() }).strict(), req.body);
  await assertOwner(reviewId, req.user.user_id);
  // 평균 재계산과 수정 이력(review_audit)은 트리거가 처리한다
  await updateReview(reviewId, req.user.user_id, changes);
  const updated = await findReview(reviewId, req.user.user_id);
  res.json({ review: formatReview(updated, req.user.user_id) });
});

reviewsRouter.delete('/reviews/:id', requireAuth, async (req, res) => {
  const reviewId = parse(idParam, req.params.id);
  await assertOwner(reviewId, req.user.user_id);
  await deleteReview(reviewId, req.user.user_id);
  res.status(204).end();
});

reviewsRouter.post('/reviews/:id/like', requireAuth, async (req, res) => {
  const reviewId = parse(idParam, req.params.id);
  try {
    await insertLike(req.user.user_id, reviewId);
  } catch (err) {
    if (err.errno === 1062) return res.status(204).end(); // 이미 누른 좋아요
    if (err.errno === 1452) throw notFound('리뷰를 찾을 수 없습니다.');
    throw err; // 1644(본인 리뷰) 는 오류 미들웨어가 400 rule_violation 으로 바꾼다
  }
  res.status(204).end();
});

reviewsRouter.delete('/reviews/:id/like', requireAuth, async (req, res) => {
  const reviewId = parse(idParam, req.params.id);
  await deleteLike(req.user.user_id, reviewId);
  res.status(204).end();
});

reviewsRouter.get('/me/reviews', requireAuth, async (req, res) => {
  const rows = await listUserReviews(req.user.user_id);
  res.json({
    reviews: rows.map((r) => ({
      ...formatReview(r, req.user.user_id),
      track: {
        id: r.track_id,
        title: r.title,
        titleKo: r.title_ko,
        artistNames: r.artist_names,
        coverUrl: r.cover_url,
        previewUrl: r.preview_url ?? null,
        previewSource: r.preview_source ?? null,
        itunesTrackUrl: r.itunes_track_url ?? null,
      },
    })),
  });
});
