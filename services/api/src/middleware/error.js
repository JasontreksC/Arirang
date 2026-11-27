// 에러는 여기서 일괄 처리한다. 클라이언트에는 스택·SQL을 노출하지 않는다(AGENTS 8장).

export function notFound(_req, res) {
  res.status(404).json({ error: 'not_found' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const status = Number.isInteger(err.status) ? err.status : 500;
  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  }
  res.status(status).json({ error: status >= 500 ? 'internal_error' : err.code ?? 'bad_request' });
}
