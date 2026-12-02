import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api, ApiRequestError, isAbort } from '../api';
import { useAuth } from '../auth';
import { usePageWash } from '../components/Ambient';
import Cover from '../components/Cover';
import ErrorBox from '../components/ErrorBox';
import PreviewButton from '../components/PreviewButton';
import Glass from '../components/Glass';
import ReviewItem from '../components/ReviewItem';
import Skeleton from '../components/Skeleton';
import { displayTitle } from '../format';
import { usePalette } from '../lib/usePalette';
import type { MyReview } from '../types';

type State =
  | { kind: 'loading' }
  | { kind: 'ok'; reviews: MyReview[] }
  | { kind: 'unauthorized' }
  | { kind: 'error'; error: unknown };

export default function MyReviewsPage() {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    // 로그인 확인이 끝나기 전에는 요청하지 않는다(401 로 잘못 리다이렉트되는 것 방지)
    if (authLoading) return;
    const ac = new AbortController();
    setState({ kind: 'loading' });
    api
      .myReviews(ac.signal)
      .then((r) => setState({ kind: 'ok', reviews: r.reviews }))
      .catch((e: unknown) => {
        if (isAbort(e)) return;
        if (e instanceof ApiRequestError && e.status === 401) setState({ kind: 'unauthorized' });
        else setState({ kind: 'error', error: e });
      });
    return () => ac.abort();
  }, [authLoading, userId]);

  const first = state.kind === 'ok' ? state.reviews[0] : undefined;
  const palette = usePalette(
    first?.track.coverUrl ?? null,
    first ? `${first.track.title} ${first.track.artistNames ?? ''}` : '내 리뷰',
  );
  usePageWash(palette);

  if (state.kind === 'unauthorized') return <Navigate to="/login" replace state={{ from: '/me' }} />;
  if (state.kind === 'loading') return <Skeleton rows={4} />;
  if (state.kind === 'error') return <ErrorBox error={state.error} />;

  return (
    <section className="stack">
      <header>
        <p className="eyebrow">{state.reviews.length}건</p>
        <h1 className="display display-sm">내 리뷰</h1>
      </header>
      {state.reviews.length === 0 ? (
        <Glass as="section" className="empty">
          <p>아직 작성한 리뷰가 없습니다.</p>
          <p>
            <Link to="/">차트에서 곡 찾아보기</Link>
          </p>
        </Glass>
      ) : (
        <div className="review-list rise">
          {state.reviews.map((r) => {
            const t = displayTitle(r.track);
            return (
              <ReviewItem
                key={r.id}
                review={r}
                header={
                  <div className="review-track-head">
                    <Link to={`/tracks/${r.track.id}`} className="review-track">
                      <Cover url={r.track.coverUrl} alt={t.main} size={40} />
                      <span>
                        <span className="track-link">{t.main}</span>
                        <span className="artist"> · {r.track.artistNames ?? '아티스트 정보 없음'}</span>
                      </span>
                    </Link>
                    <PreviewButton track={r.track} />
                  </div>
                }
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
