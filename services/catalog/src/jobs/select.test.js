import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chooseArtist, cleanMbid, keepReleaseGroup, pickRepresentativeRelease,
} from './select.js';

const iu = {
  id: 'b9545342-1e6d-4dae-84ac-013374ad8d7c',
  name: 'IU',
  country: 'KR',
  score: 100,
  aliases: [{ name: '아이유', locale: 'ko', primary: true }],
};

test('한글 별칭이 있으면 그 한국 아티스트를 고른다', () => {
  const result = chooseArtist([
    iu,
    { id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', name: 'IU', country: 'US', score: 100 },
  ], '아이유');
  assert.equal(result.status, 'resolved');
  assert.equal(result.artist.id, iu.id);
});

test('한국 동명이인이 점수 차가 작으면 모호해서 버린다', () => {
  const result = chooseArtist([
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: '거미', country: 'KR', score: 100 },
    { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: '거미', country: 'KR', score: 97 },
  ], '거미');
  assert.equal(result.status, 'ambiguous');
});

test('별칭이 없으면 점수만으로 고르지 않는다', () => {
  const result = chooseArtist([
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Taeyeon', country: 'KR', score: 99, aliases: [] },
  ], '태연');
  assert.equal(result.status, 'not_found');
});

test('조회한 별칭이 검색어와 같으면 고른다', () => {
  const result = chooseArtist([
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Taeyeon', country: 'KR', score: 99, aliases: [{ name: '태연', locale: 'ko' }] },
  ], '태연');
  assert.equal(result.status, 'resolved');
});

test('한국이 아니거나 점수가 낮으면 찾지 못한 것으로 본다', () => {
  const result = chooseArtist([
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Crush', country: 'US', score: 100 },
    { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'Crush', country: 'KR', score: 70 },
  ], 'Crush');
  assert.equal(result.status, 'not_found');
});

test('지역 코드 KR 도 한국으로 본다', () => {
  const result = chooseArtist([
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'NELL', score: 100, area: { 'iso-3166-1-codes': ['KR'] } },
  ], 'NELL');
  assert.equal(result.status, 'resolved');
});

test('세컨더리 타입이 있는 릴리스 그룹은 제외한다', () => {
  assert.equal(keepReleaseGroup({ 'primary-type': 'Album', 'secondary-types': [] }), true);
  assert.equal(keepReleaseGroup({ 'primary-type': 'Single', 'secondary-types': ['Compilation'] }), false);
  assert.equal(keepReleaseGroup({ 'primary-type': 'Single', 'secondary-types': ['Soundtrack'] }), false);
  assert.equal(keepReleaseGroup({ 'primary-type': 'Live', 'secondary-types': [] }), false);
});

test('대표 릴리스는 한국·가장 이른 공식 발매다', () => {
  const picked = pickRepresentativeRelease([
    { id: 'jp', status: 'Official', date: '2000-01-01', country: 'JP' },
    { id: 'kr-late', status: 'Official', date: '2010-01-01', country: 'KR' },
    { id: 'kr-early', status: 'Official', date: '2008-05-01', country: 'XW', 'release-events': [{ area: { 'iso-3166-1-codes': ['KR'] }, date: '2008-05-01' }] },
    { id: 'promo', status: 'Promotion', date: '2001-01-01', country: 'KR' },
  ]);
  assert.equal(picked.id, 'kr-early');
});

test('공식 발매가 없으면 대표 릴리스가 없다', () => {
  assert.equal(pickRepresentativeRelease([{ id: 'boot', status: 'Bootleg', date: '2001-01-01', country: 'KR' }]), null);
});

test('MBID 형식이 아니면 비운다', () => {
  assert.equal(cleanMbid('B9545342-1E6D-4DAE-84AC-013374AD8D7C'), 'b9545342-1e6d-4dae-84ac-013374ad8d7c');
  assert.equal(cleanMbid('not-an-id'), null);
  assert.equal(cleanMbid(''), null);
});
