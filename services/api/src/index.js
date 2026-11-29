import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { chartsRouter } from './routes/charts.js';
import { tracksRouter } from './routes/tracks.js';
import { reviewsRouter } from './routes/reviews.js';
import { searchRouter } from './routes/search.js';
import { adminRouter } from './routes/admin.js';
import { loadUser } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/error.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // gateway(Nginx) 뒤에서 실행
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.use(healthRouter);
app.use(loadUser);
app.use(authRouter);
app.use(chartsRouter);
app.use(tracksRouter);
app.use(reviewsRouter);
app.use(searchRouter);
app.use(adminRouter);

app.use(notFound);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`[api] listening on :${config.port}`);
});

// docker compose down 시 진행 중 요청을 마치고 커넥션 풀을 닫는다
function shutdown(signal) {
  console.log(`[api] ${signal} 수신, 종료합니다`);
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
