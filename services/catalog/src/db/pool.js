import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { config } from '../config.js';

function sslOptions() {
  if (!config.db.ssl) return undefined;
  if (!config.db.sslCaPath) {
    throw new Error('DB_SSL=true 이면 DB_SSL_CA_PATH 가 필요합니다');
  }
  // SSH 터널을 거치면 접속 호스트명(db-tunnel)이 RDS 인증서 이름과 달라 호스트명 검증은 하지 않는다.
  // 대신 RDS CA 체인 검증(rejectUnauthorized)으로 상대가 RDS 인증서를 가졌는지 확인한다.
  return { ca: fs.readFileSync(config.db.sslCaPath, 'utf8'), rejectUnauthorized: true };
}

export const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  ssl: sslOptions(),
  charset: 'UTF8MB4_0900_AI_CI',
  timezone: config.db.timezone,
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
