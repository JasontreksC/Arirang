// 클라이언트에 돌려줄 오류. message 는 화면에 그대로 보여 줄 수 있는 한국어 문장이다(docs/API.md).
export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.userMessage = message;
    this.details = details;
  }
}

export const badRequest = (code, message, details) => new HttpError(400, code, message, details);
export const unauthorized = (message = '로그인이 필요합니다.') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = '권한이 없습니다.') => new HttpError(403, 'forbidden', message);
export const notFound = (message = '대상을 찾을 수 없습니다.') => new HttpError(404, 'not_found', message);
export const conflict = (code, message) => new HttpError(409, code, message);
export const tooMany = (code, message, details) => new HttpError(429, code, message, details);

// DB가 거부한 경우를 HTTP 오류로 바꾼다. 무결성은 DB가 최종 판단하므로(AGENTS 5-3) 앱 검증을 통과해도 여기로 올 수 있다.
export function fromDbError(err) {
  switch (err?.errno) {
    case 1062: // 중복 키
      return conflict('duplicate', '이미 존재하는 값입니다.');
    case 3819: // CHECK 제약 위반
      return badRequest('validation_failed', '입력값이 규칙에 맞지 않습니다.');
    case 1452: // FK 대상 없음
      return notFound();
    case 1644: // 트리거 SIGNAL(45000)
      return badRequest('rule_violation', err.sqlMessage);
    default:
      return null;
  }
}
