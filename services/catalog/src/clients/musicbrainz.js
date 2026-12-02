import { config } from '../config.js';
import { createThrottle, fetchJson, withRetry } from './throttle.js';

// MusicBrainz Web Service v2 (https://musicbrainz.org/doc/MusicBrainz_API)
// 모든 요청에 연락처가 든 User-Agent 를 붙이고, 큐로 직렬화해 1.1초 이상 간격을 둔다(AGENTS 6장).
const BASE = 'https://musicbrainz.org/ws/2';
const schedule = createThrottle(config.musicbrainz.minIntervalMs);

function get(path, params, timeoutMs = 15_000) {
  const qs = new URLSearchParams({ ...params, fmt: 'json' });
  // inc 의 + 는 공백으로 읽히지 않게 그대로 둔다(MusicBrainz 서브쿼리 구분자)
  const query = qs.toString().replace(/%2B/g, '+');
  const url = `${BASE}${path}?${query}`;
  return withRetry(() => schedule(() => fetchJson(url, {
    headers: { 'User-Agent': config.musicbrainz.userAgent, Accept: 'application/json' },
    timeoutMs,
  })));
}

// Lucene 특수문자 이스케이프(사용자 입력을 쿼리 문법으로 해석하지 않게)
export function luceneEscape(text) {
  return text.replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');
}

export async function searchRecordings(query, limit = 10) {
  const data = await get('/recording', { query, limit: String(limit) });
  return data?.recordings ?? [];
}

// 아티스트 유형·국가·별칭(한글 표기 찾기용)
export function lookupArtist(mbid) {
  return get(`/artist/${encodeURIComponent(mbid)}`, { inc: 'aliases' });
}

// 별칭을 포함해 아티스트를 찾는다. 확정은 호출 쪽(국가 KR·점수)에서 한다.
export async function searchArtists(name, limit = 8) {
  const term = luceneEscape(name);
  const data = await get('/artist', {
    query: `artist:"${term}" OR alias:"${term}"`,
    limit: String(limit),
  });
  return data?.artists ?? [];
}

// 아티스트의 발매를 페이지로 받는다.
// release-group browse 는 inc=releases 가 400 이라, 여기서 release-group·수록곡을 한 번에 받는다.
export async function browseReleasesByArtist(artistMbid, offset, limit = 10) {
  const data = await get('/release', {
    artist: artistMbid,
    inc: 'release-groups+artist-credits+media+recordings+isrcs',
    limit: String(limit),
    offset: String(offset),
  }, 45_000);
  if (!data) return { releases: [], count: 0, missing: true };
  return {
    releases: data.releases ?? [],
    count: data['release-count'] ?? 0,
    missing: false,
  };
}

// 대표 릴리스 1건의 수록곡. inc 로 녹음·크레딧·ISRC·매체를 한 요청에 받는다.
export function lookupRelease(mbid) {
  return get(`/release/${encodeURIComponent(mbid)}`, {
    inc: 'artists+recordings+artist-credits+isrcs+media',
  }, 45_000);
}
