import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  artistCreditMatches,
  artistSearchTerms,
  assessArtistName,
  buildTier2Queries,
  classifyGenre,
  countAlbumDateOverlap,
  isValidPreviewUrl,
  matchTier1,
  pickTier2,
  selectItunesArtist,
  shouldSkipTier2FollowUp,
  sortNameVariants,
  titleKeys,
  variantRelation,
  variantTags,
} from './previewMatcher.js';

const PREVIEW = 'https://audio-ssl.itunes.apple.com/example.m4a';
const PAGE = 'https://music.apple.com/us/album/good-day/10?i=999';

function iuTrack(overrides = {}) {
  return {
    trackId: 1,
    title: '좋은 날',
    titleKo: '좋은 날',
    trackNo: 1,
    durationMs: 237000,
    albumTitle: 'Real',
    albumTitleKo: null,
    artists: [{ artistId: 7, name: 'IU', nameKo: '아이유', position: 1, role: 'main' }],
    ...overrides,
  };
}

test('괄호 안 영문 표기를 보조 키로 나누고 feat 는 버린다', () => {
  assert.deepEqual(titleKeys('너랑 나 (YOU&I)'), ['너랑나', 'you&i']);
  assert.deepEqual(titleKeys('Good Day (feat. Crush)'), ['goodday']);
  assert.deepEqual(titleKeys('밤편지 - Single'), ['밤편지']);
});

test('Mr. 는 반주가 아니고 MR 표기는 반주다', () => {
  assert.equal(variantTags('Mr. Chu').has('instrumental'), false);
  assert.equal(variantTags('좋은 날 (MR)').has('instrumental'), true);
  assert.equal(variantTags('Good Day (Inst.)').has('instrumental'), true);
  assert.equal(variantRelation(['좋은 날'], '좋은 날 (Instrumental)'), 'mismatch');
  assert.equal(variantRelation(['팔레트 (Live)'], 'Palette (Live)'), 'match');
});

test('미리듣기 URL 은 https 이면서 500자 이하여야 한다', () => {
  assert.equal(isValidPreviewUrl(PREVIEW), true);
  assert.equal(isValidPreviewUrl('http://audio-ssl.itunes.apple.com/a.m4a'), false);
  assert.equal(isValidPreviewUrl(`https://audio-ssl.itunes.apple.com/${'a'.repeat(500)}`), false);
  assert.equal(isValidPreviewUrl(null), false);
});

test('Tier 1a 는 맞는 앨범 안의 같은 제목을 고른다', () => {
  const track = iuTrack({
    title: 'Celebrity', titleKo: '셀러브리티', albumTitle: 'LILAC', trackNo: 2, durationMs: 195000,
  });
  const matched = matchTier1([track], {
    albumSongs: [{
      kind: 'song',
      trackId: 11,
      trackName: 'Celebrity',
      collectionName: 'LILAC',
      collectionId: 3,
      trackNumber: 2,
      trackTimeMillis: 196000,
      previewUrl: PREVIEW,
      trackViewUrl: PAGE,
    }],
    artistSongs: [],
  });
  assert.equal(matched.get(track.trackId).pass, '1a');
  assert.equal(matched.get(track.trackId).song.trackId, 11);
});

test('Tier 1b 는 앨범이 같으면 한글 제목과 영문 제목을 번호와 길이로 붙인다', () => {
  const track = iuTrack();
  const matched = matchTier1([track], {
    albumSongs: [{
      kind: 'song',
      trackId: 999,
      trackName: 'Good Day',
      artistName: 'IU',
      collectionName: 'REAL',
      collectionId: 10,
      trackNumber: 1,
      trackTimeMillis: 239000,
      previewUrl: PREVIEW,
      trackViewUrl: PAGE,
    }],
    artistSongs: [],
  });
  assert.equal(matched.get(1).pass, '1b');
  assert.equal(matched.get(1).song.trackName, 'Good Day');
});

test('Tier 1b 는 길이가 4초를 넘거나 반주 버전이면 붙이지 않는다', () => {
  const track = iuTrack();
  const base = {
    kind: 'song',
    trackId: 1,
    trackName: 'Good Day (Instrumental)',
    collectionName: 'Real',
    trackNumber: 1,
    trackTimeMillis: 237000,
    previewUrl: PREVIEW,
  };
  assert.equal(matchTier1([track], { albumSongs: [base], artistSongs: [] }).size, 0);
  assert.equal(matchTier1([track], {
    albumSongs: [{ ...base, trackId: 2, trackName: 'Good Day', trackTimeMillis: 250000 }],
    artistSongs: [],
  }).size, 0);
});

test('Tier 1d 는 아티스트 곡 풀의 제목 일치를 쓴다', () => {
  const track = iuTrack({ title: 'Friday', titleKo: null, albumTitle: '없는 앨범', trackNo: null, durationMs: 210000 });
  const matched = matchTier1([track], {
    albumSongs: [],
    artistSongs: [{
      kind: 'song',
      trackId: 42,
      trackName: 'Friday',
      collectionName: 'Modern Times',
      trackNumber: 5,
      trackTimeMillis: 212000,
      previewUrl: PREVIEW,
    }],
  });
  assert.equal(matched.get(1).pass, '1d');
});

test('Tier 2 는 아티스트가 다르거나 길이가 많이 다르면 버린다', () => {
  const track = iuTrack({ title: 'Celebrity', titleKo: 'Celebrity', albumTitle: 'LILAC', durationMs: 195000 });
  const hit = {
    kind: 'song',
    artistName: '아이유',
    trackName: 'Celebrity',
    collectionName: 'LILAC',
    trackNumber: 1,
    trackTimeMillis: 195000,
    previewUrl: PREVIEW,
  };
  assert.equal(pickTier2(track, [{ ...hit, artistName: '다른 사람' }], { hangulQuery: true }), null);
  assert.equal(pickTier2(track, [{ ...hit, trackTimeMillis: 400000 }], { hangulQuery: false }), null);
  assert.ok(pickTier2(track, [hit], { hangulQuery: false }));
});

test('한글 검색 1순위는 영문 제목이어도 앨범이 맞으면 붙인다', () => {
  const track = iuTrack();
  const hit = {
    kind: 'song',
    artistName: '아이유',
    trackName: 'Good Day',
    collectionName: 'Real',
    trackNumber: 9,
    trackTimeMillis: 238000,
    previewUrl: PREVIEW,
  };
  const picked = pickTier2(track, [hit], { hangulQuery: true });
  assert.equal(picked.translation, true);
  assert.equal(pickTier2(track, [hit], { hangulQuery: false }), null);
  const second = {
    ...hit,
    artistName: '다른 사람',
    trackName: '무관한 곡',
    collectionName: 'Other',
    previewUrl: PREVIEW,
  };
  assert.equal(pickTier2(track, [second, hit], { hangulQuery: true }), null);
});

test('길이 2.5초 이내의 한글 검색 1순위는 제목이 달라도 붙인다', () => {
  const track = iuTrack({ albumTitle: '다른 앨범', trackNo: null, durationMs: 200000 });
  const hit = {
    kind: 'song',
    artistName: 'IU',
    trackName: 'Good Day',
    collectionName: 'Something Else',
    trackNumber: 4,
    trackTimeMillis: 202000,
    previewUrl: PREVIEW,
  };
  assert.equal(pickTier2(track, [hit], { hangulQuery: true }).translation, true);
  assert.equal(pickTier2(track, [{ ...hit, trackTimeMillis: 220000 }], { hangulQuery: true }), null);
});

test('곡별 검색은 두 쿼리까지만 만들고 괄호를 뺀다', () => {
  const queries = buildTier2Queries({
    title: '너랑 나 (YOU&I)',
    titleKo: null,
    artists: [{ name: 'IU', nameKo: '아이유', position: 1, role: 'main' }],
  });
  assert.equal(queries.length, 2);
  assert.match(queries[0].q, /아이유/);
  assert.match(queries[0].q, /너랑 나/);
  assert.match(queries[1].q, /너랑 나/);
  assert.equal(queries[1].q.includes('('), false);
});

test('iTunes 아티스트는 겹침으로 고르고 팟캐스트·동률 동명이인은 버린다', () => {
  const iu = { artistId: 1, artistName: '아이유', nameMatch: true, nameExact: true, genreClass: 'music', albumOverlap: 0, trackOverlap: 0 };
  assert.equal(selectItunesArtist([iu]).artistId, 1);
  assert.equal(selectItunesArtist([{ ...iu, genreClass: 'rejected', primaryGenreName: 'Podcasts' }]), null);
  assert.equal(classifyGenre('K-Pop'), 'music');
  assert.equal(classifyGenre('Podcasts'), 'rejected');

  const crushKr = { artistId: 2, artistName: 'Crush', nameMatch: true, nameExact: true, genreClass: 'music', albumOverlap: 2, trackOverlap: 0 };
  const crushUs = { artistId: 3, artistName: 'Crush', nameMatch: true, nameExact: true, genreClass: 'music', albumOverlap: 2, trackOverlap: 0 };
  assert.equal(selectItunesArtist([crushKr, crushUs]), null);
  assert.equal(selectItunesArtist([
    crushKr,
    { ...crushUs, albumOverlap: 0, trackOverlap: 0 },
  ]).artistId, 2);

  const assessed = assessArtistName({ name: 'IU', nameKo: '아이유' }, '아이유');
  assert.equal(assessed.nameExact, true);
  assert.equal(assessed.nameMatch, true);
});

test('sort_name 은 로마자 표기를 맞추고 짧은 성씨로는 맞추지 않는다', () => {
  assert.deepEqual(sortNameVariants('Park, Hyo-shin'), ['Park Hyo-shin', 'Hyo-shin Park', 'Park, Hyo-shin']);
  const artist = { name: '박효신', nameKo: '박효신', sortName: 'Park, Hyo-shin' };
  assert.equal(artistCreditMatches([artist], 'Park Hyo Shin'), true);
  assert.equal(artistCreditMatches([artist], 'Park'), false);
  const assessed = assessArtistName(artist, 'Park Hyo Shin');
  assert.equal(assessed.nameMatch, true);
  assert.equal(assessed.nameExact, true);
  assert.deepEqual(artistSearchTerms(artist), ['박효신', 'Park Hyo-shin']);
  assert.deepEqual(
    artistSearchTerms({ name: '東方神起', nameKo: '동방신기', sortName: 'TVXQ!' }),
    ['동방신기', '東方神起', 'TVXQ!'],
  );
});

test('비라틴 번역 후보는 앨범·발매일·곡 겹침이 있을 때만 고른다', () => {
  const tvxq = {
    artistId: 9,
    artistName: 'TVXQ!',
    nameMatch: false,
    nameExact: false,
    nonLatinCandidate: true,
    genreClass: 'music',
    albumOverlap: 1,
    albumDateOverlap: 0,
    trackOverlap: 0,
  };
  assert.equal(selectItunesArtist([tvxq]).artistId, 9);
  assert.equal(selectItunesArtist([{ ...tvxq, nonLatinCandidate: false }]), null);
  assert.equal(selectItunesArtist([{ ...tvxq, albumOverlap: 0 }]), null);
  assert.equal(selectItunesArtist([{ ...tvxq, artistId: 10, albumOverlap: 0, albumDateOverlap: 2 }]).artistId, 10);
  assert.equal(selectItunesArtist([{ ...tvxq, artistId: 11, albumOverlap: 0, trackOverlap: 2 }]).artistId, 11);
  assert.equal(selectItunesArtist([tvxq, { ...tvxq, artistId: 12 }]), null);
});

test('발매일이 사흘 안이면 제목이 다른 앨범도 같은 앨범으로 보고 번호와 길이로 붙인다', () => {
  const track = iuTrack({
    trackId: 3,
    title: '너',
    titleKo: '너',
    albumTitle: '조각집',
    albumReleaseDate: '2021-12-29',
    trackNo: 2,
    durationMs: 186000,
  });
  const song = {
    kind: 'song',
    trackId: 77,
    trackName: 'You',
    collectionName: 'Pieces - EP',
    collectionId: 50,
    trackNumber: 2,
    trackTimeMillis: 187000,
    releaseDate: '2021-12-29T08:00:00Z',
    previewUrl: PREVIEW,
  };
  const matched = matchTier1([track], { albumSongs: [song], artistSongs: [] });
  assert.equal(matched.get(3).pass, '1b');
  assert.equal(matchTier1([track], {
    albumSongs: [{ ...song, releaseDate: '2021-12-19T08:00:00Z' }],
    artistSongs: [],
  }).size, 0);
  assert.equal(countAlbumDateOverlap(
    [{ title: '조각집', releaseDate: '2021-12-29' }, { title: 'Real', releaseDate: '2010-12-09' }],
    [{ collectionName: 'Pieces - EP', releaseDate: '2021-12-27T08:00:00Z' }],
  ), 1);
});

test('앨범 안 길이가 유일한 곡은 제목과 번호가 달라도 붙이고 가까운 곡이 둘이면 버린다', () => {
  const track = iuTrack({
    trackId: 26,
    title: '미아',
    titleKo: '미아',
    albumTitle: 'Growing Up',
    trackNo: 3,
    durationMs: 223000,
  });
  const mia = {
    kind: 'song',
    trackId: 81,
    trackName: 'Lost Child',
    collectionName: 'Growing Up',
    trackNumber: 1,
    trackTimeMillis: 223400,
    previewUrl: PREVIEW,
  };
  const other = { ...mia, trackId: 82, trackName: 'Ugly Duckling', trackNumber: 2, trackTimeMillis: 210000 };
  const matched = matchTier1([track], { albumSongs: [mia, other], artistSongs: [] });
  assert.equal(matched.get(26).pass, '1c');
  assert.equal(matched.get(26).song.trackId, 81);
  const crowded = matchTier1([track], {
    albumSongs: [mia, { ...other, trackTimeMillis: 224000 }],
    artistSongs: [],
  });
  assert.equal(crowded.size, 0);
});

test('이미 다른 곡이 저장한 iTunes 곡은 유일 길이 후보에서 뺀다', () => {
  const track = iuTrack({
    trackId: 26,
    title: '미아',
    titleKo: '미아',
    albumTitle: 'Growing Up',
    trackNo: 4,
    durationMs: 223000,
  });
  const lost = {
    kind: 'song',
    trackId: 101,
    trackName: 'Lost Child',
    collectionName: 'Growing Up',
    trackNumber: 6,
    trackTimeMillis: 222422,
    previewUrl: PREVIEW,
  };
  const graduation = {
    ...lost,
    trackId: 102,
    trackName: 'Graduation Day',
    trackNumber: 9,
    trackTimeMillis: 224530,
  };
  assert.equal(matchTier1([track], { albumSongs: [lost, graduation], artistSongs: [] }).size, 0);
  const matched = matchTier1([track], {
    albumSongs: [lost, graduation],
    artistSongs: [],
    reservedTrackIds: [102],
  });
  assert.equal(matched.get(26).pass, '1c');
  assert.equal(matched.get(26).song.trackId, 101);
});

test('제목이 맞는 앨범이 있으면 같은 날 다른 앨범은 유일 길이 비교에 넣지 않는다', () => {
  const track = iuTrack({
    trackId: 26,
    title: '미아',
    titleKo: '미아',
    albumTitle: 'Growing Up',
    albumReleaseDate: '2009-04-23',
    trackNo: 4,
    durationMs: 223000,
  });
  const lost = {
    kind: 'song',
    trackId: 61,
    trackName: 'Lost Child',
    collectionName: 'Growing Up',
    trackNumber: 6,
    trackTimeMillis: 222422,
    releaseDate: '2009-04-23T07:00:00Z',
    previewUrl: PREVIEW,
  };
  const sameDay = {
    ...lost,
    trackId: 62,
    trackName: 'Other Song',
    collectionName: 'Other EP',
    trackNumber: 1,
    trackTimeMillis: 223200,
  };
  const matched = matchTier1([track], { albumSongs: [lost, sameDay], artistSongs: [] });
  assert.equal(matched.get(26).pass, '1c');
  assert.equal(matched.get(26).song.trackId, 61);
});

test('이미 배정된 곡은 유일 길이 매칭에서 빼고, 일주일 안 같은 번호는 1e 로 붙인다', () => {
  const titled = iuTrack({ trackId: 1, title: 'Lost Child', titleKo: null, albumTitle: 'Growing Up', trackNo: 1, durationMs: 223000 });
  const other = iuTrack({
    trackId: 2,
    title: '다른 곡',
    titleKo: '다른 곡',
    albumTitle: 'Growing Up',
    trackNo: 8,
    durationMs: 223200,
  });
  const song = {
    kind: 'song',
    trackId: 81,
    trackName: 'Lost Child',
    collectionName: 'Growing Up',
    trackNumber: 1,
    trackTimeMillis: 223400,
    previewUrl: PREVIEW,
  };
  const taken = matchTier1([titled, other], { albumSongs: [song], artistSongs: [] });
  assert.equal(taken.get(1).pass, '1a');
  assert.equal(taken.has(2), false);

  const shifted = iuTrack({
    trackId: 9,
    title: '너',
    titleKo: '너',
    albumTitle: '조각집',
    albumReleaseDate: '2021-12-29',
    trackNo: 2,
    durationMs: 186000,
  });
  const later = {
    kind: 'song',
    trackId: 90,
    trackName: 'You',
    collectionName: 'Pieces - Single',
    trackNumber: 2,
    trackTimeMillis: 186800,
    releaseDate: '2021-12-24T08:00:00Z',
    previewUrl: PREVIEW,
  };
  assert.equal(matchTier1([shifted], { albumSongs: [later], artistSongs: [] }).get(9).pass, '1e');
});

test('비라틴 소규모 아티스트만 영문 이름 번역 예외를 허용한다', () => {
  const track = {
    trackId: 5,
    title: '눈의 꽃',
    titleKo: '눈의 꽃',
    trackNo: 1,
    durationMs: 250000,
    albumTitle: 'Sorry',
    artists: [{ name: '박효신', nameKo: '박효신', sortName: 'Park, Hyo-shin', position: 1, role: 'main' }],
  };
  const hit = {
    kind: 'song',
    artistName: 'Park Hyo Shin',
    trackName: 'Snow Flower',
    collectionName: 'Sorry',
    trackNumber: 4,
    trackTimeMillis: 251000,
    previewUrl: PREVIEW,
  };
  // sort_name 이 없으면 예외를 켠 한글 검색만 영문 이름·제목을 붙인다.
  const bare = { ...track, artists: [{ name: '박효신', nameKo: '박효신', position: 1, role: 'main' }] };
  assert.equal(pickTier2(bare, [hit], { hangulQuery: true }), null);
  assert.equal(pickTier2(bare, [hit], { hangulQuery: true, allowTranslatedArtist: true }).translation, true);
  const latin = iuTrack({ title: '눈의 꽃', albumTitle: 'Sorry', durationMs: 250000, trackNo: 1 });
  assert.equal(pickTier2(latin, [{ ...hit, artistName: 'Someone Else' }], {
    hangulQuery: true,
    allowTranslatedArtist: true,
  }), null);
  assert.equal(pickTier2(track, [hit], { hangulQuery: true }).translation, true);
});

test('확정된 iTunes 이름을 두 번째 검색어로 쓰고, 같은 제목의 재검색은 건너뛴다', () => {
  const queries = buildTier2Queries({
    title: '주문',
    titleKo: '주문',
    artists: [{ name: '동방신기', nameKo: '동방신기', position: 1, role: 'main' }],
  }, { resolvedArtistAlias: 'TVXQ!' });
  assert.equal(queries.length, 2);
  assert.match(queries[1].q, /TVXQ/);
  assert.equal(queries[1].title, '주문');

  const track = iuTrack();
  const hits = [1, 2, 3].map((id) => ({ kind: 'song', artistName: 'IU', trackId: id }));
  assert.equal(shouldSkipTier2FollowUp(
    track,
    hits,
    { artist: '아이유', title: '좋은 날' },
    { artist: 'IU', title: '좋은 날' },
  ), true);
  assert.equal(shouldSkipTier2FollowUp(
    track,
    hits.slice(0, 2),
    { artist: '아이유', title: '좋은 날' },
    { artist: 'IU', title: '좋은 날' },
  ), false);
  assert.equal(shouldSkipTier2FollowUp(
    track,
    hits,
    { artist: '아이유', title: '좋은 날' },
    { artist: 'IU', title: 'Good Day' },
  ), false);
});

test('앨범 배치는 20장과 수록곡 150곡을 한 번에 넘기지 않는다', async () => {
  process.env.DB_HOST ??= '127.0.0.1';
  process.env.DB_NAME ??= 'arirang';
  process.env.DB_USER ??= 'test';
  process.env.DB_PASSWORD ??= 'test';
  process.env.INTERNAL_API_TOKEN ??= 'test';
  process.env.MB_USER_AGENT ??= 'Arirang/test (test@example.com)';
  const { packCollectionBatches } = await import('../clients/itunes.js');
  const small = packCollectionBatches(Array.from({ length: 25 }, (_, i) => ({ collectionId: i + 1, trackCount: 5 })));
  assert.deepEqual(small.map((batch) => batch.length), [20, 5]);
  const heavy = packCollectionBatches(Array.from({ length: 5 }, (_, i) => ({ collectionId: i + 1, trackCount: 40 })));
  assert.deepEqual(heavy.map((batch) => batch.length), [3, 2]);
  const unknown = packCollectionBatches(Array.from({ length: 16 }, (_, i) => ({ collectionId: i + 1 })));
  assert.deepEqual(unknown.map((batch) => batch.length), [15, 1]);
});
