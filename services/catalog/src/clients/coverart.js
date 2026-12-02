import { createThrottle, sleep } from './throttle.js';

export { findItunesCover } from './itunes.js';

// 커버는 이미지 파일을 저장하지 않고 URL만 저장한다(AGENTS 6장).

// Cover Art Archive: 문서상 레이트리밋은 없지만 예의상 요청 간격을 둔다
const caaSchedule = createThrottle(500);

// release-group 대표(front) 이미지가 있으면 500px URL을 돌려준다. 있으면 archive.org 로 리다이렉트(307), 없으면 404
export async function findCaaCover(releaseGroupMbid) {
  const url = `https://coverartarchive.org/release-group/${encodeURIComponent(releaseGroupMbid)}/front-500`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let res;
    try {
      res = await caaSchedule(() => fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10_000) }));
    } catch {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (res.status === 404) return null;
    if (res.status >= 300 && res.status < 400) return url;
    if (res.ok) return url;
    if (res.status < 500) return null;
    await sleep(1000 * 2 ** attempt);
  }
  return null;
}

