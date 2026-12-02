import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiRequestError, errorMessage, isAbort } from '../api';
import { useAuth } from '../auth';
import { usePageWash } from '../components/Ambient';
import Cover from '../components/Cover';
import ErrorBox from '../components/ErrorBox';
import PreviewButton from '../components/PreviewButton';
import Glass from '../components/Glass';
import Rating from '../components/Rating';
import Skeleton from '../components/Skeleton';
import { displayTitle, formatRating, formatRelease, periodLabel } from '../format';
import { usePalette } from '../lib/usePalette';
import { CHART_TYPES, type Chart, type ChartEntry, type ChartPeriod, type ChartType, type LatestEntry } from '../types';

const LABELS: Record<ChartType, string> = { daily: '일간', weekly: '주간', monthly: '월간' };
const LATEST_PAGE = 50;

function isChartType(v: string | undefined): v is ChartType {
  return v !== undefined && (CHART_TYPES as readonly string[]).includes(v);
}

type ChartState =
  | { kind: 'loading' }
  | { kind: 'ok'; chart: Chart }
  | { kind: 'empty' }
  | { kind: 'error'; error: unknown };

type LatestState =
  | { kind: 'loading' }
  | { kind: 'ok'; entries: LatestEntry[]; hasMore: boolean }
  | { kind: 'error'; error: unknown };

export default function ChartPage() {
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  // '/' 는 주간. latest 는 스냅숏이 아닌 발매일 목록이라 인기 탭과 갈라진다.
  const isLatest = params.chartType === 'latest';
  const chartType: ChartType | null =
    params.chartType === undefined ? 'weekly' : isLatest ? null : isChartType(params.chartType) ? params.chartType : null;
  const unknown = params.chartType !== undefined && !isLatest && chartType === null;
  const periodStart = searchParams.get('periodStart') ?? undefined;

  const [periods, setPeriods] = useState<ChartPeriod[]>([]);
  const [state, setState] = useState<ChartState>({ kind: 'loading' });
  const [latest, setLatest] = useState<LatestState>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  // 재집계 후 같은 URL 이어도 다시 불러오기 위한 갱신 토큰
  const [reloadKey, setReloadKey] = useState(0);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildMsg, setRebuildMsg] = useState<string | null>(null);
  const [rebuildErr, setRebuildErr] = useState<unknown>(null);

  useEffect(() => {
    if (!chartType) return;
    const ac = new AbortController();
    api
      .chartPeriods(chartType, ac.signal)
      .then((r) => setPeriods(r.periods))
      .catch((e: unknown) => {
        if (!isAbort(e)) setPeriods([]);
      });
    return () => ac.abort();
  }, [chartType, reloadKey]);

  useEffect(() => {
    if (!chartType) return;
    const ac = new AbortController();
    setState({ kind: 'loading' });
    api
      .chart(chartType, periodStart, ac.signal)
      .then((chart) => setState({ kind: 'ok', chart }))
      .catch((e: unknown) => {
        if (isAbort(e)) return;
        if (e instanceof ApiRequestError && e.status === 404) setState({ kind: 'empty' });
        else setState({ kind: 'error', error: e });
      });
    return () => ac.abort();
  }, [chartType, periodStart, reloadKey]);

  useEffect(() => {
    if (!isLatest) return;
    const ac = new AbortController();
    setLatest({ kind: 'loading' });
    setMoreError(null);
    api
      .latestChart(LATEST_PAGE, 0, ac.signal)
      .then((page) => setLatest({ kind: 'ok', entries: page.entries, hasMore: page.hasMore }))
      .catch((e: unknown) => {
        if (!isAbort(e)) setLatest({ kind: 'error', error: e });
      });
    return () => ac.abort();
  }, [isLatest]);

  // 기간·모드를 바꾸는 동안 로딩으로 비워도, 직전 1위 커버 색은 유지한다
  const held = useRef<{ url: string | null; seed: string }>({ url: null, seed: `chart-${chartType ?? 'latest'}` });
  if (isLatest && latest.kind === 'ok') {
    const top = latest.entries[0];
    held.current = {
      url: top?.track.coverUrl ?? null,
      seed: top ? `${top.track.title} ${top.track.artistNames ?? ''}` : 'chart-latest-empty',
    };
  } else if (!isLatest && state.kind === 'ok') {
    const top = state.chart.entries[0];
    held.current = {
      url: top?.track.coverUrl ?? null,
      seed: top ? `${top.track.title} ${top.track.artistNames ?? ''}` : `chart-${chartType}-empty`,
    };
  } else if (held.current.url === null) {
    held.current = { url: null, seed: isLatest ? 'chart-latest' : `chart-${chartType ?? 'none'}` };
  }
  const palette = usePalette(held.current.url, held.current.seed);
  usePageWash(palette);

  const onMore = async () => {
    if (latest.kind !== 'ok' || !latest.hasMore || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.latestChart(LATEST_PAGE, latest.entries.length);
      setLatest((cur) =>
        cur.kind === 'ok' ? { kind: 'ok', entries: [...cur.entries, ...page.entries], hasMore: page.hasMore } : cur,
      );
    } catch (e) {
      setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  };

  if (unknown || (!isLatest && !chartType)) {
    return (
      <Glass as="section" className="empty">
        <h2 className="display-sm">알 수 없는 차트입니다</h2>
        <p>
          <Link to="/charts/weekly">주간 차트 보기</Link>
        </p>
      </Glass>
    );
  }

  const onPeriodChange = (value: string) => {
    // 첫 항목(최신)은 periodStart 를 생략해 서버가 최신 스냅숏을 고르게 한다
    if (value) setSearchParams({ periodStart: value });
    else setSearchParams({});
  };

  const onRebuild = async () => {
    if (!chartType) return;
    setRebuilding(true);
    setRebuildMsg(null);
    setRebuildErr(null);
    try {
      const r = await api.rebuildChart(chartType);
      setRebuildMsg(`${periodLabel(r)} 기간을 다시 집계했습니다 (${r.entryCount}곡).`);
      setSearchParams({ periodStart: r.periodStart });
      setReloadKey((k) => k + 1);
    } catch (e) {
      setRebuildErr(e);
    } finally {
      setRebuilding(false);
    }
  };

  const shownPeriod = state.kind === 'ok' ? state.chart.periodStart : periodStart;
  // 최신 화면에서는 chartType 이 없다. 인기 세그먼트는 보던 종류, 없으면 주간으로 돌아간다.
  const activeType: ChartType = chartType ?? 'weekly';
  const popularHref = `/charts/${activeType}`;

  return (
    <section className="chart-page" aria-busy={isLatest ? latest.kind === 'loading' : state.kind === 'loading'}>
      <div className="chart-head">
        <div>
          <p className="eyebrow">{isLatest ? '발매' : 'TOP 100'}</p>
          <h1 className="display">{isLatest ? '최신' : LABELS[activeType]}</h1>
          {!isLatest && state.kind === 'ok' && <p className="lede">{periodLabel(state.chart)} 집계</p>}
        </div>
        <div className="tabs" role="tablist" aria-label="차트 기준">
          <NavLink to={popularHref} role="tab" aria-selected={!isLatest} className={!isLatest ? 'tab active' : 'tab'}>
            인기
          </NavLink>
          <NavLink to="/charts/latest" role="tab" aria-selected={isLatest} className={isLatest ? 'tab active' : 'tab'}>
            최신
          </NavLink>
        </div>
      </div>

      {!isLatest && (
        <>
          <div className="chart-controls">
            <div className="tabs" role="tablist" aria-label="차트 종류">
              {CHART_TYPES.map((t) => (
                <NavLink
                  key={t}
                  to={`/charts/${t}`}
                  role="tab"
                  aria-selected={t === activeType}
                  className={t === activeType ? 'tab active' : 'tab'}
                >
                  {LABELS[t]}
                </NavLink>
              ))}
            </div>
            {periods.length > 0 && (
              <label className="period-select">
                <span>기간</span>
                <select value={periodStart ?? ''} onChange={(e) => onPeriodChange(e.target.value)}>
                  <option value="">최신</option>
                  {periods.map((p) => (
                    <option key={p.periodStart} value={p.periodStart}>
                      {periodLabel(p)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {user?.role === 'admin' && (
              <button type="button" onClick={onRebuild} disabled={rebuilding}>
                {rebuilding ? '집계 중…' : '재집계'}
              </button>
            )}
          </div>
          {rebuildMsg && <p className="notice">{rebuildMsg}</p>}
          <ErrorBox error={rebuildErr} />

          {state.kind === 'loading' && <Skeleton rows={8} />}
          {state.kind === 'empty' && (
            <Glass as="section" className="empty">
              <h2 className="display-sm">아직 집계된 차트가 없습니다</h2>
              {shownPeriod && <p className="muted">{shownPeriod}</p>}
            </Glass>
          )}
          {state.kind === 'error' && (
            <Glass>
              <p className="bad">차트를 불러오지 못했습니다: {errorMessage(state.error)}</p>
            </Glass>
          )}
          {state.kind === 'ok' && (
            <>
              {state.chart.entries.length === 0 ? (
                <Glass as="section" className="empty">
                  <p>이 기간에는 차트에 오른 곡이 없습니다.</p>
                </Glass>
              ) : (
                <ol className="chart-list rise" key={`${activeType}-${state.chart.periodStart}`}>
                  {state.chart.entries.map((e) => (
                    <ChartRow key={e.track.id} entry={e} />
                  ))}
                </ol>
              )}
            </>
          )}
        </>
      )}

      {isLatest && (
        <>
          {latest.kind === 'loading' && <Skeleton rows={8} />}
          {latest.kind === 'error' && (
            <Glass>
              <p className="bad">최신 곡을 불러오지 못했습니다: {errorMessage(latest.error)}</p>
            </Glass>
          )}
          {latest.kind === 'ok' && latest.entries.length === 0 && (
            <Glass as="section" className="empty">
              <h2 className="display-sm">발매된 곡이 없습니다</h2>
            </Glass>
          )}
          {latest.kind === 'ok' && latest.entries.length > 0 && (
            <>
              <ol className="chart-list rise">
                {latest.entries.map((e, i) => (
                  <LatestRow key={e.track.id} entry={e} eager={i < 3} />
                ))}
              </ol>
              {latest.hasMore && (
                <button type="button" onClick={onMore} disabled={loadingMore}>
                  {loadingMore ? '불러오는 중…' : '더 보기'}
                </button>
              )}
              <ErrorBox error={moreError} />
            </>
          )}
        </>
      )}
    </section>
  );
}

function MovementBadge({ entry }: { entry: ChartEntry }) {
  const n = entry.rankChange === null ? null : Math.abs(entry.rankChange);
  switch (entry.movement) {
    case 'NEW':
      return <span className="move move-new">NEW</span>;
    case 'UP':
      return (
        <span className="move move-up" aria-label={`${n ?? ''}계단 상승`}>
          ▲{n ?? ''}
        </span>
      );
    case 'DOWN':
      return (
        <span className="move move-down" aria-label={`${n ?? ''}계단 하락`}>
          ▼{n ?? ''}
        </span>
      );
    case 'SAME':
      return (
        <span className="move move-same" aria-label="변동 없음">
          –
        </span>
      );
  }
}

function ChartRow({ entry }: { entry: ChartEntry }) {
  const t = displayTitle(entry.track);
  return (
    <li className="chart-row">
      <div className="chart-rank">
        <span className="rank-num">{entry.rank}</span>
        <MovementBadge entry={entry} />
      </div>
      <div className="cover-action">
        <Link to={`/tracks/${entry.track.id}`} className="chart-cover" aria-label={t.main}>
          <Cover url={entry.track.coverUrl} alt="" size={64} eager={entry.rank <= 3} />
        </Link>
        <PreviewButton track={entry.track} />
      </div>
      <div className="chart-info">
        <Link to={`/tracks/${entry.track.id}`} className="track-link">
          {t.main}
        </Link>
        {t.sub && <div className="subtitle">{t.sub}</div>}
        <div className="artist">{entry.track.artistNames ?? '아티스트 정보 없음'}</div>
      </div>
      <div className="chart-stats">
        <span className="stat" title="기간 평균 평점">
          <Rating value={entry.avgRating} size="sm" compact />
          <span className="stat-label">평점</span>
        </span>
        <span className="stat" title="기간 리뷰 수">
          <span className="stat-num">{entry.reviewCount}</span>
          <span className="stat-label">리뷰</span>
        </span>
        <span className="stat" title="베이지안 점수">
          <span className="stat-num">{formatRating(entry.score, 2)}</span>
          <span className="stat-label">점수</span>
        </span>
      </div>
    </li>
  );
}

function LatestRow({ entry, eager }: { entry: LatestEntry; eager: boolean }) {
  const t = displayTitle(entry.track);
  return (
    <li className="chart-row is-latest">
      <div className="chart-rank">
        <time className="release-label" dateTime={entry.releaseDate} title={entry.releaseDate}>
          {formatRelease(entry.releaseDate)}
        </time>
      </div>
      <div className="cover-action">
        <Link to={`/tracks/${entry.track.id}`} className="chart-cover" aria-label={t.main}>
          <Cover url={entry.track.coverUrl} alt="" size={64} eager={eager} />
        </Link>
        <PreviewButton track={entry.track} />
      </div>
      <div className="chart-info">
        <Link to={`/tracks/${entry.track.id}`} className="track-link">
          {t.main}
        </Link>
        {t.sub && <div className="subtitle">{t.sub}</div>}
        <div className="artist">{entry.track.artistNames ?? '아티스트 정보 없음'}</div>
      </div>
      <div className="chart-stats">
        <span className="stat" title="누적 평균 평점">
          <Rating value={entry.track.avgRating} size="sm" compact />
          <span className="stat-label">평점</span>
        </span>
        <span className="stat" title="누적 리뷰 수">
          <span className="stat-num">{entry.track.reviewCount}</span>
          <span className="stat-label">리뷰</span>
        </span>
      </div>
    </li>
  );
}
