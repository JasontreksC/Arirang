import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiRequestError, isAbort } from '../api';
import { useAuth } from '../auth';
import { usePageWash } from '../components/Ambient';
import Cover from '../components/Cover';
import ErrorBox from '../components/ErrorBox';
import Glass from '../components/Glass';
import MyReviewEditor from '../components/MyReviewEditor';
import TrackPreviewCard from '../components/TrackPreviewCard';
import RatingDistribution from '../components/RatingDistribution';
import StarRating from '../components/StarRating';
import ReviewList from '../components/ReviewList';
import Skeleton from '../components/Skeleton';
import { displayTitle, formatDuration, formatStarScore } from '../format';
import { usePalette } from '../lib/usePalette';
import type { AlbumType, CoverSource, TrackDetail, TrackSource } from '../types';

const COVER_SOURCE: Record<CoverSource, string> = {
  caa: 'Cover Art Archive',
  itunes: 'iTunes',
  manual: '직접 등록',
};

const ALBUM_TYPE: Record<AlbumType, string> = {
  album: '정규 앨범',
  single: '싱글',
  ep: 'EP',
  broadcast: '방송',
  other: '기타',
};

const TRACK_SOURCE: Record<TrackSource, string> = {
  musicbrainz: 'MusicBrainz',
  itunes: 'iTunes',
  manual: '직접 등록',
};

function creditName(person: { name: string; nameKo: string | null }) {
  return displayTitle({ title: person.name, titleKo: person.nameKo }).main;
}

function searchHref(query: string) {
  return `/search?q=${encodeURIComponent(query)}`;
}

function trackMakeup(trackNo: number | null, trackCount: number | null) {
  if (trackNo != null && trackCount != null) return `${trackNo} / ${trackCount}번 트랙`;
  if (trackCount != null) return `총 ${trackCount}곡 수록`;
  if (trackNo != null) return `${trackNo}번 트랙`;
  return null;
}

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

function ScoreSummary({
  avg,
  count,
  open,
  panelId,
  onToggle,
  distribution,
}: {
  avg: number | null;
  count: number;
  open: boolean;
  panelId: string;
  onToggle: () => void;
  distribution: TrackDetail['ratingDistribution'];
}) {
  const text = formatStarScore(avg);
  const empty = text === '-';
  return (
    <div className="score-block">
      <div className="score-row">
        <StarRating value10={avg} size="lg" />
        <p className="score-figure">
          <span className="score-num">{empty ? '–' : text}</span>
          {empty ? (
            <span className="score-empty-note">아직 평점 없음</span>
          ) : (
            <span className="score-denom">/ 5.0</span>
          )}
        </p>
        <span className="score-count">리뷰 {count}</span>
      </div>
      <button
        type="button"
        className={open ? 'dist-toggle is-open' : 'dist-toggle'}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="dist-plus" aria-hidden="true">
          +
        </span>
        {open ? '점수 분포 닫기' : '점수 분포'}
      </button>
      <div id={panelId} className={open ? 'dist-collapse is-open' : 'dist-collapse'} inert={open ? undefined : true}>
        <div className="dist-collapse-inner">
          <div className="dist-panel">
            <RatingDistribution data={distribution} />
          </div>
        </div>
      </div>
    </div>
  );
}

function TrackView({ id }: { id: number }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const distId = useId();
  const [distOpen, setDistOpen] = useState(false);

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
  const albumTitle = album ? displayTitle(album) : track.albumTitle ? { main: track.albumTitle, sub: null } : null;
  const duration = formatDuration(track.durationMs);
  const mains = track.artists.filter((a) => a.role !== 'featured');
  const featured = track.artists.filter((a) => a.role === 'featured');
  const primary = mains[0] ?? track.artists[0];
  const primaryName = primary ? creditName(primary) : track.artistNames;
  const makeup = trackMakeup(track.trackNo, album?.trackCount ?? null);
  const genreNames = track.genres.map((g) => g.name);
  const sourceBits = [
    TRACK_SOURCE[track.source] ?? track.source,
    album?.coverSource ? `커버 ${COVER_SOURCE[album.coverSource]}` : null,
    track.previewUrl ? '미리듣기 지원' : '미리듣기 없음',
  ].filter((part): part is string => part !== null);

  return (
    <div className="track-page rise">
      <section className="track-hero">
        <Cover url={coverUrl} alt={t.main} size={300} eager />
        <div className="track-meta">
          <div className="track-badges">
            <span className="track-badge is-accent">{album?.albumType ? ALBUM_TYPE[album.albumType] : '트랙'}</span>
            {genreNames.slice(0, 4).map((name) => (
              <span key={name} className="track-badge">
                {name}
              </span>
            ))}
            {track.trackNo != null && <span className="track-badge">Track {track.trackNo}</span>}
          </div>
          <h1 className="display">{t.main}</h1>
          {t.sub && <p className="subtitle">{t.sub}</p>}
          {track.artists.length > 0 ? (
            <div className="track-credits">
              {mains.map((artist) => (
                <Link key={artist.id} className="credit-chip" to={searchHref(creditName(artist))}>
                  {creditName(artist)}
                </Link>
              ))}
              {featured.length > 0 && <span className="credit-role">Feat.</span>}
              {featured.map((artist) => (
                <Link key={artist.id} className="credit-chip" to={searchHref(creditName(artist))}>
                  {creditName(artist)}
                </Link>
              ))}
            </div>
          ) : (
            <p className="artist">{track.artistNames ?? '아티스트 정보 없음'}</p>
          )}
          <dl className="track-info-grid">
            <div className="info-tile">
              <dt>앨범</dt>
              <dd>
                {albumTitle ? (
                  <Link to={searchHref(albumTitle.main)}>{albumTitle.main}</Link>
                ) : (
                  '정보 없음'
                )}
                {album?.albumType && <span className="info-sub">{ALBUM_TYPE[album.albumType]}</span>}
              </dd>
            </div>
            <div className="info-tile">
              <dt>발매일</dt>
              <dd>{track.releaseDate ?? '정보 없음'}</dd>
            </div>
            <div className="info-tile">
              <dt>재생 시간</dt>
              <dd>{duration ?? '정보 없음'}</dd>
            </div>
            {makeup && (
              <div className="info-tile">
                <dt>트랙 구성</dt>
                <dd>{makeup}</dd>
              </div>
            )}
            {genreNames.length > 0 && (
              <div className="info-tile">
                <dt>장르</dt>
                <dd>{genreNames.join(', ')}</dd>
              </div>
            )}
            {track.isrc && (
              <div className="info-tile is-code">
                <dt>ISRC</dt>
                <dd>{track.isrc}</dd>
              </div>
            )}
            <div className="info-tile">
              <dt>메타데이터 출처</dt>
              <dd>{sourceBits.join(' · ')}</dd>
            </div>
          </dl>
          <div className="track-hero-actions">
            {primaryName && (
              <Link className="hero-action" to={searchHref(primaryName)}>
                {primaryName} 곡 더보기 →
              </Link>
            )}
            {track.itunesTrackUrl && (
              <a className="hero-action" href={track.itunesTrackUrl} target="_blank" rel="noopener noreferrer">
                Apple Music <span aria-hidden="true">↗</span>
                <span className="sr-only"> (새 창)</span>
              </a>
            )}
          </div>
        </div>
      </section>

      <TrackPreviewCard
        track={{
          id: track.id,
          title: track.title,
          titleKo: track.titleKo,
          artistNames: track.artistNames,
          albumTitle: track.album?.title ?? track.albumTitle,
          coverUrl,
          previewUrl: track.previewUrl,
          itunesTrackUrl: track.itunesTrackUrl,
        }}
      />

      <Glass as="section" className="score-section">
        <p className="eyebrow">평점</p>
        <ScoreSummary
          avg={track.avgRating}
          count={track.reviewCount}
          open={distOpen}
          panelId={distId}
          onToggle={() => setDistOpen((open) => !open)}
          distribution={track.ratingDistribution}
        />
      </Glass>

      <MyReviewEditor trackId={track.id} myReview={track.myReview} onChanged={onReviewChanged} />

      <ReviewList trackId={track.id} reloadKey={reloadKey} />
    </div>
  );
}
