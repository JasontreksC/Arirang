import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { usePageWash } from '../components/Ambient';
import CodeInput, { loadPending, savePending } from '../components/CodeInput';
import ErrorBox from '../components/ErrorBox';
import Glass from '../components/Glass';
import { usePalette } from '../lib/usePalette';

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const stored = loadPending('reset');
  const [step, setStep] = useState<'email' | 'reset'>('email');
  const [email, setEmail] = useState(stored?.email ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const palette = usePalette(null, '비밀번호 재설정');
  usePageWash(palette);

  const onRequest = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.forgotPassword({ email: email.trim().toLowerCase() });
      const next = email.trim().toLowerCase();
      setEmail(next);
      savePending('reset', next, r.retryAfterSec);
      setStep('reset');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const onReset = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword({ email, code, password });
      sessionStorage.removeItem('arirang.resetEmail');
      navigate('/login', { replace: true, state: { notice: '비밀번호를 바꿨습니다.' } });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'reset') {
    return (
      <Glass className="auth-shell">
        <form className="auth-form" onSubmit={onReset}>
          <h1 className="display display-sm">새 비밀번호</h1>
          <CodeInput value={code} onChange={setCode} disabled={busy} />
          <label className="field">
            <span>
              새 비밀번호 <small className="muted">8~72자</small>
            </span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
            />
          </label>
          <ErrorBox error={error} />
          <button type="submit" className="primary" disabled={busy || code.length !== 6}>
            {busy ? '변경 중…' : '변경'}
          </button>
          <p className="muted">
            <Link to="/login" state={location.state}>
              로그인
            </Link>
          </p>
        </form>
      </Glass>
    );
  }

  return (
    <Glass className="auth-shell">
      <form className="auth-form" onSubmit={onRequest}>
        <h1 className="display display-sm">비밀번호 재설정</h1>
        <label className="field">
          <span>이메일</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </label>
        <ErrorBox error={error} />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? '보내는 중…' : '코드 받기'}
        </button>
        <p className="muted">
          <Link to="/login" state={location.state}>
            로그인
          </Link>
        </p>
      </form>
    </Glass>
  );
}
