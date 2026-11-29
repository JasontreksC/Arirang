import { pool } from './pool.js';

const USER_COLUMNS = 'user_id, email, nickname, role';

export async function findUserById(userId) {
  const [rows] = await pool.query(`SELECT ${USER_COLUMNS} FROM users WHERE user_id = ?`, [userId]);
  return rows[0] ?? null;
}

// 로그인용: 비밀번호 해시까지 읽는다. email 은 ai_ci 콜레이션이라 대소문자를 무시하고 찾는다
export async function findUserForLogin(email) {
  const [rows] = await pool.query(`SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = ?`, [email]);
  return rows[0] ?? null;
}

// 중복 이메일·닉네임은 UNIQUE 제약이 막는다. 어느 제약에 걸렸는지 호출자가 구분할 수 있게 오류를 그대로 던진다
export async function insertUser({ email, passwordHash, nickname }) {
  const [result] = await pool.query(
    'INSERT INTO users (email, password_hash, nickname) VALUES (?, ?, ?)',
    [email, passwordHash, nickname],
  );
  return findUserById(result.insertId);
}
