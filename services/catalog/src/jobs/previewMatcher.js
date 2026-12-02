// iTunes 미리듣기 매칭. 네트워크·DB 없이 순수 함수만 둔다(단위 테스트가 환경변수 없이 돈다).
// 오매칭을 막는 쪽이 빈 미리듣기보다 낫다. 확신 없는 후보는 버린다.

const HANGUL = /[ㄱ-ㆎ가-힣]/;

// 비교 키에서 빼도 되는 괄호 보조 표기. 본편 제목과 붙으면 안 된다.
const GENERIC_ALT = new Set([
  'single', 'ep', 'deluxe', 'deluxeedition', 'remastered', 'explicit', 'clean', 'album', 'version', 'ost',
]);

// 원곡이 아닌 변주. mr 은 "Mr."(Mr. Chu) 를 집지 않게 점 뒤를 제외한다.
const VARIANT_DEFS = [
  { key: 'instrumental', re: /instrumental|인스트루멘탈|인스트|\binst\.?(?![a-z])|(?:^|[^a-z])mr(?![a-z.])/i },
  { key: 'karaoke', re: /\bkaraoke\b|노래방/i },
  { key: 'live', re: /\blive\b|라이브/i },
  { key: 'remix', re: /\bremix(?:ed)?\b|리믹스/i },
  { key: 'acoustic', re: /\bacoustic\b|어쿠스틱/i },
  { key: 'japanese', re: /(?:japanese|jp)\s*ver(?:sion)?|일본어\s*버/i },
  { key: 'chinese', re: /chinese\s*ver(?:sion)?|중국어\s*버/i },
  { key: 'sped', re: /sped\s*up/i },
  { key: 'slowed', re: /\bslowed\b/i },
];

export const DURATION = Object.freeze({
  pass1bMs: 4500,
  similarMs: 6000,
  uniqueMs: 2500,
  uniqueWindowMs: 4000,
  pass1eMs: 2500,
  albumDateDays: 3,
  poolDateDays: 7,
  tier2TightMs: 3000,
  tier2LooseMs: 6000,
  tier2FarMs: 25000,
  translationMs: 2500,
  translationTrackMs: 4000,
});

// 아티스트 일치만으로는 붙이지 않는다. 제목 또는 번역 예외가 더 있어야 한다.
export const TIER2_MIN_SCORE = 70;

const NON_MUSIC_GENRE = /podcast|audiobook|spoken|itunes u/i;
const MUSIC_GENRE = /k-pop|pop|hip-hop|rap|r&b|soul|ballad|rock|folk|dance|electronic|alternative|soundtrack|world|trot|korean|blues|jazz|metal|punk|country|latin|reggae|singer\/songwriter|j-pop/i;

export function hasHangul(value) {
  return HANGUL.test(String(value ?? ''));
}

export function hasNonLatin(value) {
  return /[^\x00-\x7F]/.test(String(value ?? ''));
}

export function isValidPreviewUrl(url) {
  return typeof url === 'string' && url.startsWith('https://') && url.length <= 500;
}

// 공백·기호를 지우되 YOU&I 의 & 는 남긴다.
export function compactKey(piece) {
  return String(piece ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, '\u0001')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .replace(/\u0001/g, '&');
}

function stripNoise(piece) {
  let text = String(piece ?? '').normalize('NFKC');
  text = text.replace(/\s+-\s+single\s*$/i, ' ');
  text = text.replace(/\s+-\s+ep\s*$/i, ' ');
  text = text.replace(/\bremaster(?:ed)?\b.*/i, ' ');
  text = text.replace(/\b(?:feat|ft)\.?\s+.*/i, ' ');
  text = text.replace(/\bprod\.?\s+.*/i, ' ');
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

// `너랑 나 (YOU&I)` → core `너랑 나`, alt `you&i`. feat./prod./remastered/- Single/- EP 는 비교에서 뺀다.
export function splitTitleParts(raw) {
  let text = String(raw ?? '').normalize('NFKC').trim();
  const alts = [];
  text = text.replace(/[(\[]([^)\]]+)[)\]]/g, (_, inner) => {
    alts.push(inner);
    return ' ';
  });
  return {
    core: stripNoise(text),
    alts: alts.map(stripNoise).filter(Boolean),
  };
}

export function titleKeys(raw) {
  const { core, alts } = splitTitleParts(raw);
  const keys = [];
  const coreKey = compactKey(core);
  if (coreKey) keys.push(coreKey);
  for (const alt of alts) {
    const key = compactKey(alt);
    if (!key || GENERIC_ALT.has(key) || keys.includes(key)) continue;
    keys.push(key);
  }
  return keys;
}

export function titlesMatch(a, b) {
  if (!a || !b) return false;
  const ak = titleKeys(a);
  const bk = titleKeys(b);
  if (!ak.length || !bk.length) return false;
  if (ak[0] === bk[0]) return true;
  // 본편과 괄호 속 영문/한글 표기가 교차하는 경우(너랑 나 ↔ YOU&I)
  return bk.includes(ak[0]) || ak.includes(bk[0]);
}

export function albumsMatch(title, titleKo, collectionName) {
  if (!collectionName) return false;
  if (title && titlesMatch(title, collectionName)) return true;
  if (titleKo && titlesMatch(titleKo, collectionName)) return true;
  return false;
}

export function variantTags(title) {
  const text = String(title ?? '').normalize('NFKC');
  const tags = new Set();
  for (const def of VARIANT_DEFS) {
    if (def.re.test(text)) tags.add(def.key);
  }
  return tags;
}

// DB 곡과 후보의 변주 태그가 다르면 mismatch. 둘 다 같은 변주면 match(가산). 둘 다 원곡이면 neutral.
export function variantRelation(dbTitles, candidateTitle) {
  const dbTags = new Set();
  for (const title of dbTitles) {
    if (!title) continue;
    for (const tag of variantTags(title)) dbTags.add(tag);
  }
  const candTags = variantTags(candidateTitle);
  for (const tag of candTags) {
    if (!dbTags.has(tag)) return 'mismatch';
  }
  for (const tag of dbTags) {
    if (!candTags.has(tag)) return 'mismatch';
  }
  return dbTags.size > 0 ? 'match' : 'neutral';
}

export function durationDeltaMs(dbMs, itunesMs) {
  const left = Number(dbMs);
  const right = Number(itunesMs);
  if (!Number.isFinite(left) || !Number.isFinite(right) || left <= 0 || right <= 0) return null;
  return Math.abs(left - right);
}

export function primaryArtist(track) {
  const list = [...(track?.artists ?? [])].sort((a, b) => (a.position ?? 999) - (b.position ?? 999));
  return list.find((artist) => (artist.role ?? 'main') === 'main') ?? list[0] ?? null;
}

// "Park, Hyo-shin" → 쉼표를 편 이름, 성과 이름을 뒤집은 이름, 원문.
export function sortNameVariants(sortName) {
  const raw = String(sortName ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  const variants = [];
  const push = (value) => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (variants.some((item) => item.toLowerCase() === text.toLowerCase())) return;
    variants.push(text);
  };
  const comma = raw.indexOf(',');
  if (comma > 0 && comma < raw.length - 1) {
    const family = raw.slice(0, comma).trim();
    const given = raw.slice(comma + 1).trim();
    if (family && given) {
      push(`${family} ${given}`);
      push(`${given} ${family}`);
      push(raw);
      return variants;
    }
  }
  push(raw);
  return variants;
}

// 화면 이름·한글명·sort_name 변형. sort_name 은 완전 일치만 쓴다(긴 로마자 표기에 짧은 이름이 묻히지 않게).
function collectArtistKeys(artists) {
  const keys = [];
  const add = (value, loose) => {
    const key = compactKey(value);
    if (!key) return;
    const found = keys.find((item) => item.key === key);
    if (found) {
      if (loose) found.loose = true;
      return;
    }
    keys.push({ key, loose });
  };
  for (const artist of artists ?? []) {
    for (const value of [artist.name, artist.nameKo, artist.name_ko]) add(value, true);
    for (const variant of sortNameVariants(artist.sortName ?? artist.sort_name)) add(variant, false);
  }
  return keys;
}

function artistRecord(artist) {
  return {
    name: artist?.name,
    nameKo: artist?.nameKo ?? artist?.name_ko,
    sortName: artist?.sortName ?? artist?.sort_name,
  };
}

// 2자 이하 이름은 포함 비교를 하지 않는다. IU 가 더 긴 이름에 묻히는 오매칭을 막는다.
export function artistCreditMatches(artists, itunesArtistName) {
  const itunesKeys = titleKeys(itunesArtistName);
  const itunesCore = itunesKeys[0] ?? '';
  if (!itunesCore) return false;
  return collectArtistKeys(artists).some((item) => {
    if (item.key === itunesCore || itunesKeys.includes(item.key)) return true;
    if (!item.loose || item.key.length < 3 || itunesCore.length < 3) return false;
    return itunesCore.includes(item.key) || item.key.includes(itunesCore);
  });
}

export function assessArtistName(dbArtist, itunesName) {
  const wrapped = [artistRecord(dbArtist)];
  const nameMatch = artistCreditMatches(wrapped, itunesName);
  const itunesCore = titleKeys(itunesName)[0] ?? '';
  const nameExact = collectArtistKeys(wrapped).some((item) => item.key.length >= 2 && item.key === itunesCore);
  return { nameMatch, nameExact };
}

// 이름·한글명에 라틴 문자가 하나도 없을 때. sort_name 로마자는 번역 예외 판단에 넣지 않는다.
export function isNonLatinOnlyArtist(artists) {
  const artist = primaryArtist({ artists });
  const values = [artist?.name, artist?.nameKo ?? artist?.name_ko]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean);
  if (!values.length) return false;
  return values.every((value) => hasNonLatin(value) && !/[A-Za-z]/.test(value));
}

export function artistHasNonLatin(artist) {
  return [artist?.name, artist?.nameKo, artist?.name_ko].some((value) => hasNonLatin(value));
}

// 검색어는 한글명, 표기명, sort_name 첫 변형까지. 같은 키는 한 번만, 최대 3개.
export function artistSearchTerms(artist) {
  const terms = [];
  const push = (value) => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text || terms.length >= 3) return;
    const key = compactKey(text);
    if (!key || terms.some((term) => compactKey(term) === key)) return;
    terms.push(text);
  };
  push(artist?.nameKo ?? artist?.name_ko);
  push(artist?.name);
  const variants = sortNameVariants(artist?.sortName ?? artist?.sort_name);
  push(variants[0]);
  if (terms.length < 2) push(variants[1]);
  return terms;
}

export function releaseDay(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

export function daysApart(a, b) {
  const left = releaseDay(a);
  const right = releaseDay(b);
  if (!left || !right) return null;
  const ms = Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`);
  return Math.round(Math.abs(ms) / 86_400_000);
}

export function datesWithin(a, b, days) {
  const delta = daysApart(a, b);
  return delta != null && delta <= days;
}

export function classifyGenre(primaryGenreName) {
  const genre = String(primaryGenreName ?? '');
  if (NON_MUSIC_GENRE.test(genre)) return 'rejected';
  if (!genre || MUSIC_GENRE.test(genre)) return 'music';
  return 'unknown';
}

function artistScore(candidate) {
  const namePoints = candidate.nameExact ? 50 : (candidate.nameMatch ? 20 : 0);
  return namePoints
    + (candidate.genreClass === 'music' ? 10 : 0)
    + (candidate.albumOverlap ?? 0) * 25
    + Math.min(candidate.albumDateOverlap ?? 0, 6) * 8
    + Math.min(candidate.trackOverlap ?? 0, 8) * 8;
}

function hasStrongOverlap(candidate) {
  return (candidate.albumOverlap ?? 0) >= 1
    || (candidate.albumDateOverlap ?? 0) >= 2
    || (candidate.trackOverlap ?? 0) >= 2;
}

// 동명이인은 앨범/곡 겹침이 있는 쪽만 고른다. 겹침이 비슷하면 고르지 않고 곡별 검색으로 넘긴다.
// 후보가 하나이고 이름이 정확하며 음악 장르면, 앨범 표기가 달라도(한글 앨범 vs 영문 앨범) 그 아티스트로 본다.
// 비라틴 이름의 번역 후보는 텍스트가 달라도 앨범 제목·발매일·곡 제목 겹침이 있으면 고른다.
export function selectItunesArtist(candidates) {
  const pool = (candidates ?? []).map((candidate) => ({
    ...candidate,
    genreClass: candidate.genreClass ?? classifyGenre(candidate.primaryGenreName),
  })).filter((candidate) => candidate.genreClass !== 'rejected');

  const named = pool.filter((candidate) => candidate.nameMatch);
  const accepted = pool.filter((candidate) => {
    if (!candidate.nameMatch) {
      return Boolean(candidate.nonLatinCandidate)
        && candidate.genreClass === 'music'
        && hasStrongOverlap(candidate);
    }
    const solo = named.length === 1 && candidate.nameExact && candidate.genreClass === 'music';
    return hasStrongOverlap(candidate) || solo;
  }).map((candidate) => ({ ...candidate, score: artistScore(candidate) }));

  accepted.sort((a, b) => b.score - a.score || Number(a.artistId) - Number(b.artistId));
  if (!accepted.length) return null;
  if (accepted.length >= 2) {
    const [, second] = accepted;
    if (accepted[0].score - second.score < 15 && hasStrongOverlap(second)) return null;
  }
  return accepted[0];
}

export function countAlbumOverlap(dbAlbums, collections) {
  let count = 0;
  for (const album of dbAlbums ?? []) {
    const hit = (collections ?? []).some((collection) => albumsMatch(
      album.title,
      album.titleKo ?? album.title_ko,
      collection.collectionName,
    ));
    if (hit) count += 1;
  }
  return count;
}

export function countAlbumDateOverlap(dbAlbums, collections, windowDays = DURATION.albumDateDays) {
  let count = 0;
  for (const album of dbAlbums ?? []) {
    const date = album.releaseDate ?? album.release_date;
    const hit = (collections ?? []).some((collection) => datesWithin(date, collection.releaseDate, windowDays));
    if (hit) count += 1;
  }
  return count;
}

export function countTrackOverlap(dbTracks, songs) {
  let count = 0;
  for (const track of dbTracks ?? []) {
    const titles = [track.title, track.titleKo ?? track.title_ko].filter(Boolean);
    const hit = (songs ?? []).some((song) => titles.some((title) => titlesMatch(title, song.trackName)));
    if (hit) count += 1;
  }
  return count;
}

function trackTitles(track) {
  return [track.title, track.titleKo ?? track.title_ko].filter(Boolean);
}

function songOk(track, song) {
  if (!song) return false;
  if (song.kind && song.kind !== 'song') return false;
  if (!isValidPreviewUrl(song.previewUrl)) return false;
  return variantRelation(trackTitles(track), song.trackName) !== 'mismatch';
}

function dedupeSongs(songs) {
  const seen = new Set();
  const out = [];
  for (const song of songs) {
    const key = song.trackId ?? `${song.collectionId}|${song.trackNumber}|${song.trackName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(song);
  }
  return out;
}

function songKey(song) {
  if (song?.trackId) return `id:${song.trackId}`;
  return `raw:${song?.collectionId}|${song?.trackNumber}|${song?.trackName}`;
}

function songReleaseDate(song, collections) {
  if (song?.releaseDate) return song.releaseDate;
  const found = (collections ?? []).find((collection) => (
    collection.collectionId != null && Number(collection.collectionId) === Number(song?.collectionId)
  ));
  return found?.releaseDate ?? null;
}

// 앨범 제목이 같거나, 발매일이 사흘 안이면 같은 앨범으로 본다.
export function sameAlbum(track, source, collections = []) {
  if (albumsMatch(track.albumTitle, track.albumTitleKo ?? track.album_title_ko, source?.collectionName)) return true;
  const dbDate = track.albumReleaseDate ?? track.releaseDate ?? null;
  return datesWithin(dbDate, songReleaseDate(source, collections), DURATION.albumDateDays);
}

// 제목이 맞는 앨범이 있으면 그 앨범만 본다. 같은 주의 다른 앨범까지 넣으면 유일 길이 판정이 깨진다.
// 제목이 하나도 없을 때만 발매일 ±3일로 앨범을 찾는다(조각집 ↔ Pieces).
function songsOnAlbum(track, albumSongs, collections) {
  const byTitle = albumSongs.filter((song) => albumsMatch(
    track.albumTitle,
    track.albumTitleKo ?? track.album_title_ko,
    song.collectionName,
  ));
  if (byTitle.length) return byTitle;
  const dbDate = track.albumReleaseDate ?? track.releaseDate ?? null;
  return albumSongs.filter((song) => datesWithin(dbDate, songReleaseDate(song, collections), DURATION.albumDateDays));
}

function pickSong(track, songs, pass) {
  let best = null;
  for (const song of songs) {
    if (!songOk(track, song)) continue;
    const delta = durationDeltaMs(track.durationMs, song.trackTimeMillis);
    const titleOk = trackTitles(track).some((title) => titlesMatch(title, song.trackName));
    const numberOk = track.trackNo != null && song.trackNumber != null
      && Number(track.trackNo) === Number(song.trackNumber);
    if (pass === '1a' || pass === '1d') {
      if (!titleOk) continue;
      if (delta != null && delta > DURATION.similarMs) continue;
    } else if (pass === '1b') {
      // 앨범은 같은데 한글 제목과 영문 제목이 다른 경우(좋은 날 ↔ Good Day). 번호와 길이로만 붙인다.
      if (!numberOk) continue;
      if (delta == null || delta > DURATION.pass1bMs) continue;
    } else if (!titleOk || (delta != null && delta > DURATION.similarMs)) {
      continue;
    }
    const score = (titleOk ? 100 : 0) + (numberOk ? 20 : 0) + (delta == null ? 0 : (10000 - delta) / 100);
    if (!best || score > best.score) best = { song, score };
  }
  return best?.song ?? null;
}

// 매칭된 앨범 안에서 2.5초 안인 곡이 하나뿐이고, 4초 안인 다른 곡이 없을 때만 붙인다.
function pickUniqueDuration(track, songs) {
  if (!track.durationMs) return null;
  const near = [];
  for (const song of songs) {
    if (!songOk(track, song)) continue;
    const delta = durationDeltaMs(track.durationMs, song.trackTimeMillis);
    if (delta == null || delta > DURATION.uniqueWindowMs) continue;
    near.push({ song, delta });
  }
  const tight = near.filter((item) => item.delta <= DURATION.uniqueMs);
  if (tight.length === 0 || near.length !== 1) return null;
  return tight[0].song;
}

function pickReleaseNumber(track, songs, collections) {
  const dbDate = track.albumReleaseDate ?? track.releaseDate ?? null;
  let best = null;
  for (const song of songs) {
    if (!songOk(track, song)) continue;
    const delta = durationDeltaMs(track.durationMs, song.trackTimeMillis);
    if (delta == null || delta > DURATION.pass1eMs) continue;
    if (track.trackNo == null || song.trackNumber == null) continue;
    if (Number(track.trackNo) !== Number(song.trackNumber)) continue;
    if (!datesWithin(dbDate, songReleaseDate(song, collections), DURATION.poolDateDays)) continue;
    const id = song.trackId ?? 0;
    if (!best || delta < best.delta || (delta === best.delta && id < (best.song.trackId ?? 0))) {
      best = { song, delta };
    }
  }
  return best?.song ?? null;
}

/**
 * Tier 1.
 * 1a 매칭 앨범 안 제목 → 1b 번호+길이 → 1c 앨범 안 유일한 근접 길이
 * → 1d 아티스트 풀의 제목 → 1e 발매일+번호+길이.
 * 1c 는 1a/1b 가 이미 가져간 iTunes 곡을 다시 쓰지 않는다.
 */
export function matchTier1(tracks, {
  collections = [],
  albumSongs = [],
  artistSongs = [],
  reservedTrackIds = [],
} = {}) {
  const list = tracks ?? [];
  const matched = new Map();
  const taken = new Set(reservedTrackIds.map((id) => `id:${Number(id)}`));
  const pool = dedupeSongs([...albumSongs, ...artistSongs]);
  const inAlbum = (track) => songsOnAlbum(track, albumSongs, collections).filter((song) => !taken.has(songKey(song)));
  const take = (track, pass, song) => {
    matched.set(track.trackId, { pass, song });
    taken.add(songKey(song));
  };

  for (const track of list) {
    const songs = inAlbum(track);
    const hit1a = pickSong(track, songs, '1a');
    if (hit1a) {
      take(track, '1a', hit1a);
      continue;
    }
    const hit1b = pickSong(track, songs, '1b');
    if (hit1b) take(track, '1b', hit1b);
  }
  for (const track of list) {
    if (matched.has(track.trackId)) continue;
    const hit1c = pickUniqueDuration(track, inAlbum(track));
    if (hit1c) take(track, '1c', hit1c);
  }
  for (const track of list) {
    if (matched.has(track.trackId)) continue;
    const available = pool.filter((song) => !taken.has(songKey(song)));
    const hit1d = pickSong(track, available, '1d');
    if (hit1d) {
      take(track, '1d', hit1d);
      continue;
    }
    const hit1e = pickReleaseNumber(track, available, collections);
    if (hit1e) take(track, '1e', hit1e);
  }
  return matched;
}

function artistsWithAlias(artists, alias) {
  const list = [...(artists ?? [])];
  const text = String(alias ?? '').trim();
  if (!text) return list;
  return [...list, { name: text }];
}

export function scoreTier2Hit(track, hit, {
  rank = 0,
  hangulQuery = false,
  resolvedArtistAlias = null,
  allowTranslatedArtist = false,
} = {}) {
  if (!hit || (hit.kind && hit.kind !== 'song')) return null;
  if (!isValidPreviewUrl(hit.previewUrl)) return null;

  const titles = trackTitles(track);
  const relation = variantRelation(titles, hit.trackName);
  if (relation === 'mismatch') return null;

  const creditOk = artistCreditMatches(artistsWithAlias(track.artists, resolvedArtistAlias), hit.artistName);
  const titleOk = titles.some((title) => titlesMatch(title, hit.trackName));
  const albumOk = albumsMatch(track.albumTitle, track.albumTitleKo ?? track.album_title_ko, hit.collectionName);
  const delta = durationDeltaMs(track.durationMs, hit.trackTimeMillis);
  const numberOk = track.trackNo != null && hit.trackNumber != null
    && Number(track.trackNo) === Number(hit.trackNumber);
  // 소규모·비라틴 아티스트의 한글 검색 1순위. 영문 아티스트는 크레딧 일치를 그대로 요구한다.
  const translatedArtist = !creditOk
    && allowTranslatedArtist
    && hangulQuery
    && rank === 0
    && isNonLatinOnlyArtist(track.artists)
    && delta != null
    && delta <= DURATION.translationTrackMs
    && relation !== 'mismatch'
    && (albumOk || (numberOk && delta <= DURATION.translationTrackMs));
  if (!creditOk && !translatedArtist) return null;

  let score = 40;
  if (titleOk) score += 40;
  if (albumOk) score += 20;
  if (delta != null) {
    if (delta <= DURATION.tier2TightMs) score += 30;
    else if (delta <= DURATION.tier2LooseMs) score += 15;
    else if (delta > DURATION.tier2FarMs) score -= 40;
  }
  if (numberOk) score += 15;
  if (relation === 'match') score += 10;
  // 25초를 넘는 길이 차이는 다른 녹음인 경우가 많다. -40 만으로는 앨범·번호 가산이 하한을 넘겨 오매칭이 된다.
  if (delta != null && delta > DURATION.tier2FarMs) return null;

  // 한글 검색의 1순위가 영문 제목이어도, 아티스트가 맞고 앨범·번호·길이가 붙으면 살린다.
  let translation = translatedArtist;
  if (!titleOk && hangulQuery && rank === 0 && creditOk) {
    const withinTight = delta != null && delta <= DURATION.translationMs;
    const numberAndDuration = numberOk && delta != null && delta <= DURATION.translationTrackMs;
    if (albumOk || numberAndDuration || withinTight) {
      translation = true;
      score += 35;
    }
  }
  if (translatedArtist && !titleOk) score += 35;
  if (!titleOk && !translation) return null;
  if (score < TIER2_MIN_SCORE) return null;
  return { score, translation, hit };
}

export function pickTier2(track, hits, options = {}) {
  const hangulQuery = options.hangulQuery === true;
  const songs = (hits ?? []).filter((hit) => !hit?.kind || hit.kind === 'song');
  let best = null;
  songs.forEach((hit, rank) => {
    const scored = scoreTier2Hit(track, hit, { ...options, hangulQuery, rank });
    if (!scored) return;
    if (!best || scored.score > best.score) best = scored;
  });
  return best;
}

// 1차 검색이 그 아티스트 곡을 이미 3개 이상 줬고, 2차가 제목은 그대로 아티스트 표기만 바꾸면 호출하지 않는다.
export function shouldSkipTier2FollowUp(track, hits, firstQuery, secondQuery, { resolvedArtistAlias = null } = {}) {
  if (!firstQuery || !secondQuery) return false;
  if (compactKey(firstQuery.title) !== compactKey(secondQuery.title)) return false;
  if (!firstQuery.artist || compactKey(firstQuery.artist) === compactKey(secondQuery.artist)) return false;
  const artists = artistsWithAlias(track?.artists, resolvedArtistAlias);
  const count = (hits ?? []).filter((hit) => (
    (!hit?.kind || hit.kind === 'song') && artistCreditMatches(artists, hit.artistName)
  )).length;
  return count >= 3;
}

// 1차는 화면 표기(한글 우선). 2차는 괄호를 뺀 제목, 없으면 확정된 iTunes 이름이나 sort_name.
// 호출은 두 번을 넘기지 않는다.
export function buildTier2Queries(track, { resolvedArtistAlias = null } = {}) {
  const artist = primaryArtist(track);
  const nameKo = String(artist?.nameKo ?? artist?.name_ko ?? '').trim();
  const name = String(artist?.name ?? '').trim();
  const titleKo = String(track?.titleKo ?? track?.title_ko ?? '').trim();
  const title = String(track?.title ?? '').trim();
  const primaryName = nameKo || name;
  const primaryTitle = titleKo || title;
  const queries = [];
  const push = (artistName, trackTitle) => {
    const artistText = String(artistName ?? '').trim();
    const titleText = String(trackTitle ?? '').trim();
    const text = `${artistText} ${titleText}`.replace(/\s+/g, ' ').trim();
    if (!text || text === artistText) return;
    if (queries.some((query) => query.q.toLowerCase() === text.toLowerCase())) return;
    queries.push({ q: text, hangul: hasHangul(text), artist: artistText, title: titleText });
  };
  push(primaryName, primaryTitle);
  const parts = splitTitleParts(primaryTitle);
  if (queries.length < 2 && parts.core && compactKey(parts.core) !== compactKey(primaryTitle)) {
    const altArtist = name && name !== primaryName ? name : primaryName;
    push(altArtist, parts.core);
  }
  if (queries.length < 2 && title && titleKo && compactKey(title) !== compactKey(titleKo)) {
    const otherTitle = compactKey(primaryTitle) === compactKey(titleKo) ? title : titleKo;
    const otherArtist = name && nameKo && name !== nameKo
      ? (primaryName === nameKo ? name : nameKo)
      : primaryName;
    push(otherArtist, otherTitle);
  }
  if (queries.length < 2) {
    const alt = parts.alts.find((piece) => piece && !/^(feat|ft|prod|remaster)/.test(piece));
    if (alt) push(primaryName, alt);
  }
  const romanized = String(resolvedArtistAlias ?? '').trim()
    || sortNameVariants(artist?.sortName ?? artist?.sort_name)[0]
    || '';
  if (queries.length < 2 && romanized) push(romanized, primaryTitle);
  if (queries.length < 2 && name && nameKo && name !== nameKo) {
    push(primaryName === nameKo ? name : nameKo, primaryTitle);
  }
  return queries.slice(0, 2);
}
