import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { usePreviewOpen } from '../player';
import BrandMark from './BrandMark';
import PreviewPlayerBar from './PreviewPlayerBar';

export default function Layout() {
  const { user, loading, logout } = useAuth();
  const previewOpen = usePreviewOpen();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const urlQuery = location.pathname === '/search' ? (params.get('q') ?? '') : '';
  const [query, setQuery] = useState(urlQuery);

  // 검색 결과 화면으로 이동했을 때(뒤로 가기 포함) 입력창을 URL 의 검색어와 맞춘다
  useEffect(() => {
    if (location.pathname === '/search') setQuery(urlQuery);
  }, [location.pathname, urlQuery]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    navigate(`/search?q=${encodeURIComponent(q.slice(0, 100))}`);
  };

  // 로그인 화면에서 회원가입으로 넘어가도 원래 돌아갈 곳은 유지한다
  const onAuthPage = ['/login', '/signup', '/verify', '/forgot'].includes(location.pathname);
  const authState = onAuthPage ? location.state : { from: location.pathname + location.search };

  const onLogout = async () => {
    try {
      await logout();
    } catch (e) {
      console.warn('로그아웃 요청 실패', e);
    }
  };

  return (
    <div className={previewOpen ? 'page has-preview-bar' : 'page'}>
      <a className="skip-link" href="#content">
        본문으로
      </a>
      <header className="site-header glass">
        <div className="header-top">
          <Link to="/" className="logo">
            <BrandMark />
            <span>Arirang</span>
          </Link>
          <nav className="nav" aria-label="주요">
            <NavLink
              to="/charts/weekly"
              className={() => (location.pathname === '/' || location.pathname.startsWith('/charts') ? 'active' : '')}
            >
              차트
            </NavLink>
            {loading ? null : user ? (
              <>
                <span className="nickname" title={user.email}>
                  {user.nickname}
                </span>
                {user.role === 'admin' && <span className="badge">관리자</span>}
                <NavLink to="/me">내 리뷰</NavLink>
                <button type="button" className="link-button" onClick={onLogout}>
                  로그아웃
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" state={authState}>
                  로그인
                </NavLink>
                <NavLink to="/signup" state={authState}>
                  회원가입
                </NavLink>
              </>
            )}
          </nav>
        </div>
        <form className="search-form" role="search" onSubmit={onSearch}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="곡, 아티스트"
            aria-label="검색어"
            maxLength={100}
          />
          <button type="submit" className="search-submit" aria-label="검색">
            <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.25" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M15.2 15.2 20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </form>
      </header>

      <main id="content" className="main" tabIndex={-1}>
        <Outlet />
      </main>

      <PreviewPlayerBar />

      {/* 데이터 출처 표기(AGENTS 6장). 30초 미리듣기는 iTunes Search API. */}
      <footer className="footer">
        Metadata: <a href="https://musicbrainz.org">MusicBrainz</a> (CC0 / CC BY-NC-SA 3.0) · Cover art:{' '}
        <a href="https://coverartarchive.org">Cover Art Archive</a> · Preview & Cover: iTunes Search API
      </footer>
    </div>
  );
}
