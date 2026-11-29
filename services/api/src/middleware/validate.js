import { z } from 'zod';
import { badRequest } from '../lib/errors.js';

// 스키마에 따로 적지 않은 검증 메시지도 한국어로 나가게 한다
z.config(z.locales.ko());

// 서버 입력 검증(AGENTS 8장). 실패하면 필드별 오류를 details 로 돌려준다.
export function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest('validation_failed', '입력값을 확인해 주세요.', details);
  }
  return result.data;
}
