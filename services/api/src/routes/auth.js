import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { conflict, HttpError } from '../lib/errors.js';
import { user as formatUser } from '../lib/format.js';
import { findUserForLogin, insertUser } from '../db/users.js';
import { COOKIE_NAME, cookieOptions, hashPassword, signToken, verifyPassword } from '../services/auth.js';

export const authRouter = Router();

// DB의 CHECK·UNIQUE 와 같은 규칙을 앱에서도 먼저 검사한다(중복 검증, AGENTS 5-3)
const signupSchema = z.object({
  email: z.email('이메일 형식이 아닙니다.').max(255),
  // bcrypt 는 72바이트까지만 쓰므로 상한을 둔다
  password: z.string().min(8, '비밀번호는 8자 이상이어야 합니다.').max(72, '비밀번호는 72자 이하여야 합니다.'),
  nickname: z.string().trim().min(2, '닉네임은 2자 이상이어야 합니다.').max(30, '닉네임은 30자 이하여야 합니다.'),
});

const loginSchema = z.object({
  email: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(72),
});

function setSession(res, userId) {
  res.cookie(COOKIE_NAME, signToken(userId), cookieOptions());
}

authRouter.post('/auth/signup', async (req, res) => {
  const input = parse(signupSchema, req.body);
  let created;
  try {
    created = await insertUser({ email: input.email, passwordHash: await hashPassword(input.password), nickname: input.nickname });
  } catch (err) {
    if (err.errno === 1062) {
      throw err.sqlMessage?.includes('uq_users_nickname')
        ? conflict('nickname_taken', '이미 사용 중인 닉네임입니다.')
        : conflict('email_taken', '이미 가입된 이메일입니다.');
    }
    throw err;
  }
  setSession(res, created.user_id);
  res.status(201).json({ user: formatUser(created) });
});

authRouter.post('/auth/login', async (req, res) => {
  const input = parse(loginSchema, req.body);
  const found = await findUserForLogin(input.email);
  const ok = await verifyPassword(input.password, found?.password_hash);
  if (!found || !ok) {
    throw new HttpError(401, 'invalid_credentials', '이메일 또는 비밀번호가 올바르지 않습니다.');
  }
  setSession(res, found.user_id);
  res.json({ user: formatUser(found) });
});

authRouter.post('/auth/logout', (_req, res) => {
  const { maxAge: _maxAge, ...opts } = cookieOptions();
  res.clearCookie(COOKIE_NAME, opts);
  res.status(204).end();
});

authRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: formatUser(req.user) });
});
