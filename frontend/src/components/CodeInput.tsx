import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';

type Props = {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
};

// 6칸. 붙여넣기와 한 칸에 여러 숫자가 들어와도 앞에서부터 채운다.
export default function CodeInput({ value, onChange, disabled }: Props) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');

  function write(chars: string[], focus: number) {
    const next = chars.join('').replace(/\D/g, '').slice(0, 6);
    onChange(next);
    const at = Math.min(Math.max(focus, 0), 5);
    queueMicrotask(() => refs.current[at]?.focus());
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!text) return;
    e.preventDefault();
    onChange(text);
    queueMicrotask(() => refs.current[Math.min(text.length, 5)]?.focus());
  }

  function onKeyDown(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !digits[i] && i > 0) {
      e.preventDefault();
      const chars = digits.slice();
      chars[i - 1] = '';
      write(chars, i - 1);
    } else if (e.key === 'ArrowLeft' && i > 0) {
      refs.current[i - 1]?.focus();
    } else if (e.key === 'ArrowRight' && i < 5) {
      refs.current[i + 1]?.focus();
    }
  }

  return (
    <div className="code-boxes" role="group" aria-label="인증 코드">
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={digit}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`코드 ${i + 1}`}
          onPaste={onPaste}
          onKeyDown={(e) => onKeyDown(i, e)}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const clean = e.target.value.replace(/\D/g, '');
            if (!clean) {
              const chars = digits.slice();
              chars[i] = '';
              write(chars, i);
              return;
            }
            if (clean.length > 1) {
              const chars = digits.slice();
              clean.split('').forEach((ch, offset) => {
                if (i + offset < 6) chars[i + offset] = ch;
              });
              write(chars, i + clean.length);
              return;
            }
            const chars = digits.slice();
            chars[i] = clean;
            write(chars, i + 1);
          }}
        />
      ))}
    </div>
  );
}

const VERIFY_KEY = 'arirang.verifyEmail';
const RESET_KEY = 'arirang.resetEmail';

export function savePending(kind: 'verify' | 'reset', email: string, retryAfterSec: number) {
  const key = kind === 'verify' ? VERIFY_KEY : RESET_KEY;
  sessionStorage.setItem(key, JSON.stringify({ email, retryAfterSec, at: Date.now() }));
}

export function loadPending(kind: 'verify' | 'reset'): { email: string; retryAfterSec: number } | null {
  const key = kind === 'verify' ? VERIFY_KEY : RESET_KEY;
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as { email?: unknown; retryAfterSec?: unknown; at?: unknown };
    if (typeof data.email !== 'string' || typeof data.retryAfterSec !== 'number' || typeof data.at !== 'number') {
      return null;
    }
    const left = Math.max(0, Math.ceil((data.retryAfterSec * 1000 - (Date.now() - data.at)) / 1000));
    return { email: data.email, retryAfterSec: left };
  } catch {
    return null;
  }
}

export function useCountdown(seconds: number, token: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
  }, [seconds, token]);
  useEffect(() => {
    if (left <= 0) return undefined;
    const id = setTimeout(() => setLeft((n) => (n > 0 ? n - 1 : 0)), 1000);
    return () => clearTimeout(id);
  }, [left]);
  return left;
}
