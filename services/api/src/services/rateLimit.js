import { HttpError } from '../lib/errors.js';

// 프로세스 메모리 한도다. 인스턴스가 여러 개면 서로 공유하지 않고, 재시작하면 사라진다.
// 발송 횟수·쿨다운의 기준은 sp_issue_email_code 이다.
const hits = new Map();
const MAX_KEYS = 5000;

export function enforceRateLimit(key, limit, windowMs) {
  const now = Date.now();
  const prev = hits.get(key);
  const fresh = prev ? prev.filter((t) => now - t < windowMs) : [];
  if (fresh.length >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((fresh[0] + windowMs - now) / 1000));
    throw new HttpError(429, 'rate_limited', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', { retryAfterSec });
  }
  fresh.push(now);
  if (hits.has(key)) hits.delete(key);
  hits.set(key, fresh);
  while (hits.size > MAX_KEYS) {
    const oldest = hits.keys().next().value;
    hits.delete(oldest);
  }
}
