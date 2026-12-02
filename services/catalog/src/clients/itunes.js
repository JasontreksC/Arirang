import { config } from '../config.js';
import { createThrottle, ExternalApiError, sleep } from './throttle.js';

// 커버 조회와 미리듣기 조회가 같은 줄을 쓴다. Apple 은 분당 약 20회를 넘기면 429 뿐 아니라 403 도 준다.
// 이 환경에서는 country=KR 이 항상 0건이라 US 스토어만 쓴다. 한글 검색어도 US 에서 동작한다.
const itunesSchedule = createThrottle(config.itunesMinIntervalMs);
const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000];

export function isValidPreviewUrl(url) {
  return typeof url === 'string' && url.startsWith('https://') && url.length <= 500;
}

// artworkUrl100 의 100x100bb 를 600x600 으로 바꾼다. 파일은 저장하지 않고 https URL 만 받는다.
export function upgradeArtworkUrl(url) {
  if (typeof url !== 'string' || url === '') return null;
  const upgraded = url.replace(/\/\d+x\d+bb\./, '/600x600bb.');
  return isValidPreviewUrl(upgraded) ? upgraded : null;
}

function httpsOrNull(url) {
  return isValidPreviewUrl(url) ? url : null;
}

function parseRetryAfter(header) {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 180_000);
  const when = Date.parse(header);
  if (Number.isFinite(when)) return Math.min(Math.max(0, when - Date.now()), 180_000);
  return null;
}

async function fetchItunesJson(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': config.musicbrainz.userAgent,
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new ExternalApiError(`iTunes 네트워크 오류: ${err.name}`, { status: 0, retryable: true });
  }
  if (!res.ok) {
    const retryable = res.status === 403 || res.status === 429 || res.status >= 500;
    const error = new ExternalApiError(`iTunes HTTP ${res.status}`, { status: res.status, retryable });
    error.retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
    throw error;
  }
  try {
    return await res.json();
  } catch {
    throw new ExternalApiError('iTunes 응답이 JSON이 아닙니다', { status: res.status, retryable: true });
  }
}

// 403·429·5xx·네트워크 오류는 15초→30초→60초→120초. Retry-After 가 더 길면 그 시간을 따른다.
async function withItunesRetry(fn) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!err.retryable || attempt >= BACKOFF_MS.length) throw err;
      const wait = Math.max(BACKOFF_MS[attempt], err.retryAfterMs ?? 0);
      console.warn(`[itunes] ${err.message}. ${Math.round(wait / 1000)}초 후 재시도 (${attempt + 1}/${BACKOFF_MS.length})`);
      await sleep(wait);
    }
  }
}

async function getJson(url) {
  const data = await withItunesRetry(() => itunesSchedule(() => fetchItunesJson(url)));
  return data ?? { resultCount: 0, results: [] };
}

function searchUrl(params) {
  const qs = new URLSearchParams({ country: 'US', ...params });
  return `https://itunes.apple.com/search?${qs}`;
}

// id 목록의 쉼표는 인코딩하지 않는다. Apple lookup 은 id=1,2,3 형태를 받는다.
function lookupUrl(id, params) {
  const qs = new URLSearchParams({ country: 'US', ...params });
  return `https://itunes.apple.com/lookup?id=${id}&${qs}`;
}

function normalizeArtist(row) {
  return {
    artistId: Number(row.artistId) || null,
    artistName: row.artistName ?? '',
    primaryGenreName: row.primaryGenreName ?? '',
  };
}

function normalizeCollection(row) {
  return {
    collectionId: Number(row.collectionId) || null,
    collectionName: row.collectionName ?? '',
    artistId: Number(row.artistId) || null,
    artistName: row.artistName ?? '',
    releaseDate: row.releaseDate ?? null,
    trackCount: Number(row.trackCount) || null,
    artworkUrl100: row.artworkUrl100 ?? null,
    artworkUrl600: upgradeArtworkUrl(row.artworkUrl100),
  };
}

function normalizeSong(row) {
  return {
    kind: row.kind ?? 'song',
    artistId: Number(row.artistId) || null,
    artistName: row.artistName ?? '',
    collectionId: Number(row.collectionId) || null,
    collectionName: row.collectionName ?? '',
    trackId: Number(row.trackId) || null,
    trackName: row.trackName ?? '',
    trackNumber: Number.isFinite(Number(row.trackNumber)) ? Number(row.trackNumber) : null,
    trackTimeMillis: Number.isFinite(Number(row.trackTimeMillis)) ? Number(row.trackTimeMillis) : null,
    previewUrl: httpsOrNull(row.previewUrl),
    trackViewUrl: httpsOrNull(row.trackViewUrl),
    releaseDate: row.releaseDate ?? null,
    primaryGenreName: row.primaryGenreName ?? '',
    artworkUrl100: row.artworkUrl100 ?? null,
    artworkUrl600: upgradeArtworkUrl(row.artworkUrl100),
  };
}

function songsOf(data) {
  return (data?.results ?? [])
    .filter((row) => row.wrapperType === 'track' && row.kind === 'song')
    .map(normalizeSong);
}

export async function searchItunesArtists(term, limit = 5) {
  const data = await getJson(searchUrl({ term, entity: 'musicArtist', limit: String(limit) }));
  return (data.results ?? [])
    .filter((row) => row.wrapperType === 'artist' && row.artistId)
    .map(normalizeArtist);
}

export async function searchItunesSongs(term, limit = 10) {
  const data = await getJson(searchUrl({ term, entity: 'song', limit: String(limit) }));
  return songsOf(data);
}

export async function searchItunesAlbums(term, limit = 10) {
  const data = await getJson(searchUrl({ term, entity: 'album', limit: String(limit) }));
  return (data.results ?? [])
    .filter((row) => row.wrapperType === 'collection')
    .map(normalizeCollection);
}

// 저장된 iTunes 곡 id 로 커버를 찾는다. lookup 은 50개씩, 미리듣기와 같은 스로틀을 쓴다.
export async function lookupItunesTracksByIds(trackIds) {
  const ids = [...new Set(
    (trackIds ?? []).map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0),
  )];
  const songs = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50).join(',');
    const data = await getJson(lookupUrl(batch, {}));
    for (const row of data.results ?? []) {
      if (row.wrapperType !== 'track') continue;
      songs.push(normalizeSong(row));
    }
  }
  return songs;
}

export async function lookupItunesArtistAlbums(artistId) {
  const data = await getJson(lookupUrl(artistId, { entity: 'album', limit: '200' }));
  return (data.results ?? [])
    .filter((row) => row.wrapperType === 'collection' && row.collectionId)
    .map(normalizeCollection);
}

export async function lookupItunesArtistSongs(artistId) {
  const data = await getJson(lookupUrl(artistId, { entity: 'song', limit: '200' }));
  return songsOf(data);
}

// 객체 배열은 20장·수록곡 150곡 한도로 묶고, 숫자 id 만 오면 예전처럼 10개씩 묶는다.
export function packCollectionBatches(items) {
  const batches = [];
  let ids = [];
  let tracks = 0;
  for (const item of items ?? []) {
    const id = Number(item?.collectionId ?? item);
    if (!id) continue;
    const count = Number(item?.trackCount) > 0 ? Number(item.trackCount) : 10;
    const overflow = ids.length > 0 && (ids.length >= 20 || tracks + count > 150);
    if (overflow) {
      batches.push(ids);
      ids = [];
      tracks = 0;
    }
    ids.push(id);
    tracks += count;
  }
  if (ids.length) batches.push(ids);
  return batches;
}

export async function lookupItunesCollectionsSongs(collectionsOrIds) {
  const list = collectionsOrIds ?? [];
  if (!list.length) return [];
  const objectMode = typeof list[0] === 'object' && list[0] !== null;
  const songs = [];
  if (!objectMode) {
    const ids = [...new Set(list.map((id) => Number(id)).filter((id) => id > 0))];
    for (let i = 0; i < ids.length; i += 10) {
      const batch = ids.slice(i, i + 10).join(',');
      const data = await getJson(lookupUrl(batch, { entity: 'song' }));
      songs.push(...songsOf(data));
    }
    return songs;
  }
  const seen = new Set();
  const items = [];
  for (const item of list) {
    const id = Number(item?.collectionId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push({ collectionId: id, trackCount: Number(item.trackCount) || null });
  }
  for (const batch of packCollectionBatches(items)) {
    const data = await getJson(lookupUrl(batch.join(','), { entity: 'song' }));
    songs.push(...songsOf(data));
  }
  return songs;
}

// 커버는 이미지 파일을 저장하지 않고 URL 만 고친다. 미리듣기와 같은 스로틀을 탄다.
export async function findItunesCover(artist, title) {
  if (!config.itunesEnabled) return null;
  try {
    const hits = await searchItunesSongs(`${artist} ${title}`, 5);
    const hit = hits.find((row) => row.artworkUrl100);
    return hit ? upgradeArtworkUrl(hit.artworkUrl100) : null;
  } catch (err) {
    console.warn(`[itunes] 커버 조회 실패: ${err.message}`);
    return null;
  }
}
