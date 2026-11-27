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

const mbMinIntervalMs = Number(process.env.MB_MIN_INTERVAL_MS ?? 1100);
if (!(mbMinIntervalMs >= 1100)) {
  // MusicBrainz 레이트리밋(평균 1 req/s)을 넘지 않게 하한을 강제한다(AGENTS 6장)
  throw new Error('MB_MIN_INTERVAL_MS 는 1100 이상이어야 합니다');
}

export const config = Object.freeze({
  port: Number(process.env.PORT ?? 4001),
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
  internalToken: required('INTERNAL_API_TOKEN'),
  musicbrainz: Object.freeze({
    userAgent: required('MB_USER_AGENT'),
    minIntervalMs: mbMinIntervalMs,
  }),
  itunesEnabled: bool('ITUNES_ENABLED', true),
  maniadbEnabled: bool('MANIADB_ENABLED', false),
  chart: Object.freeze({
    cronDaily: process.env.CHART_CRON_DAILY ?? '10 0 * * *',
    cronWeekly: process.env.CHART_CRON_WEEKLY ?? '20 0 * * 1',
    cronMonthly: process.env.CHART_CRON_MONTHLY ?? '30 0 1 * *',
    timezone: process.env.CHART_TIMEZONE ?? 'Asia/Seoul',
    minVotes: Number(process.env.CHART_MIN_VOTES ?? 3),
  }),
});
