import mysql from 'mysql2/promise';
import { config } from '../config.js';

// MVP 단계에서는 DB 접속에 TLS를 쓰지 않는다(RFP 0장). 로컬 PC는 SSH 터널이 PC→배스천 구간을 암호화한다.
export const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  charset: 'UTF8MB4_0900_AI_CI',
  timezone: config.db.timezone,
  // DATE 는 'YYYY-MM-DD' 문자열 그대로, DECIMAL(평균·점수)은 숫자로 받는다
  dateStrings: ['DATE'],
  decimalNumbers: true,
  connectTimeout: 5000,
  waitForConnections: true,
  connectionLimit: 10,
  enableKeepAlive: true,
});

// 세션 타임존을 KST로 맞춰 DEFAULT CURRENT_TIMESTAMP 와 차트 기간 경계를 일치시킨다
pool.pool.on('connection', (conn) => {
  conn.query('SET time_zone = ?', [config.db.timezone], (err) => {
    if (err) console.error('[db] time_zone 설정 실패:', err.code ?? err.message);
  });
});

// 헬스체크용 DB 확인. DB가 죽어도 프로세스 자체는 살아 있게 결과만 돌려준다
export async function pingDb(timeoutMs = 2000) {
  let timer;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    return 'ok';
  } catch {
    return 'error';
  } finally {
    clearTimeout(timer);
  }
}
