import crypto from 'node:crypto';
import { config } from '../config.js';

const expected = Buffer.from(config.internalToken);

// api → mailer 내부 호출만 허용한다. 비교는 상수 시간으로 한다.
export function requireInternalToken(req, res, next) {
  const given = Buffer.from(req.get('X-Internal-Token') ?? '');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  return next();
}
