import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { returnPath, useAuth } from '../auth';
import { usePageWash } from '../components/Ambient';
import ErrorBox from '../components/ErrorBox';
import Glass from '../components/Glass';
import { usePalette } from '../lib/usePalette';

export default function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const palette = usePalette(null, '로그인');
  usePageWash(palette);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.login({ email: email.trim(), password });
      setUser(r.user);
      // 로그인 전에 보던 화면으로 돌아간다(기록이 없으면 /)
      navigate(returnPath(location.state), { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Glass className="auth-shell">
    <form className="auth-form" onSubmit={onSubmit}>
      <h1 className="display display-sm">로그인</h1>
      <label className="field">
        <span>이메일</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
      </label>
      <label className="field">
        <span>비밀번호</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
      </label>
      <ErrorBox error={error} />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? '로그인 중…' : '로그인'}
      </button>
      <p className="muted">
        계정이 없나요?{' '}
        <Link to="/signup" state={location.state} replace>
          회원가입
        </Link>
      </p>
    </form>
    </Glass>
  );
}
