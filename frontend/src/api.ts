// API 기본 경로. 빌드 시 VITE_API_BASE 로 주입한다(기본 /api → gateway 가 api 서비스로 전달)
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '/api';

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { credentials: 'include', ...init });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}
