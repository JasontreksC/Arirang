import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiRequestError, isAbort } from '../api';
import { useAuth } from '../auth';
import { usePageWash } from '../components/Ambient';
import Cover from '../components/Cover';
import ErrorBox from '../components/ErrorBox';
import Glass from '../components/Glass';
import MyReviewEditor from '../components/MyReviewEditor';
import Rating from '../components/Rating';
import RatingDistribution from '../components/RatingDistribution';
import ReviewList from '../components/ReviewList';
import Skeleton from '../components/Skeleton';
import { displayTitle, formatDuration } from '../format';
import { usePalette } from '../lib/usePalette';
import type { CoverSource, TrackDetail } from '../types';

const COVER_SOURCE: Record<CoverSource, string> = {
  caa: 'Cover Art Archive',
  itunes: 'iTunes',
  manual: '직접 등록',
};

type State = { kind: 'loading' } | { kind: 'ok'; track: TrackDetail } | { kind: 'notfound' } | { kind: 'error'; error: unknown };

export default function TrackPage() {
  const { id: idParam } = useParams();
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) return <MissingTrack />;
  // 곡이 바뀌면 편집 상태·정렬 등 하위 상태를 모두 초기화하도록 key 로 다시 마운트한다
  return <TrackView key={id} id={id} />;
}

function MissingTrack() {
  const palette = usePalette(null, '없는 곡');
  usePageWash(palette);
  return <TrackNotFound />;
}

function TrackNotFound() {
  return (
    <Glass as="section" className="empty">
      <h2 className="display-sm">곡을 찾을 수 없습니다</h2>
      <p>
        <Link to="/">차트로 돌아가기</Link>
      </p>
    </Glass>
  );
}

function TrackView({ id }: { id: number }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [state, setState] = useState<State>({ kind: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  // myReview 는 로그인 사용자에 따라 달라지므로 사용자가 바뀌면 다시 불러온다
  useEffect(() => {
    const ac = new AbortController();
    api
      .track(id, ac.signal)
      .then((r) => setState({ kind: 'ok', track: r.track }))
      .catch((e: unknown) => {
        if (isAbort(e)) return;
        if (e instanceof ApiRequestError && e.status === 404) setState({ kind: 'notfound' });
        else setState({ kind: 'error', error: e });
      });
    return () => ac.abort();
  }, [id, reloadKey, userId]);

  // 리뷰 변경 후: 평균·분포는 DB 트리거가 갱신했으므로 곡과 리뷰 목록을 다시 읽는다
  const onReviewChanged = useCallback(() => setReloadKey((k) => k + 1), []);

  const loaded = state.kind === 'ok' ? state.track : null;
  const coverUrl = loaded ? (loaded.coverUrl ?? loaded.album?.coverUrl ?? null) : null;
  const seed = loaded
    ? `${loaded.title} ${loaded.artistNames ?? ''} ${loaded.album?.title ?? loaded.albumTitle ?? ''}`
    : `track-${id}`;
  const palette = usePalette(coverUrl, seed);
  usePageWash(palette);

  if (state.kind === 'notfound') return <TrackNotFound />;
  if (state.kind === 'loading') return <Skeleton variant="hero" />;
  if (state.kind === 'error') return <ErrorBox error={state.error} />;

  const track = state.track;

  const t = displayTitle(track);
  const album = track.album;
  const albumTitle = album ? displayTitle(album) : null;
  const duration = formatDuration(track.durationMs);

  return (
    <div className="track-page rise">
      <section className="track-hero">
        <Cover url={coverUrl} alt={t.main} size={300} eager />
        <div className="track-meta">
          <h1 className="display">{t.main}</h1>
          {t.sub && <p className="subtitle">{t.sub}</p>}
          <p className="artist">{track.artistNames ?? '아티스트 정보 없음'}</p>
          <dl className="meta-list">
            {albumTitle && (
              <>
                <dt>앨범</dt>
                <dd>
                  {albumTitle.main}
                  {albumTitle.sub && <span className="muted"> ({albumTitle.sub})</span>}
                </dd>
              </>
            )}
            {!album && track.albumTitle && (
              <>
                <dt>앨범</dt>
                <dd>{track.albumTitle}</dd>
              </>
            )}
            {track.releaseDate && (
              <>
                <dt>발매일</dt>
                <dd>{track.releaseDate}</dd>
              </>
            )}
            {duration && (
              <>
                <dt>재생 시간</dt>
                <dd>{duration}</dd>
              </>
            )}
            {album?.coverSource && (
              <>
                <dt>커버 출처</dt>
                <dd>{COVER_SOURCE[album.coverSource]}</dd>
              </>
            )}
          </dl>
          <p className="avg">
            <Rating value={track.avgRating} size="lg" />
            <span className="muted">리뷰 {track.reviewCount}</span>
          </p>
        </div>
      </section>

      <Glass as="section">
        <RatingDistribution data={track.ratingDistribution} />
      </Glass>

      <MyReviewEditor trackId={track.id} myReview={track.myReview} onChanged={onReviewChanged} />

      <ReviewList trackId={track.id} reloadKey={reloadKey} />
    </div>
  );
}
