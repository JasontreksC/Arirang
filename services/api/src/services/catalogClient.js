import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

// api → catalog 내부 호출. 외부 API는 catalog 만 부른다(AGENTS 3장).
async function call(method, path, body, timeoutMs = 10_000) {
  let res;
  try {
    res = await fetch(`${config.catalogUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Internal-Token': config.internalToken },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    console.error(`[catalog] ${method} ${path} 호출 실패:`, err.name);
    throw new HttpError(502, 'catalog_unavailable', '카탈로그 서비스에 연결할 수 없습니다.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 400) throw new HttpError(400, data.error ?? 'bad_request', data.message);
    console.error(`[catalog] ${method} ${path} → ${res.status}`, data.error);
    throw new HttpError(502, 'catalog_unavailable', '카탈로그 서비스 처리 중 오류가 발생했습니다.');
  }
  return data;
}

export function requestSearchImport(query, requestedBy) {
  return call('POST', '/internal/import/search', { query, requestedBy });
}

// 차트 집계는 프로시저 호출이라 오래 걸릴 수 있어 타임아웃을 넉넉히 둔다
export function requestChartBuild(chartType, date) {
  return call('POST', '/internal/charts/build', { chartType, date }, 60_000);
}
