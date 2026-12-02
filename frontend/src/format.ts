// 표시용 포맷 함수 모음

// 한글 표기가 있으면 주 제목으로, 원제는 부제로 보여 준다(같으면 부제 없음)
export function displayTitle(t: { title: string; titleKo: string | null }): { main: string; sub: string | null } {
  if (t.titleKo && t.titleKo.trim() && t.titleKo !== t.title) return { main: t.titleKo, sub: t.title };
  return { main: t.title, sub: null };
}

export function formatDuration(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return null;
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// 30초 미리듣기 경과. 0:00 ~ 0:30 처럼 분:초(내림)로 맞춘다.
export function formatPreviewTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// DECIMAL 이 문자열로 올 가능성도 있어 Number() 로 한 번 감싼다
export function formatRating(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined) return '-';
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(digits) : '-';
}

// DB 1~10 정수를 화면의 5점 만점으로 나눈다. 차트·검색 숫자는 이 함수를 쓰지 않는다.
export function toFiveScale(value10: number | null | undefined): number | null {
  if (value10 === null || value10 === undefined) return null;
  const n = Number(value10);
  return Number.isFinite(n) ? n / 2 : null;
}

export function formatStarScore(value10: number | null | undefined, digits = 1): string {
  const n = toFiveScale(value10);
  return n === null ? '-' : n.toFixed(digits);
}

// 1→0.5, 2→1.0, …, 10→5.0. 반별 채움의 반올림은 호출하는 쪽에서 한다.
export function ratingToStars(rating10: number): number {
  return rating10 / 2;
}

const dateTimeFmt = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

// 서버 시각은 KST 오프셋이 붙은 ISO 문자열이다. 사용자 브라우저 시간대와 관계없이 KST 로 보여 준다
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateTimeFmt.format(d);
}

export function periodLabel(p: { periodStart: string; periodEnd: string }): string {
  return p.periodStart === p.periodEnd ? p.periodStart : `${p.periodStart} ~ ${p.periodEnd}`;
}

// 발매일(YYYY-MM-DD)을 KST 오늘 기준으로 짧게. 일주일 안은 상대, 같은 해는 M.D, 그 외는 YY.M.D.
export function formatRelease(isoDate: string, now = new Date()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${isoDate}T00:00:00Z`)) / 86_400_000);
  if (diff === 0) return '오늘';
  if (diff === 1) return '어제';
  if (diff > 1 && diff <= 6) return `${diff}일 전`;
  const [y, m, d] = isoDate.split('-').map(Number);
  if (y === Number(today.slice(0, 4))) return `${m}.${d}`;
  return `${String(y).slice(2)}.${m}.${d}`;
}
