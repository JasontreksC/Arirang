// 외부 API 요청을 한 줄로 세워 최소 간격을 지킨다(MusicBrainz 평균 1 req/s, AGENTS 6장).
// 여러 작업이 동시에 불러도 앞 요청이 끝나고 간격이 지난 뒤에 다음 요청이 나간다.
export function createThrottle(minIntervalMs) {
  let chain = Promise.resolve();
  let lastAt = 0;
  return function schedule(task) {
    const run = chain.then(async () => {
      const wait = lastAt + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await task();
      } finally {
        lastAt = Date.now();
      }
    });
    chain = run.catch(() => {});
    return run;
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 503·429·네트워크 오류는 지수 백오프로 다시 시도한다
export async function withRetry(fn, { retries = 4, baseMs = 2000 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!err.retryable || attempt >= retries) throw err;
      await sleep(baseMs * 2 ** attempt);
    }
  }
}

export class ExternalApiError extends Error {
  constructor(message, { status, retryable }) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

// 상태 코드로 재시도 여부를 판단하는 fetch 래퍼
export async function fetchJson(url, { headers, timeoutMs = 15_000 } = {}) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new ExternalApiError(`network: ${err.name}`, { status: 0, retryable: true });
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new ExternalApiError(`HTTP ${res.status}`, { status: res.status, retryable: res.status === 503 || res.status === 429 || res.status >= 500 });
  }
  return res.json();
}
