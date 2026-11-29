import { COOKIE_NAME, verifyToken } from '../services/auth.js';
import { findUserById } from '../db/users.js';
import { forbidden, unauthorized } from '../lib/errors.js';

// 쿠키의 JWT로 로그인 사용자를 찾는다. 토큰이 없거나 무효면 비로그인으로 둔다.
// 역할(role)은 토큰에 넣지 않고 매번 DB에서 읽어, 관리자 권한 변경이 바로 반영되게 한다.
export async function loadUser(req, _res, next) {
  req.user = null;
  const token = req.cookies?.[COOKIE_NAME];
  const session = token ? verifyToken(token) : null;
  if (session) {
    const user = await findUserById(session.userId);
    // pca 가 비밀번호 변경 시각과 같아야 로그인으로 본다. 클레임이 없는 옛 토큰은 verifyToken 이 거절한다.
    if (user && Number(user.password_changed_ms) === session.pca) req.user = user;
  }
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) throw unauthorized();
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) throw unauthorized();
  if (req.user.role !== 'admin') throw forbidden('관리자만 사용할 수 있습니다.');
  next();
}
