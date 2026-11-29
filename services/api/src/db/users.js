import { pool } from './pool.js';

// password_changed_ms 는 JWT pca 와 그대로 비교한다. 세션 타임존에서 유닉스 밀리초로 읽는다.
const USER_COLUMNS = `user_id, email, nickname, role, email_verified_at,
  CAST(ROUND(UNIX_TIMESTAMP(password_changed_at) * 1000) AS UNSIGNED) AS password_changed_ms`;

export async function findUserById(userId) {
  const [rows] = await pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE user_id = ?`, [userId]);
  return rows[0] ?? null;
}

// 로그인용: 비밀번호 해시까지 읽는다. email 은 ai_ci 콜레이션이라 대소문자를 무시하고 찾는다
export async function findUserForLogin(email) {
  const [rows] = await pool.query(`SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = ?`, [email]);
  return rows[0] ?? null;
}

// 중복 이메일·닉네임은 UNIQUE 제약이 막는다. 어느 제약에 걸렸는지 호출자가 구분할 수 있게 오류를 그대로 던진다.
// email_verified_at 은 기본 NULL. 인증 시각은 코드 확인 후에만 채운다.
export async function insertUser({ email, passwordHash, nickname }) {
  const [result] = await pool.query(
    'INSERT INTO users (email, password_hash, nickname) VALUES (?, ?, ?)',
    [email, passwordHash, nickname],
  );
  return findUserById(result.insertId);
}

// 미인증 행만 비밀번호·닉네임을 바꾼다. 비밀번호 변경 시각은 트리거가 올린다.
export async function updateUnverifiedSignup({ userId, passwordHash, nickname }) {
  const [result] = await pool.query(
    `UPDATE users
        SET password_hash = ?, nickname = ?
      WHERE user_id = ? AND email_verified_at IS NULL`,
    [passwordHash, nickname, userId],
  );
  return result.affectedRows === 1;
}

export async function markEmailVerified(userId) {
  const [result] = await pool.query(
    `UPDATE users
        SET email_verified_at = CURRENT_TIMESTAMP(3)
      WHERE user_id = ? AND email_verified_at IS NULL`,
    [userId],
  );
  if (result.affectedRows !== 1) return null;
  return findUserById(userId);
}

export async function updatePassword(userId, passwordHash) {
  const [result] = await pool.query(
    `UPDATE users
        SET password_hash = ?
      WHERE user_id = ? AND email_verified_at IS NOT NULL`,
    [passwordHash, userId],
  );
  return result.affectedRows === 1;
}
