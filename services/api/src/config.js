// 설정은 환경변수로만 받는다(AGENTS 3장). 필수값이 없으면 기동 단계에서 바로 실패시킨다.

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`환경변수 ${name} 가 필요합니다`);
  }
  return value;
}

function bool(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return value === 'true' || value === '1';
}

export const config = Object.freeze({
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'production',
  db: Object.freeze({
    host: required('DB_HOST'),
    port: Number(process.env.DB_PORT ?? 3306),
    database: required('DB_NAME'),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
    ssl: bool('DB_SSL', true),
    sslCaPath: process.env.DB_SSL_CA_PATH,
    timezone: process.env.DB_TIMEZONE ?? '+09:00',
  }),
  jwtSecret: required('JWT_SECRET'),
  cookieSecure: bool('COOKIE_SECURE', false),
  internalToken: required('INTERNAL_API_TOKEN'),
  catalogUrl: required('CATALOG_URL'),
});
