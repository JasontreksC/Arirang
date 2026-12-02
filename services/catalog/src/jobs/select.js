// 추적 아티스트·릴리스 그룹을 고르는 순수 함수. 네트워크와 DB 를 부르지 않는다.

const HANGUL = /[ㄱ-ㆎ가-힣]/;
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PRIMARY = new Set(['album', 'single', 'ep']);

export function hasHangul(value) {
  return Boolean(value && HANGUL.test(value));
}

export function cleanMbid(value) {
  const text = (value ?? '').trim().toLowerCase();
  return MBID.test(text) ? text : null;
}

export function normName(value) {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function isKoreanArtist(artist) {
  if (!artist) return false;
  if (artist.country === 'KR') return true;
  return (artist.area?.['iso-3166-1-codes'] ?? []).includes('KR');
}

function namesOf(artist) {
  return [artist?.name, artist?.['sort-name'], ...(artist?.aliases ?? []).map((alias) => alias?.name)].filter(Boolean);
}

export function nameMatches(artist, query) {
  const needle = normName(query);
  if (!needle) return false;
  return namesOf(artist).some((name) => normName(name) === needle);
}

/**
 * 검색 후보에서 한국 아티스트 한 명을 고른다.
 * country=KR(또는 지역 코드 KR), 점수 90 이상, 이름 또는 별칭이 검색어와 같은 후보만 본다.
 * 그런 후보가 여럿이고 점수 차가 5 미만이면 모호해서 버린다.
 */
export function chooseArtist(candidates, query) {
  // 이름·별칭이 검색어와 정확히 같은 한국 후보만 고른다. 점수만 높은 다른 사람은 받지 않는다.
  const pool = (candidates ?? [])
    .filter((artist) => artist?.id && isKoreanArtist(artist) && (artist.score ?? 0) >= 90 && nameMatches(artist, query))
    .slice()
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || String(a.id).localeCompare(String(b.id)));
  if (pool.length === 0) {
    const top = [...(candidates ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    const note = top
      ? `최상위 ${top.name ?? '?'} score ${top.score ?? '-'} country ${top.country ?? '-'} (KR·고득점 불충족)`
      : '검색 결과 없음';
    return { status: 'not_found', note };
  }
  if (pool.length >= 2 && (pool[0].score ?? 0) - (pool[1].score ?? 0) < 5) {
    return { status: 'ambiguous', note: pool.slice(0, 3).map((artist) => `${artist.name}(${artist.score})`).join(', ') };
  }
  return { status: 'resolved', artist: pool[0] };
}

// 공식 Album/Single/EP 만. Live·Compilation·Remix·DJ-mix·Demo·Soundtrack 등 세컨더리 타입이 있으면 제외.
export function keepReleaseGroup(group) {
  const primary = (group?.['primary-type'] ?? '').toLowerCase();
  if (!PRIMARY.has(primary)) return false;
  return (group?.['secondary-types'] ?? []).length === 0;
}

export function releaseGroupType(group) {
  return (group?.['primary-type'] ?? '').toLowerCase();
}

export function releaseCountries(release) {
  const countries = new Set();
  if (release?.country) countries.add(release.country);
  for (const event of release?.['release-events'] ?? []) {
    for (const code of event?.area?.['iso-3166-1-codes'] ?? []) countries.add(code);
  }
  return countries;
}

// 공식 발매만. 한국 발매를 우선하고, 같으면 가장 이른 날짜.
export function pickRepresentativeRelease(releases) {
  const official = (releases ?? []).filter((release) => release?.id && release.status === 'Official');
  if (official.length === 0) return null;
  const rank = (release) => [
    releaseCountries(release).has('KR') ? 0 : 1,
    release.date || '9999-99-99',
    release.id,
  ];
  return official.slice().sort((a, b) => {
    const left = rank(a);
    const right = rank(b);
    for (let i = 0; i < left.length; i += 1) {
      if (left[i] < right[i]) return -1;
      if (left[i] > right[i]) return 1;
    }
    return 0;
  })[0];
}
