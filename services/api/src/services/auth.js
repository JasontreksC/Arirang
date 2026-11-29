import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export const COOKIE_NAME = 'arirang_token';
const TOKEN_TTL_SEC = 7 * 24 * 60 * 60;
const BCRYPT_COST = 10;

// 존재하지 않는 이메일로 로그인할 때도 같은 시간만큼 해시 비교를 해서, 응답 시간으로 가입 여부가 드러나지 않게 한다
const DUMMY_HASH = bcrypt.hashSync('arirang-dummy-password', BCRYPT_COST);

export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password, hash) {
  try {
    return await bcrypt.compare(password, hash ?? DUMMY_HASH);
  } catch {
    // 데모 계정처럼 로그인용이 아닌 해시 값은 비교 자체가 실패한다
    return false;
  }
}

// pca 는 password_changed_at 의 유닉스 밀리초. 비밀번호가 바뀌면 이전 토큰은 맞지 않는다.
export function signToken(userId, passwordChangedMs) {
  const pca = Number(passwordChangedMs);
  if (!Number.isSafeInteger(pca) || pca <= 0) {
    throw new Error('password_changed_ms 가 없습니다');
  }
  return jwt.sign({ sub: String(userId), pca }, config.jwtSecret, { algorithm: 'HS256', expiresIn: TOKEN_TTL_SEC });
}

export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    const userId = Number(payload.sub);
    const pca = Number(payload.pca);
    if (!Number.isSafeInteger(userId) || userId <= 0) return null;
    if (!Number.isSafeInteger(pca) || pca <= 0) return null;
    return { userId, pca };
  } catch {
    return null;
  }
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: TOKEN_TTL_SEC * 1000,
  };
}
