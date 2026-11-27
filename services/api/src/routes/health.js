import { Router } from 'express';
import { pingDb } from '../db/pool.js';

export const healthRouter = Router();

// liveness: 프로세스가 응답하면 200. DB 상태는 참고용으로만 싣는다(DB 장애로 컨테이너가 재시작되지 않게)
healthRouter.get('/healthz', async (_req, res) => {
  res.json({ status: 'ok', service: 'api', db: await pingDb() });
});

// readiness: DB까지 붙어야 200
healthRouter.get('/readyz', async (_req, res) => {
  const db = await pingDb();
  res.status(db === 'ok' ? 200 : 503).json({ status: db === 'ok' ? 'ready' : 'not_ready', db });
});
