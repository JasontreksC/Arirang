import { Router } from 'express';
import { requireInternalToken } from '../middleware/internalAuth.js';

// /internal/* : api 서비스만 호출하는 내부 계약. gateway 는 이 경로를 외부로 라우팅하지 않는다.
export const internalRouter = Router();
internalRouter.use(requireInternalToken);

// 내부 호출 경로·토큰 설정 확인용
internalRouter.get('/ping', (_req, res) => {
  res.json({ status: 'ok', service: 'catalog' });
});
