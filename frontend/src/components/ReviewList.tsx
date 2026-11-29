import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, ApiRequestError, isAbort } from '../api';
import { useAuth } from '../auth';
import type { Review, ReviewSort } from '../types';
import ErrorBox from './ErrorBox';
import ReviewItem from './ReviewItem';

const PAGE_SIZE = 20;

type Props = {
  trackId: number;
  // 값이 바뀌면 1페이지부터 다시 불러온다(내 리뷰 작성·수정·삭제 후)
  reloadKey: number;
};

export default function ReviewList({ trackId, reloadKey }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sort, setSort] = useState<ReviewSort>('latest');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [likeBusy, setLikeBusy] = useState<number | null>(null);
  const [likeError, setLikeError] = useState<unknown>(null);

  const userId = user?.id ?? null;

  // 정렬·곡·로그인 사용자가 바뀌면 처음부터(isMine/likedByMe 가 사용자별로 달라진다)
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    api
      .trackReviews(trackId, sort, 1, PAGE_SIZE, ac.signal)
      .then((r) => {
        setReviews(r.reviews);
        setPage(r.page);
        setTotal(r.total);
      })
      .catch((e: unknown) => {
        if (!isAbort(e)) setError(e);
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [trackId, sort, reloadKey, userId]);

  const loadMore = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.trackReviews(trackId, sort, page + 1, PAGE_SIZE);
      // 페이지 사이에 새 리뷰가 생기면 경계에서 중복될 수 있어 id 로 거른다
      setReviews((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...r.reviews.filter((x) => !seen.has(x.id))];
      });
      setPage(r.page);
      setTotal(r.total);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };

  const onToggleLike = async (review: Review) => {
    if (!user) {
      navigate('/login', { state: { from: location.pathname + location.search } });
      return;
    }
    setLikeBusy(review.id);
    setLikeError(null);
    const liking = !review.likedByMe;
    try {
      if (liking) await api.likeReview(review.id);
      else await api.unlikeReview(review.id);
      // 204 만 오므로 화면 값은 직접 반영한다(이미 눌렀어도 204 라 상태 기준으로 계산)
      setReviews((prev) =>
        prev.map((r) =>
          r.id === review.id && r.likedByMe !== liking
            ? { ...r, likedByMe: liking, likeCount: Math.max(0, r.likeCount + (liking ? 1 : -1)) }
            : r,
        ),
      );
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) {
        navigate('/login', { state: { from: location.pathname + location.search } });
        return;
      }
      setLikeError(e);
    } finally {
      setLikeBusy(null);
    }
  };

  const hasMore = reviews.length < total;

  return (
    <section className="reviews">
      <div className="reviews-head">
        <h2>리뷰 {total}건</h2>
        <div className="tabs small" role="group" aria-label="정렬">
          <button
            type="button"
            className={sort === 'latest' ? 'tab active' : 'tab'}
            aria-pressed={sort === 'latest'}
            onClick={() => setSort('latest')}
          >
            최신순
          </button>
          <button
            type="button"
            className={sort === 'helpful' ? 'tab active' : 'tab'}
            aria-pressed={sort === 'helpful'}
            onClick={() => setSort('helpful')}
          >
            도움순
          </button>
        </div>
      </div>
      <ErrorBox error={likeError} />
      {!loading && !error && reviews.length === 0 && <p className="muted">아직 리뷰가 없습니다. 첫 리뷰를 남겨 보세요.</p>}
      <div className="review-list">
        {reviews.map((r) => (
          <ReviewItem key={r.id} review={r} onToggleLike={onToggleLike} likeBusy={likeBusy === r.id} />
        ))}
      </div>
      <ErrorBox error={error} />
      {loading && <p className="muted">불러오는 중…</p>}
      {!loading && hasMore && (
        <button type="button" className="more-button" onClick={loadMore}>
          더 보기
        </button>
      )}
    </section>
  );
}
