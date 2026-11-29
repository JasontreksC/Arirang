// 설정은 환경변수로만 받는다. Resend 키는 이 서비스에만 둔다.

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
  port: Number(process.env.PORT ?? 4002),
  internalToken: required('INTERNAL_API_TOKEN'),
  resendApiKey: required('RESEND_API_KEY'),
  resendFrom: required('RESEND_FROM'),
  // 운영 기본값은 꺼짐. 켜면 Resend 를 호출하지 않는다.
  dryRun: bool('MAILER_DRY_RUN', false),
});
