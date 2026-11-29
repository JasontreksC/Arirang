import type {
  ApiError,
  Chart,
  ChartPeriod,
  ChartType,
  ImportJob,
  LatestChart,
  MyReview,
  RebuildResult,
  Review,
  ReviewPage,
  ReviewSort,
  SearchResult,
  TrackDetail,
  User,
} from './types';

// API 기본 경로. 빌드 시 VITE_API_BASE 로 주입한다(기본 /api → gateway 가 api 서비스로 전달)
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '/api';

// 상태 코드와 서버 오류 본문(ApiError)을 함께 들고 다니는 예외
export class ApiRequestError extends Error {
  readonly status: number;
  readonly body: ApiError;

  constructor(status: number, body: ApiError) {
    super(body.message ?? defaultMessage(status));
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
  }
}

function defaultMessage(status: number): string {
  if (status === 0) return '서버에 연결할 수 없습니다.';
  if (status === 401) return '로그인이 필요합니다.';
  if (status === 403) return '권한이 없습니다.';
  if (status === 404) return '대상을 찾을 수 없습니다.';
  if (status >= 500) return '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  return `요청을 처리하지 못했습니다. (HTTP ${status})`;
}

function isApiError(v: unknown): v is ApiError {
  return typeof v === 'object' && v !== null && typeof (v as { error?: unknown }).error === 'string';
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

async function send(path: string, opts: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const init: RequestInit = { method: opts.method ?? 'GET', credentials: 'include', headers, signal: opts.signal };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch (e) {
    // 취소는 호출부가 구분할 수 있도록 그대로 던진다
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiRequestError(0, { error: 'network_error' });
  }

  if (!res.ok) {
    // gateway 가 HTML 오류 페이지를 줄 수도 있으므로 JSON 파싱 실패를 허용한다
    let body: ApiError = { error: 'http_error' };
    try {
      const parsed: unknown = await res.json();
      if (isApiError(parsed)) body = parsed;
    } catch {
      /* 본문 없음 */
    }
    throw new ApiRequestError(res.status, body);
  }
  return res;
}

async function json<T>(path: string, opts?: RequestOptions): Promise<T> {
  const res = await send(path, opts);
  return (await res.json()) as T;
}

async function noContent(path: string, opts?: RequestOptions): Promise<void> {
  await send(path, opts);
}

function qs(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

// 화면에 보여 줄 오류 문장
export function errorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

// 검증 오류의 필드명을 화면용 한국어로 바꾼다
const FIELD_LABELS: Record<string, string> = {
  email: '이메일',
  password: '비밀번호',
  nickname: '닉네임',
  rating: '평점',
  body: '본문',
  q: '검색어',
  code: '코드',
};

// validation_failed 의 details 는 형태가 계약에 고정되어 있지 않아 흔한 모양을 모두 받아 문장 목록으로 바꾼다
export function errorDetails(e: unknown): string[] {
  if (!(e instanceof ApiRequestError)) return [];
  const d = e.body.details;
  const out: string[] = [];
  const push = (field: string | null, msg: unknown) => {
    if (typeof msg === 'string') out.push(field ? `${FIELD_LABELS[field] ?? field}: ${msg}` : msg);
    else if (Array.isArray(msg)) msg.forEach((m) => push(field, m));
    else if (typeof msg === 'object' && msg !== null) {
      const o = msg as { message?: unknown; path?: unknown; field?: unknown };
      // api 서비스는 [{ path: 'email', message }] 형태를 쓴다(path 는 문자열 또는 배열)
      const f =
        typeof o.field === 'string'
          ? o.field
          : typeof o.path === 'string'
            ? o.path
            : Array.isArray(o.path)
              ? o.path.join('.')
              : field;
      if (typeof o.message === 'string') out.push(f ? `${FIELD_LABELS[f] ?? f}: ${o.message}` : o.message);
    }
  };
  if (Array.isArray(d)) d.forEach((m) => push(null, m));
  else if (typeof d === 'object' && d !== null) {
    const o = d as Record<string, unknown>;
    // zod flatten() 형태 { formErrors, fieldErrors }
    if ('fieldErrors' in o || 'formErrors' in o) {
      push(null, o.formErrors);
      if (typeof o.fieldErrors === 'object' && o.fieldErrors !== null) {
        for (const [k, v] of Object.entries(o.fieldErrors)) push(k, v);
      }
    } else {
      for (const [k, v] of Object.entries(o)) {
        if (k === 'attemptsLeft' || k === 'retryAfterSec') continue;
        push(k, v);
      }
    }
  } else push(null, d);
  return out;
}

export function retryAfterSec(e: unknown): number | null {
  if (!(e instanceof ApiRequestError) || typeof e.body.details !== 'object' || e.body.details === null) return null;
  const value = (e.body.details as { retryAfterSec?: unknown }).retryAfterSec;
  return typeof value === 'number' ? value : null;
}

export const api = {
  // 인증. 가입은 쿠키 없이 인증 코드 발송까지이고, 코드 확인 때 로그인된다.
  signup: (body: { email: string; password: string; nickname: string }) =>
    json<{ status: 'verification_required'; retryAfterSec: number }>('/auth/signup', { method: 'POST', body }),
  verifyEmail: (body: { email: string; code: string }) => json<{ user: User }>('/auth/verify', { method: 'POST', body }),
  resendVerification: (body: { email: string }) =>
    json<{ status: 'accepted'; retryAfterSec: number }>('/auth/verify/resend', { method: 'POST', body }),
  login: (body: { email: string; password: string }) => json<{ user: User }>('/auth/login', { method: 'POST', body }),
  forgotPassword: (body: { email: string }) =>
    json<{ status: 'accepted'; retryAfterSec: number }>('/auth/password/forgot', { method: 'POST', body }),
  resetPassword: (body: { email: string; code: string; password: string }) =>
    json<{ status: 'reset' }>('/auth/password/reset', { method: 'POST', body }),
  logout: () => noContent('/auth/logout', { method: 'POST' }),
  me: (signal?: AbortSignal) => json<{ user: User }>('/auth/me', { signal }),

  // 차트
  chart: (chartType: ChartType, periodStart?: string, signal?: AbortSignal) =>
    json<Chart>(`/charts/${chartType}${qs({ periodStart })}`, { signal }),
  chartPeriods: (chartType: ChartType, signal?: AbortSignal) =>
    json<{ periods: ChartPeriod[] }>(`/charts/${chartType}/periods`, { signal }),
  rebuildChart: (chartType: ChartType, date?: string) =>
    json<RebuildResult>('/admin/charts/rebuild', { method: 'POST', body: date ? { chartType, date } : { chartType } }),
  latestChart: (limit = 50, offset = 0, signal?: AbortSignal) =>
    json<LatestChart>(`/charts/latest${qs({ limit, offset })}`, { signal }),

  // 곡
  track: (id: number, signal?: AbortSignal) => json<{ track: TrackDetail }>(`/tracks/${id}`, { signal }),
  trackReviews: (id: number, sort: ReviewSort, page: number, pageSize: number, signal?: AbortSignal) =>
    json<ReviewPage>(`/tracks/${id}/reviews${qs({ sort, page, pageSize })}`, { signal }),
  createReview: (trackId: number, body: { rating: number; body?: string }) =>
    json<{ review: Review }>(`/tracks/${trackId}/reviews`, { method: 'POST', body }),

  // 리뷰
  updateReview: (id: number, body: { rating?: number; body?: string | null }) =>
    json<{ review: Review }>(`/reviews/${id}`, { method: 'PATCH', body }),
  deleteReview: (id: number) => noContent(`/reviews/${id}`, { method: 'DELETE' }),
  likeReview: (id: number) => noContent(`/reviews/${id}/like`, { method: 'POST' }),
  unlikeReview: (id: number) => noContent(`/reviews/${id}/like`, { method: 'DELETE' }),
  myReviews: (signal?: AbortSignal) => json<{ reviews: MyReview[] }>('/me/reviews', { signal }),

  // 검색
  search: (q: string, signal?: AbortSignal) => json<SearchResult>(`/search${qs({ q })}`, { signal }),
  searchJob: (id: number, signal?: AbortSignal) => json<ImportJob>(`/search/jobs/${id}`, { signal }),
};
