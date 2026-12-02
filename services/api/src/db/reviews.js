import { pool } from './pool.js';

// 리뷰 + 작성자 + 로그인 사용자의 좋아요 여부. viewerId 가 없으면 0(존재하지 않는 회원)으로 비교한다
const REVIEW_SELECT = `
  SELECT r.review_id, r.track_id, r.rating, r.body, r.like_count, r.created_at, r.updated_at,
         u.user_id, u.nickname,
         EXISTS (SELECT 1 FROM review_likes l WHERE l.review_id = r.review_id AND l.user_id = ?) AS liked_by_me
    FROM reviews r
    JOIN users u ON u.user_id = r.user_id`;

// 정렬은 화이트리스트로만 고른다(AGENTS 5-1)
const SORTS = {
  latest: 'r.created_at DESC, r.review_id DESC',
  helpful: 'r.like_count DESC, r.created_at DESC, r.review_id DESC',
};

export async function listTrackReviews(trackId, { sort, limit, offset, viewerId }) {
  const orderBy = SORTS[sort] ?? SORTS.latest;
  const [rows] = await pool.query(
    `${REVIEW_SELECT} WHERE r.track_id = ? ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    [viewerId ?? 0, trackId, limit, offset],
  );
  return rows;
}

// 곡의 리뷰 수는 트리거가 유지하는 track_stats 에서 읽는다
export async function countTrackReviews(trackId) {
  const [rows] = await pool.query('SELECT review_count FROM track_stats WHERE track_id = ?', [trackId]);
  return rows[0]?.review_count ?? 0;
}

export async function findReview(reviewId, viewerId) {
  const [rows] = await pool.query(`${REVIEW_SELECT} WHERE r.review_id = ?`, [viewerId ?? 0, reviewId]);
  return rows[0] ?? null;
}

export async function findUserReviewForTrack(trackId, userId) {
  const [rows] = await pool.query(`${REVIEW_SELECT} WHERE r.track_id = ? AND r.user_id = ?`, [userId, trackId, userId]);
  return rows[0] ?? null;
}

export async function listUserReviews(userId) {
  const [rows] = await pool.query(
    `SELECT r.review_id, r.track_id, r.rating, r.body, r.like_count, r.created_at, r.updated_at,
            u.user_id, u.nickname, 0 AS liked_by_me,
            v.title, v.title_ko, v.artist_names, v.cover_url,
            v.preview_url, v.preview_source, v.itunes_track_url
       FROM reviews r
       JOIN users u ON u.user_id = r.user_id
       JOIN v_track_detail v ON v.track_id = r.track_id
      WHERE r.user_id = ?
      ORDER BY r.created_at DESC, r.review_id DESC
      LIMIT 200`,
    [userId],
  );
  return rows;
}

// 평균·건수 갱신과 이력 기록은 트리거가 한다. 앱은 리뷰 행만 쓴다(AGENTS 5-4)
export async function insertReview({ userId, trackId, rating, body }) {
  const [result] = await pool.query(
    'INSERT INTO reviews (user_id, track_id, rating, body) VALUES (?, ?, ?, ?)',
    [userId, trackId, rating, body ?? null],
  );
  return result.insertId;
}

// 바꿀 컬럼은 rating, body 로만 제한한다(DB 권한도 이 두 컬럼만 허용)
export async function updateReview(reviewId, userId, changes) {
  const sets = [];
  const params = [];
  if ('rating' in changes) { sets.push('rating = ?'); params.push(changes.rating); }
  if ('body' in changes) { sets.push('body = ?'); params.push(changes.body); }
  if (sets.length === 0) return;
  await pool.query(`UPDATE reviews SET ${sets.join(', ')} WHERE review_id = ? AND user_id = ?`, [...params, reviewId, userId]);
}

export async function deleteReview(reviewId, userId) {
  await pool.query('DELETE FROM reviews WHERE review_id = ? AND user_id = ?', [reviewId, userId]);
}

export async function findReviewOwner(reviewId) {
  const [rows] = await pool.query('SELECT user_id FROM reviews WHERE review_id = ?', [reviewId]);
  return rows[0]?.user_id ?? null;
}

// 본인 리뷰 좋아요 금지와 like_count 갱신은 트리거가 처리한다
export async function insertLike(userId, reviewId) {
  await pool.query('INSERT INTO review_likes (user_id, review_id) VALUES (?, ?)', [userId, reviewId]);
}

export async function deleteLike(userId, reviewId) {
  await pool.query('DELETE FROM review_likes WHERE user_id = ? AND review_id = ?', [userId, reviewId]);
}
