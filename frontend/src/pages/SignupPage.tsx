import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { savePending } from '../components/CodeInput';
import { usePageWash } from '../components/Ambient';
import ErrorBox from '../components/ErrorBox';
import Glass from '../components/Glass';
import { usePalette } from '../lib/usePalette';

export default function SignupPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const palette = usePalette(null, '회원가입');
  usePageWash(palette);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = email.trim().toLowerCase();
      const r = await api.signup({ email: next, password, nickname: nickname.trim() });
      savePending('verify', next, r.retryAfterSec);
      const prev = typeof location.state === 'object' && location.state ? location.state : {};
      navigate('/verify', { replace: true, state: { ...prev, email: next, retryAfterSec: r.retryAfterSec } });
    } catch (err) {
      // 409 email_taken / nickname_taken, 400 validation_failed 는 서버 message·details 를 그대로 보여 준다
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Glass className="auth-shell">
    <form className="auth-form" onSubmit={onSubmit}>
      <h1 className="display display-sm">회원가입</h1>
      <label className="field">
        <span>이메일</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
      </label>
      <label className="field">
        <span>
          비밀번호 <small className="muted">8~72자</small>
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
      <label className="field">
        <span>
          닉네임 <small className="muted">2~30자</small>
        </span>
        <input
          type="text"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          autoComplete="nickname"
          minLength={2}
          maxLength={30}
          required
        />
      </label>
      <ErrorBox error={error} />
      <button type="submit" className="primary" disabled={busy}>
        {busy ? '가입 중…' : '가입하기'}
      </button>
      <p className="muted">
        이미 계정이 있나요?{' '}
        <Link to="/login" state={location.state} replace>
          로그인
        </Link>
      </p>
    </form>
    </Glass>
  );
}
