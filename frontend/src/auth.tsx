import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiRequestError, isAbort } from './api';
import type { User } from './types';

type AuthState = {
  user: User | null;
  // 첫 /auth/me 응답 전에는 로그인 여부를 모른다(화면 깜빡임·잘못된 리다이렉트 방지용)
  loading: boolean;
  setUser: (user: User | null) => void;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ac = new AbortController();
    api
      .me(ac.signal)
      .then((r) => setUser(r.user))
      .catch((e: unknown) => {
        if (isAbort(e)) return;
        // 401 은 비로그인 상태일 뿐 오류가 아니다. 그 밖의 오류도 비로그인으로 취급한다
        if (!(e instanceof ApiRequestError && e.status === 401)) console.warn('auth/me 실패', e);
        setUser(null);
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({ user, loading, setUser, logout }), [user, loading, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth 는 AuthProvider 안에서만 쓸 수 있습니다');
  return ctx;
}

// 로그인 후 돌아갈 경로를 location.state 에서 안전하게 꺼낸다(외부 URL·로그인 화면 자신은 제외)
export function returnPath(state: unknown): string {
  if (typeof state === 'object' && state !== null) {
    const from = (state as { from?: unknown }).from;
    if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !/^\/(login|signup|verify|forgot)\b/.test(from)) {
      return from;
    }
  }
  return '/';
}
