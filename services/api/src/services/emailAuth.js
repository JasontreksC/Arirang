import { createHmac, randomInt } from 'node:crypto';
import { config } from '../config.js';
import { consumeEmailCode, issueEmailCode } from '../db/emailCodes.js';
import { insertEmailDelivery } from '../db/emailDeliveries.js';
import {
  findUserForLogin,
  insertUser,
  markEmailVerified,
  updatePassword,
  updateUnverifiedSignup,
} from '../db/users.js';
import { HttpError, badRequest, conflict, tooMany } from '../lib/errors.js';
import { hashPassword } from './auth.js';
import { sendTemplate } from './mailerClient.js';
import { enforceRateLimit } from './rateLimit.js';

const HOUR_MS = 60 * 60 * 1000;
const TEN_MIN_MS = 10 * 60 * 1000;

// 코드 HMAC 은 JWT_SECRET 을 재사용한다. 평문은 DB·로그에 남기지 않는다.
function newCode() {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

function hashCode(userId, purpose, code) {
  return createHmac('sha256', config.jwtSecret).update(`${purpose}\0${userId}\0${code}`).digest('hex');
}

function maskEmail(email) {
  const at = email.indexOf('@');
  if (at < 1) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const name = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  const head = (part) => (part.length <= 1 ? '*' : `${part[0]}***`);
  return `${head(local)}@${head(name)}${tld}`.slice(0, 255);
}

function limitIp(ip, action, limit, windowMs) {
  enforceRateLimit(`auth:${action}:${ip || 'unknown'}`, limit, windowMs);
}

function codeError(result) {
  if (result.status === 'expired') return badRequest('code_expired', '코드가 만료되었습니다.');
  if (result.status === 'too_many_attempts') return badRequest('too_many_attempts', '시도 횟수를 초과했습니다.');
  if (result.status === 'mismatch') {
    return badRequest('invalid_code', '코드가 올바르지 않습니다.', { attemptsLeft: result.attemptsLeft });
  }
  return badRequest('invalid_code', '코드가 올바르지 않습니다.');
}

function duplicateUser(err) {
  if (err?.errno !== 1062) return null;
  return err.sqlMessage?.includes('uq_users_nickname')
    ? conflict('nickname_taken', '이미 사용 중인 닉네임입니다.')
    : conflict('email_taken', '이미 가입된 이메일입니다.');
}

// 코드 행은 프로시저가 만든 뒤에 메일을 보낸다. 실패해도 쿨다운은 이미 시작된다.
async function deliver({ userId, email, purpose, code }) {
  const template = purpose === 'signup' ? 'signup_verify' : 'password_reset';
  try {
    const sent = await sendTemplate({ template, to: email, code });
    await insertEmailDelivery({
      userId,
      purpose,
      recipientMasked: maskEmail(email),
      providerMessageId: sent.messageId,
      status: sent.status,
    });
    return sent;
  } catch (err) {
    const errorCode = err instanceof HttpError ? err.code : 'email_unavailable';
    await insertEmailDelivery({
      userId,
      purpose,
      recipientMasked: maskEmail(email),
      status: 'failed',
      errorCode: String(errorCode).slice(0, 64),
    }).catch(() => {});
    throw err;
  }
}

async function issueAndMaybeSend({ userId, email, purpose, ip, uniform }) {
  const code = newCode();
  const issued = await issueEmailCode({
    userId,
    purpose,
    codeHash: hashCode(userId, purpose, code),
    requestIp: ip,
  });
  if (issued.status !== 'issued') {
    if (uniform) return { status: 'accepted', retryAfterSec: 60 };
    if (issued.status === 'cooldown') {
      throw tooMany('resend_cooldown', '잠시 후 다시 보낼 수 있습니다.', { retryAfterSec: issued.retryAfterSec });
    }
    throw tooMany('rate_limited', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', {
      retryAfterSec: issued.retryAfterSec || 3600,
    });
  }
  if (uniform) {
    try {
      await deliver({ userId, email, purpose, code });
    } catch (err) {
      console.error(`[auth] ${purpose} 발송 실패: ${err.code ?? err.name ?? 'error'}`);
    }
    return { status: 'accepted', retryAfterSec: 60 };
  }
  await deliver({ userId, email, purpose, code });
  return { status: 'accepted', retryAfterSec: issued.retryAfterSec || 60 };
}

export async function requestSignup({ email, password, nickname, ip }) {
  limitIp(ip, 'signup', 30, HOUR_MS);
  const passwordHash = await hashPassword(password);
  let user = await findUserForLogin(email);
  if (user?.email_verified_at) throw conflict('email_taken', '이미 가입된 이메일입니다.');

  let fresh = false;
  if (!user) {
    try {
      user = await insertUser({ email, passwordHash, nickname });
      fresh = true;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const dup = duplicateUser(err);
      if (!dup) throw err;
      if (dup.code === 'nickname_taken') throw dup;
      user = await findUserForLogin(email);
      if (!user || user.email_verified_at) throw dup;
    }
  }

  if (!fresh) {
    try {
      const updated = await updateUnverifiedSignup({ userId: user.user_id, passwordHash, nickname });
      if (!updated) {
        const again = await findUserForLogin(email);
        if (!again || again.email_verified_at) throw conflict('email_taken', '이미 가입된 이메일입니다.');
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const dup = duplicateUser(err);
      if (dup) throw dup;
      throw err;
    }
  }

  const sent = await issueAndMaybeSend({
    userId: user.user_id,
    email: user.email,
    purpose: 'signup',
    ip,
    uniform: false,
  });
  return { status: 'verification_required', retryAfterSec: sent.retryAfterSec };
}

export async function verifySignup({ email, code, ip }) {
  limitIp(ip, 'verify', 60, TEN_MIN_MS);
  const user = await findUserForLogin(email);
  if (!user || user.email_verified_at) throw badRequest('invalid_code', '코드가 올바르지 않습니다.');
  const result = await consumeEmailCode({
    userId: user.user_id,
    purpose: 'signup',
    codeHash: hashCode(user.user_id, 'signup', code),
  });
  if (result.status !== 'ok') throw codeError(result);
  const verified = await markEmailVerified(user.user_id);
  if (!verified) throw badRequest('invalid_code', '코드가 올바르지 않습니다.');
  return verified;
}

export async function resendSignup({ email, ip }) {
  limitIp(ip, 'resend', 30, HOUR_MS);
  const user = await findUserForLogin(email);
  if (!user || user.email_verified_at) return { status: 'accepted', retryAfterSec: 60 };
  return issueAndMaybeSend({
    userId: user.user_id,
    email: user.email,
    purpose: 'signup',
    ip,
    uniform: false,
  });
}

// 계정이 없어도, 미인증이어도, 발송이 막혀도 같은 본문을 돌려준다.
export async function requestPasswordReset({ email, ip }) {
  limitIp(ip, 'forgot', 30, HOUR_MS);
  const user = await findUserForLogin(email);
  if (!user || !user.email_verified_at) return { status: 'accepted', retryAfterSec: 60 };
  return issueAndMaybeSend({
    userId: user.user_id,
    email: user.email,
    purpose: 'password_reset',
    ip,
    uniform: true,
  });
}

export async function resetPassword({ email, code, password, ip }) {
  limitIp(ip, 'reset', 60, TEN_MIN_MS);
  const user = await findUserForLogin(email);
  if (!user || !user.email_verified_at) throw badRequest('invalid_code', '코드가 올바르지 않습니다.');
  const result = await consumeEmailCode({
    userId: user.user_id,
    purpose: 'password_reset',
    codeHash: hashCode(user.user_id, 'password_reset', code),
  });
  if (result.status !== 'ok') throw codeError(result);
  const ok = await updatePassword(user.user_id, await hashPassword(password));
  if (!ok) throw badRequest('invalid_code', '코드가 올바르지 않습니다.');
  return { status: 'reset' };
}
