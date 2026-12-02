import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth';
import AmbientProvider, { usePageWash } from './components/Ambient';
import Glass from './components/Glass';
import Layout from './components/Layout';
import { usePalette } from './lib/usePalette';
import { PreviewPlayerProvider } from './player';
import ChartPage from './pages/ChartPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import LoginPage from './pages/LoginPage';
import MyReviewsPage from './pages/MyReviewsPage';
import SearchPage from './pages/SearchPage';
import SignupPage from './pages/SignupPage';
import VerifyPage from './pages/VerifyPage';
import TrackPage from './pages/TrackPage';

function NotFound() {
  const palette = usePalette(null, '없는 페이지');
  usePageWash(palette);
  return (
    <Glass as="section" className="empty">
      <h1 className="display display-sm">페이지를 찾을 수 없습니다</h1>
      <p>
        <Link to="/">차트로 돌아가기</Link>
      </p>
    </Glass>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <PreviewPlayerProvider>
          <AmbientProvider>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<ChartPage />} />
                <Route path="charts/:chartType" element={<ChartPage />} />
                <Route path="tracks/:id" element={<TrackPage />} />
                <Route path="search" element={<SearchPage />} />
                <Route path="login" element={<LoginPage />} />
                <Route path="signup" element={<SignupPage />} />
                <Route path="verify" element={<VerifyPage />} />
                <Route path="forgot" element={<ForgotPasswordPage />} />
                <Route path="me" element={<MyReviewsPage />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </AmbientProvider>
        </PreviewPlayerProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}
