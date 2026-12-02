import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, isAbort } from '../api';
import { usePageWash } from '../components/Ambient';
import Cover from '../components/Cover';
import ErrorBox from '../components/ErrorBox';
import PreviewButton from '../components/PreviewButton';
import Glass from '../components/Glass';
import Rating from '../components/Rating';
import Skeleton from '../components/Skeleton';
import { displayTitle } from '../format';
import { usePalette } from '../lib/usePalette';
import type { ImportJob, JobStatus, SearchResult, TrackSummary } from '../types';

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 60_000;

function isDone(s: JobStatus): boolean {
  return s === 'succeeded' || s === 'failed';
}

type PollState =
  | { kind: 'idle' }
  | { kind: 'polling'; job: ImportJob }
  | { kind: 'timeout'; job: ImportJob }
  | { kind: 'finished'; job: ImportJob };

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim().slice(0, 100);

  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // 같은 검색어로 검색을 다시 실행하기 위한 토큰
  const [searchKey, setSearchKey] = useState(0);
  const [poll, setPoll] = useState<PollState>({ kind: 'idle' });
  // 가져오기 작업이 끝나 재검색했는데 또 새 작업이 오는 경우(실패 작업은 재사용되지 않음) 무한 반복을 막는다
  const autoRerunFor = useRef<string | null>(null);

  // 마지막으로 검색한 검색어. 폴링 콜백이 최신 검색어를 읽을 때도 쓴다
  const lastQ = useRef<string | null>(null);

  const matched = result && result.query === q ? result : null;
  const top = matched?.tracks[0];
  const palette = usePalette(top?.coverUrl ?? null, top ? `${top.title} ${top.artistNames ?? ''}` : q || 'search');
  usePageWash(palette);

  useEffect(() => {
    if (lastQ.current !== q) {
      // 새 검색어: 이전 결과·폴링 상태를 버린다
      lastQ.current = q;
      autoRerunFor.current = null;
      setPoll({ kind: 'idle' });
      setResult(null);
    }
    if (!q) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    api
      .search(q, ac.signal)
      .then((r) => {
        setResult(r);
        const job = r.importJob;
        const rerun = autoRerunFor.current === q;
        setPoll((prev) => {
          // 자동 재검색 결과에서는 방금 끝난 작업의 결과(특히 실패 사유)를 계속 보여 준다
          const keepFinished = rerun && prev.kind === 'finished';
          if (!job) return keepFinished ? prev : { kind: 'idle' };
          const base: ImportJob = { id: job.id, status: job.status, itemsDone: 0, itemsTotal: 0, errorMessage: null };
          if (keepFinished) return prev;
          if (isDone(job.status)) return { kind: 'finished', job: base };
          // 이미 한 번 자동 재검색했는데 또 진행 중 작업이 오면 더 기다리지 않고 수동 재시도를 안내한다
          if (rerun) return { kind: 'timeout', job: base };
          return { kind: 'polling', job: base };
        });
      })
      .catch((e: unknown) => {
        if (!isAbort(e)) {
          setError(e);
          setResult(null);
          setPoll({ kind: 'idle' });
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [q, searchKey]);

  const pollingJobId = poll.kind === 'polling' ? poll.job.id : null;

  // 가져오기 작업을 2초 간격으로 확인하고, 끝나면(성공·실패) 검색을 다시 실행한다. 60초가 지나면 멈춘다
  useEffect(() => {
    if (pollingJobId === null) return;
    const ac = new AbortController();
    const startedAt = Date.now();
    let timer: number | undefined;

    const tick = async () => {
      try {
        const job = await api.searchJob(pollingJobId, ac.signal);
        if (ac.signal.aborted) return;
        if (isDone(job.status)) {
          setPoll({ kind: 'finished', job });
          autoRerunFor.current = lastQ.current;
          setSearchKey((k) => k + 1);
          return;
        }
        setPoll({ kind: 'polling', job });
      } catch (e) {
        if (isAbort(e)) return;
        // 일시적 오류는 무시하고 다음 주기에 다시 확인한다
        console.warn('가져오기 작업 확인 실패', e);
      }
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        setPoll((p) => (p.kind === 'polling' ? { kind: 'timeout', job: p.job } : p));
        return;
      }
      timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    };
    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => {
      ac.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [pollingJobId]);

  const retry = () => {
    autoRerunFor.current = null;
    setSearchKey((k) => k + 1);
  };

  if (!q) {
    return (
      <Glass as="section" className="empty">
        <h1 className="display display-sm">검색</h1>
        <p className="muted">곡명이나 아티스트를 입력하세요.</p>
      </Glass>
    );
  }

  const tracks = result?.tracks ?? [];

  return (
    <section className="search-page">
      <header className="search-head">
        <div>
          <p className="eyebrow">검색</p>
          <h1 className="display display-sm">{q}</h1>
        </div>
      </header>

      {poll.kind === 'polling' && <ImportProgress job={poll.job} />}
      {poll.kind === 'timeout' && (
        <Glass className="notice">
          <p>외부 데이터 가져오기가 아직 끝나지 않았습니다. 잠시 후 다시 확인해 주세요.</p>
          <button type="button" onClick={retry}>
            다시 검색
          </button>
        </Glass>
      )}
      {poll.kind === 'finished' && poll.job.status === 'failed' && tracks.length === 0 && (
        <Glass>
          <p className="bad">외부 데이터를 가져오지 못했습니다.{poll.job.errorMessage ? ` (${poll.job.errorMessage})` : ''}</p>
          <button type="button" onClick={retry}>
            다시 시도
          </button>
        </Glass>
      )}

      <ErrorBox error={error} />
      {loading && tracks.length === 0 && <Skeleton rows={4} />}
      {loading && tracks.length > 0 && <p className="sr-only">검색 중…</p>}
      {!loading && result && tracks.length === 0 && (poll.kind === 'idle' || (poll.kind === 'finished' && poll.job.status === 'succeeded')) && (
        <p className="muted">
          {poll.kind === 'finished' ? '외부 데이터에서도 결과를 찾지 못했습니다.' : '검색 결과가 없습니다.'}
        </p>
      )}

      {tracks.length > 0 && (
        <ul className="track-list rise" key={q}>
          {tracks.map((t, i) => (
            <TrackRow key={t.id} track={t} eager={i < 2} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ImportProgress({ job }: { job: ImportJob }) {
  const total = Number(job.itemsTotal) || 0;
  const done = Number(job.itemsDone) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
  return (
    <Glass role="status" aria-live="polite">
      <p>외부 데이터에서 가져오는 중…{total > 0 && ` (${done}/${total})`}</p>
      <div className="progress" aria-hidden="true">
        {/* 전체 개수를 아직 모르면 움직이는 막대로 진행 중임만 표시 */}
        <span className={pct === null ? 'progress-bar indeterminate' : 'progress-bar'} style={pct === null ? undefined : { width: `${pct}%` }} />
      </div>
    </Glass>
  );
}

function TrackRow({ track, eager = false }: { track: TrackSummary; eager?: boolean }) {
  const t = displayTitle(track);
  return (
    <li className="track-row">
      <div className="cover-action">
        <Link to={`/tracks/${track.id}`} className="chart-cover" aria-label={t.main}>
          <Cover url={track.coverUrl} alt="" size={72} eager={eager} />
        </Link>
        <PreviewButton track={track} />
      </div>
      <Link to={`/tracks/${track.id}`} className="track-row-link">
        <div className="chart-info">
          <span className="track-link">{t.main}</span>
          {t.sub && <div className="subtitle">{t.sub}</div>}
          <div className="artist">
            {track.artistNames ?? '아티스트 정보 없음'}
            {track.albumTitle && <span className="muted"> · {track.albumTitle}</span>}
          </div>
        </div>
        <div className="chart-stats">
          <span className="stat">
            <Rating value={track.avgRating} size="sm" compact />
            <span className="stat-label">평점</span>
          </span>
          <span className="stat">
            <span className="stat-num">{track.reviewCount}</span>
            <span className="stat-label">리뷰</span>
          </span>
        </div>
      </Link>
    </li>
  );
}
