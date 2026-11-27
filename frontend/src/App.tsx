import { useEffect, useState } from 'react';
import { getJson } from './api';

type Health = { status: string; service: string; db: 'ok' | 'error' };

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJson<Health>('/healthz')
      .then(setHealth)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <div className="page">
      <header className="header">
        <h1>Arirang</h1>
        <p>리뷰와 평점으로 만드는 한국 음악 차트</p>
      </header>

      <main className="main">
        <section className="card">
          <h2>시스템 상태</h2>
          {error && <p className="bad">API 연결 실패: {error}</p>}
          {!error && !health && <p>확인 중…</p>}
          {health && (
            <ul>
              <li>api: {health.status}</li>
              <li className={health.db === 'ok' ? 'good' : 'bad'}>DB: {health.db}</li>
            </ul>
          )}
        </section>
        <section className="card">
          <h2>차트</h2>
          <p>일간 · 주간 · 월간 차트가 여기에 표시됩니다.</p>
        </section>
      </main>

      {/* 데이터 출처 표기(AGENTS 6장) */}
      <footer className="footer">
        Metadata: <a href="https://musicbrainz.org">MusicBrainz</a> (CC0 / CC BY-NC-SA 3.0) · Cover art:{' '}
        <a href="https://coverartarchive.org">Cover Art Archive</a> · 보조: iTunes Search API
      </footer>
    </div>
  );
}
