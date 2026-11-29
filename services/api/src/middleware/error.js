import { HttpError, fromDbError } from '../lib/errors.js';

// 에러는 여기서 일괄 처리한다. 클라이언트에는 스택·SQL을 노출하지 않는다(AGENTS 8장).

export function notFound(_req, res) {
  res.status(404).json({ error: 'not_found', message: '요청한 경로가 없습니다.' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  // express.json 의 잘못된 JSON 본문
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid_json', message: '요청 형식이 올바르지 않습니다.' });
  }
  const httpErr = err instanceof HttpError ? err : fromDbError(err);
  if (httpErr) {
    const body = { error: httpErr.code };
    if (httpErr.userMessage) body.message = httpErr.userMessage;
    if (httpErr.details) body.details = httpErr.details;
    if (typeof httpErr.details?.retryAfterSec === 'number') {
      res.set('Retry-After', String(httpErr.details.retryAfterSec));
    }
    return res.status(httpErr.status).json(body);
  }
  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  return res.status(500).json({ error: 'internal_error', message: '서버 오류가 발생했습니다.' });
}
