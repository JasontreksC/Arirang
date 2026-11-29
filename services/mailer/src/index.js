import express from 'express';
import { config } from './config.js';
import { internalRouter } from './routes/internal.js';
import { logFromDomain } from './resend.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', service: 'mailer' });
});

app.use('/internal', internalRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

// 클라이언트에 스택을 주지 않는다.
app.use((err, _req, res, _next) => {
  console.error('[mailer] unhandled', err?.name ?? 'error');
  res.status(500).json({ error: 'internal_error' });
});

const server = app.listen(config.port, () => {
  console.log(`[mailer] listening on :${config.port}`);
  logFromDomain();
});

function shutdown(signal) {
  console.log(`[mailer] ${signal} 수신, 종료합니다`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
