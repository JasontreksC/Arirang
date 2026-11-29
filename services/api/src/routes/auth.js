import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../lib/errors.js';
import { user as formatUser } from '../lib/format.js';
import { findUserForLogin } from '../db/users.js';
import { COOKIE_NAME, cookieOptions, signToken, verifyPassword } from '../services/auth.js';
import {
  requestPasswordReset,
  requestSignup,
  resendSignup,
  resetPassword,
  verifySignup,
} from '../services/emailAuth.js';

export const authRouter = Router();

const emailSchema = z.email('이메일 형식이 아닙니다.').max(255).transform((value) => value.trim().toLowerCase());
const passwordSchema = z.string().min(8, '비밀번호는 8자 이상이어야 합니다.').max(72, '비밀번호는 72자 이하여야 합니다.');
const codeSchema = z.string().regex(/^\d{6}$/, '코드는 6자리 숫자입니다.');

// DB의 CHECK·UNIQUE 와 같은 규칙을 앱에서도 먼저 검사한다(중복 검증, AGENTS 5-3)
const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  nickname: z.string().trim().min(2, '닉네임은 2자 이상이어야 합니다.').max(30, '닉네임은 30자 이하여야 합니다.'),
});

const loginSchema = z.object({
  email: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(72),
});

const verifySchema = z.object({
  email: emailSchema,
  code: codeSchema,
});

const resendSchema = z.object({
  email: emailSchema,
});

const forgotSchema = z.object({
  email: emailSchema,
});

const resetSchema = z.object({
  email: emailSchema,
  code: codeSchema,
  password: passwordSchema,
});

function clientIp(req) {
  return String(req.ip || '').slice(0, 45);
}

function setSession(res, user) {
  res.cookie(COOKIE_NAME, signToken(user.user_id, user.password_changed_ms), cookieOptions());
}

authRouter.post('/auth/signup', async (req, res) => {
  const input = parse(signupSchema, req.body);
  const created = await requestSignup({ ...input, ip: clientIp(req) });
  res.status(202).json(created);
});

authRouter.post('/auth/verify', async (req, res) => {
  const input = parse(verifySchema, req.body);
  const user = await verifySignup({ ...input, ip: clientIp(req) });
  setSession(res, user);
  res.json({ user: formatUser(user) });
});

authRouter.post('/auth/verify/resend', async (req, res) => {
  const input = parse(resendSchema, req.body);
  res.json(await resendSignup({ email: input.email, ip: clientIp(req) }));
});

authRouter.post('/auth/login', async (req, res) => {
  const input = parse(loginSchema, req.body);
  const found = await findUserForLogin(input.email.trim().toLowerCase());
  const ok = await verifyPassword(input.password, found?.password_hash);
  if (!found || !ok) {
    throw new HttpError(401, 'invalid_credentials', '이메일 또는 비밀번호가 올바르지 않습니다.');
  }
  if (!found.email_verified_at) {
    throw new HttpError(403, 'email_unverified', '이메일 인증이 필요합니다.');
  }
  setSession(res, found);
  res.json({ user: formatUser(found) });
});

authRouter.post('/auth/password/forgot', async (req, res) => {
  const input = parse(forgotSchema, req.body);
  res.json(await requestPasswordReset({ email: input.email, ip: clientIp(req) }));
});

authRouter.post('/auth/password/reset', async (req, res) => {
  const input = parse(resetSchema, req.body);
  res.json(await resetPassword({ ...input, ip: clientIp(req) }));
});

authRouter.post('/auth/logout', (_req, res) => {
  const { maxAge: _maxAge, ...opts } = cookieOptions();
  res.clearCookie(COOKIE_NAME, opts);
  res.status(204).end();
});

authRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: formatUser(req.user) });
});
