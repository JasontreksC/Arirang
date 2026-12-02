import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickVerifiedAlbumCover } from './coverBackfill.js';

const ART = 'https://is1-ssl.mzstatic.com/image/thumb/Music/600x600bb.jpg';

function album(overrides = {}) {
  return {
    title: 'My Only One',
    titleKo: null,
    releaseDate: '2020-05-01',
    artistName: 'Paul Kim',
    artistNameKo: '폴킴',
    artistSortName: null,
    sampleTitle: 'My Only One',
    sampleTitleKo: null,
    ...overrides,
  };
}

function hit(overrides = {}) {
  return {
    artistName: 'Paul Kim',
    collectionName: 'My Only One',
    trackName: 'My Only One',
    releaseDate: '2020-05-01T07:00:00Z',
    artworkUrl600: ART,
    rank: 0,
    hangulQuery: false,
    ...overrides,
  };
}

test('아티스트와 앨범 제목이 맞으면 600 커버를 고른다', () => {
  assert.equal(pickVerifiedAlbumCover(album(), [hit()]), ART);
});

test('https 가 아니거나 너무 긴 커버는 거절하고 다음 후보를 본다', () => {
  const next = 'https://is1-ssl.mzstatic.com/image/thumb/Music/other-600x600bb.jpg';
  assert.equal(pickVerifiedAlbumCover(album(), [
    hit({ artworkUrl600: 'http://example.com/a.jpg' }),
    hit({ artworkUrl600: `https://example.com/${'a'.repeat(500)}` }),
    hit({ artworkUrl600: null }),
    hit({ artworkUrl600: next, collectionName: 'My Only One - Single' }),
  ]), next);
});

test('라틴 아티스트는 이름이 다르면 앨범 제목이 같아도 거절한다', () => {
  assert.equal(pickVerifiedAlbumCover(
    album({ artistName: 'Coldplay', artistNameKo: null }),
    [hit({ artistName: 'Radiohead', hangulQuery: true, rank: 0 })],
  ), null);
});

test('sort_name 변형으로 아티스트를 확인한다', () => {
  assert.equal(pickVerifiedAlbumCover(
    album({ artistName: '박효신', artistNameKo: '박효신', artistSortName: 'Park, Hyo-shin' }),
    [hit({ artistName: 'Park Hyo Shin', collectionName: 'My Only One' })],
  ), ART);
});

test('비라틴 아티스트의 한글 검색 1순위는 앨범 제목이 맞으면 로마자 이름도 허용한다', () => {
  assert.equal(pickVerifiedAlbumCover(
    album({ artistName: '폴킴', artistNameKo: '폴킴' }),
    [hit({ artistName: 'Paul Kim', hangulQuery: true, rank: 0 })],
  ), ART);
});

test('비라틴 한글 검색 1순위는 발매일이 사흘 안이면 제목이 달라도 허용한다', () => {
  assert.equal(pickVerifiedAlbumCover(
    album({ artistName: '폴킴', artistNameKo: '폴킴', title: '싱글모음' }),
    [hit({
      artistName: 'Paul Kim',
      collectionName: 'Completely Different',
      releaseDate: '2020-05-03T12:00:00Z',
      hangulQuery: true,
      rank: 0,
    })],
  ), ART);
});

test('한글 검색이어도 2순위이거나 사흘을 넘기면 이름이 다를 때 거절한다', () => {
  const wrong = hit({
    artistName: 'Paul Kim',
    collectionName: 'Something Else',
    releaseDate: '2020-05-10T00:00:00Z',
    hangulQuery: true,
    rank: 0,
  });
  assert.equal(pickVerifiedAlbumCover(album({ artistName: '폴킴', artistNameKo: '폴킴', title: '다른 앨범' }), [wrong]), null);
  assert.equal(pickVerifiedAlbumCover(
    album({ artistName: '폴킴', artistNameKo: '폴킴' }),
    [hit({ artistName: 'Paul Kim', hangulQuery: true, rank: 1 })],
  ), null);
});

test('곡 제목과 아티스트가 맞으면 앨범 제목이 달라도 고른다', () => {
  assert.equal(pickVerifiedAlbumCover(
    album({ title: '정규 1집', sampleTitle: 'Good Day', releaseDate: '2011-01-01' }),
    [hit({ collectionName: 'Real', trackName: 'Good Day', releaseDate: '2020-05-01T00:00:00Z' })],
  ), ART);
});

test('곡 제목만 맞고 아티스트가 다르면 거절한다', () => {
  assert.equal(pickVerifiedAlbumCover(
    album({
      title: '정규 1집', sampleTitle: 'Good Day', artistName: 'IU', artistNameKo: '아이유', releaseDate: '2011-01-01',
    }),
    [hit({
      artistName: 'Someone Else',
      collectionName: 'Other',
      trackName: 'Good Day',
      releaseDate: '2020-05-01T00:00:00Z',
      hangulQuery: true,
      rank: 0,
    })],
  ), null);
});

test('후보가 없으면 null 이다', () => {
  assert.equal(pickVerifiedAlbumCover(album(), []), null);
});
