import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

// api → mailer. Resend 는 mailer 만 호출한다.
export async function sendTemplate({ template, to, code }) {
  let res;
  try {
    res = await fetch(`${config.mailerUrl}/internal/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': config.internalToken,
      },
      body: JSON.stringify({ template, to, variables: { code } }),
      signal: AbortSignal.timeout(28_000),
    });
  } catch (err) {
    console.error(`[mailer] 호출 실패: ${err.name ?? 'error'}`);
    throw new HttpError(502, 'email_unavailable', '메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.', {
      retryAfterSec: 60,
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`[mailer] send → ${res.status} ${data.error ?? 'error'}`);
    throw new HttpError(502, 'email_unavailable', '메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.', {
      retryAfterSec: 60,
    });
  }
  return {
    status: data.status === 'dry_run' ? 'dry_run' : 'sent',
    messageId: typeof data.messageId === 'string' ? data.messageId : null,
  };
}
