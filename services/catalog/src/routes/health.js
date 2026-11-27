import { Router } from 'express';
import { pingDb } from '../db/pool.js';

export const healthRouter = Router();

// liveness: 프로세스가 응답하면 200. DB 상태는 참고용으로만 싣는다
healthRouter.get('/healthz', async (_req, res) => {
  res.json({ status: 'ok', service: 'catalog', db: await pingDb() });
});

healthRouter.get('/readyz', async (_req, res) => {
  const db = await pingDb();
  res.status(db === 'ok' ? 200 : 503).json({ status: db === 'ok' ? 'ready' : 'not_ready', db });
});
