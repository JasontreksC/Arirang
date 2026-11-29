import { config } from './config.js';

const ENDPOINT = 'https://api.resend.com/emails';
const ATTEMPTS = 3;
const TIMEOUT_MS = 8_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorName(data, fallback) {
  const name = typeof data?.name === 'string' ? data.name : fallback;
  return name.slice(0, 64);
}

// 5xx·429·네트워크 오류만 다시 시도한다. 본문에는 주소가 남을 수 있어 상태와 오류 이름만 남긴다.
export async function sendWithResend({ to, subject, html, text }) {
  if (config.dryRun) {
    return { ok: true, status: 'dry_run', messageId: null };
  }

  let last = { ok: false, error: 'provider_error', httpStatus: 0 };
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'Arirang-mailer',
        },
        body: JSON.stringify({
          from: config.resendFrom,
          to: [to],
          subject,
          html,
          text,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const messageId = typeof data.id === 'string' ? data.id.slice(0, 128) : null;
        return { ok: true, status: 'sent', messageId };
      }
      const retryable = res.status === 429 || res.status >= 500;
      last = {
        ok: false,
        error: res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'provider_error' : 'rejected',
        httpStatus: res.status,
        provider: errorName(data, 'provider_error'),
      };
      console.error(`[mailer] resend status=${res.status} error=${last.provider} attempt=${attempt}`);
      if (!retryable || attempt === ATTEMPTS) return last;
    } catch (err) {
      last = { ok: false, error: 'provider_error', httpStatus: 0, provider: err.name ?? 'fetch_failed' };
      console.error(`[mailer] resend network error=${last.provider} attempt=${attempt}`);
      if (attempt === ATTEMPTS) return last;
    }
    await sleep(300 * 3 ** (attempt - 1));
  }
  return last;
}

// 기동 시 발신 도메인이 인증됐는지만 남긴다. 주소와 키는 로그에 쓰지 않는다.
export async function logFromDomain() {
  if (config.dryRun) {
    console.log('[mailer] dry_run=on');
    return;
  }
  try {
    const res = await fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${config.resendApiKey}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      console.log(`[mailer] from_domain_verified=unknown status=${res.status}`);
      return;
    }
    const data = await res.json().catch(() => ({}));
    const list = Array.isArray(data.data) ? data.data : [];
    const domain = config.resendFrom.split('@').pop()?.replace(/[>\s].*$/, '').trim().toLowerCase() ?? '';
    const match = list.find((row) => String(row.name ?? '').toLowerCase() === domain);
    console.log(`[mailer] from_domain_verified=${match?.status === 'verified'}`);
  } catch {
    console.log('[mailer] from_domain_verified=unknown');
  }
}
