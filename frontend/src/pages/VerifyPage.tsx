import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiRequestError, retryAfterSec } from '../api';
import { returnPath, useAuth } from '../auth';
import { usePageWash } from '../components/Ambient';
import CodeInput, { loadPending, savePending, useCountdown } from '../components/CodeInput';
import ErrorBox from '../components/ErrorBox';
import Glass from '../components/Glass';
import { usePalette } from '../lib/usePalette';

function emailFrom(state: unknown, stored: string | undefined) {
  if (typeof state === 'object' && state !== null) {
    const email = (state as { email?: unknown }).email;
    if (typeof email === 'string' && email.includes('@')) return email;
  }
  return stored ?? '';
}

export default function VerifyPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const stored = loadPending('verify');
  const email = emailFrom(location.state, stored?.email);
  const initialWait =
    typeof location.state === 'object' && location.state !== null && typeof (location.state as { retryAfterSec?: unknown }).retryAfterSec === 'number'
      ? (location.state as { retryAfterSec: number }).retryAfterSec
      : (stored?.retryAfterSec ?? 60);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [cooldownToken, setCooldownToken] = useState(0);
  const [cooldownSec, setCooldownSec] = useState(initialWait);
  const left = useCountdown(cooldownSec, cooldownToken);
  const palette = usePalette(null, '이메일 인증');
  usePageWash(palette);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.verifyEmail({ email, code });
      setUser(r.user);
      navigate(returnPath(location.state), { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const onResend = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.resendVerification({ email });
      savePending('verify', email, r.retryAfterSec);
      setCooldownSec(r.retryAfterSec);
      setCooldownToken((n) => n + 1);
    } catch (err) {
      const wait = retryAfterSec(err);
      if (wait != null) {
        setCooldownSec(wait);
        setCooldownToken((n) => n + 1);
      }
      if (!(err instanceof ApiRequestError && err.body.error === 'resend_cooldown')) setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Glass className="auth-shell">
      <form className="auth-form" onSubmit={onSubmit}>
        <h1 className="display display-sm">이메일 인증</h1>
        {email ? (
          <CodeInput value={code} onChange={setCode} disabled={busy} />
        ) : (
          <p className="muted">가입 화면에서 다시 시작해 주세요.</p>
        )}
        <ErrorBox error={error} />
        <button type="submit" className="primary" disabled={busy || code.length !== 6 || !email}>
          {busy ? '확인 중…' : '확인'}
        </button>
        <p className="auth-alt muted">
          <button type="button" className="link-button" disabled={busy || left > 0 || !email} onClick={onResend}>
            {left > 0 ? `다시 보내기 ${left}초` : '다시 보내기'}
          </button>
          <Link to="/login" state={location.state}>
            로그인
          </Link>
        </p>
      </form>
    </Glass>
  );
}
