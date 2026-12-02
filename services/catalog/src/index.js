import express from 'express';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { healthRouter } from './routes/health.js';
import { internalRouter } from './routes/internal.js';
import { errorHandler, notFound } from './middleware/error.js';
import { failInterruptedJobs } from './db/jobs.js';
import { scheduleChartJobs } from './jobs/charts.js';
import { scheduleCatalogRefresh } from './jobs/refresh.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.use(healthRouter);
app.use('/internal', internalRouter);

app.use(notFound);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`[catalog] listening on :${config.port}`);
});

scheduleChartJobs();
scheduleCatalogRefresh();

// 재시작 전에 남은 queued/running 작업 정리. DB가 아직 안 붙었어도 기동은 계속한다
failInterruptedJobs()
  .then((n) => { if (n) console.log(`[catalog] 중단된 작업 ${n}건을 실패로 정리`); })
  .catch((err) => console.error('[catalog] 중단 작업 정리 실패:', err.code ?? err.message));

function shutdown(signal) {
  console.log(`[catalog] ${signal} 수신, 종료합니다`);
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
