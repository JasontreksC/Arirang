import { pool } from '../db/pool.js';
import { lookupArtist, luceneEscape, searchRecordings } from '../clients/musicbrainz.js';
import { config } from '../config.js';
import { findCaaCover, findItunesCover } from '../clients/coverart.js';
import { resolvePreviewForTrack } from './previewBackfill.js';
import {
  findAlbumByMbid, findArtistByMbid, isrcAvailable, linkTrackArtist, linkTrackGenre,
  upsertAlbum, upsertArtist, upsertTrack,
} from '../db/catalog.js';

const HANGUL = /[ㄱ-ㆎ가-힣]/;
const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const ALBUM_TYPES = { album: 'album', single: 'single', ep: 'ep', broadcast: 'broadcast', other: 'other' };
const ARTIST_TYPES = new Set(['person', 'group', 'orchestra', 'choir', 'character', 'other']);
// 라이브·리믹스·인스트·해외판 등 원곡이 아닌 녹음은 점수를 깎는다.
// 'ver.' 처럼 기호로 끝나는 표기도 잡도록 단어 경계(\b) 대신 영문자가 아닌 문자로 앞뒤를 구분한다
const NON_ORIGINAL = /(^|[^a-z])(live|remix|inst|instrumental|acoustic|ver\.?|version|mix|edit|karaoke|jp|japanese|english|chinese|remaster(ed)?|sped up|slowed)([^a-z]|$)/i;

const hasHangul = (s) => Boolean(s && HANGUL.test(s));
const fullDate = (s) => (s && FULL_DATE.test(s) ? s : null);

// 정식 발매(Official)·앨범/싱글/EP 를 우선하고, 그중 가장 이른 발매를 대표 릴리스로 고른다
function pickRelease(recording) {
  const releases = (recording.releases ?? []).filter((r) => r['release-group']?.id);
  const rank = (r) => {
    const type = (r['release-group']['primary-type'] ?? '').toLowerCase();
    const official = r.status === 'Official' ? 0 : 1;
    const typeRank = ['album', 'single', 'ep'].includes(type) ? 0 : 1;
    const secondary = (r['release-group']['secondary-types'] ?? []).length > 0 ? 1 : 0; // 컴필레이션·라이브 등
    return [official, typeRank, secondary, r.date || '9999'];
  };
  return releases.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i += 1) if (ra[i] !== rb[i]) return ra[i] < rb[i] ? -1 : 1;
    return 0;
  })[0] ?? null;
}

// 검색 결과 중 가져올 녹음을 고른다(점수·원곡 여부·정식 발매 여부)
export function pickBestRecording(recordings) {
  const scored = recordings
    .filter((r) => !r.video && (r.score ?? 0) >= 80)
    .map((r) => {
      let s = r.score ?? 0;
      if (r.disambiguation || NON_ORIGINAL.test(r.title)) s -= 25;
      const rel = pickRelease(r);
      if (!rel) s -= 30;
      else if (rel.status === 'Official') s += 5;
      return { r, s };
    })
    .sort((a, b) => b.s - a.s);
  return scored[0]?.r ?? null;
}

// 아티스트 상세(유형·국가·한글 별칭)는 DB에 없는 아티스트만 조회한다(요청 수 절약)
async function resolveArtist(conn, credit) {
  const a = credit.artist;
  const existing = await findArtistByMbid(conn, a.id);
  if (existing) return existing.artist_id;
  let detail = null;
  try {
    detail = await lookupArtist(a.id);
  } catch (err) {
    console.warn(`[import] 아티스트 상세 조회 실패(${err.message}), 기본 정보로 저장`);
  }
  let nameKo = hasHangul(a.name) ? a.name : null;
  if (!nameKo && detail?.aliases) {
    const ko = detail.aliases.filter((al) => al.locale === 'ko');
    nameKo = (ko.find((al) => al.primary) ?? ko[0])?.name ?? null;
  }
  const type = detail?.type?.toLowerCase();
  return upsertArtist(conn, {
    mbid: a.id,
    name: a.name,
    nameKo,
    sortName: a['sort-name'] ?? detail?.['sort-name'] ?? null,
    type: ARTIST_TYPES.has(type) ? type : null,
    country: /^[A-Z]{2}$/.test(detail?.country ?? '') ? detail.country : null,
  });
}

// itunes: false 면 CAA 만 본다. 대량 적재에서 iTunes(약 20회/분)를 매 싱글에 쓰지 않기 위한 스위치.
export async function resolveCover(releaseGroupId, artistName, title, { itunes = true } = {}) {
  const caa = await findCaaCover(releaseGroupId);
  if (caa) return { coverUrl: caa, coverSource: 'caa' };
  if (!itunes) return { coverUrl: null, coverSource: null };
  const hit = await findItunesCover(artistName, title);
  if (hit) return { coverUrl: hit, coverSource: 'itunes' };
  return { coverUrl: null, coverSource: null };
}

/**
 * MusicBrainz 녹음 1건을 아티스트·앨범·곡·크레딧으로 적재한다.
 * 외부 조회(아티스트 상세, 커버)를 먼저 끝내고, DB 쓰기는 한 트랜잭션으로 묶는다.
 */
function recordingTrackNo(release, recordingId) {
  const tracks = (release?.media ?? []).flatMap((medium) => medium.tracks ?? []);
  const found = tracks.find((track) => track.recording?.id === recordingId || track.id === recordingId);
  const n = Number(found?.position ?? found?.number);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function importRecording(recording, { genreSlug } = {}) {
  const release = pickRelease(recording);
  const credits = recording['artist-credit'] ?? [];
  if (credits.length === 0) throw new Error('아티스트 크레딧 없음');
  const rg = release?.['release-group'];
  const albumExisting = rg ? await findAlbumByMbid(pool, rg.id) : null;
  const cover = rg && !albumExisting?.cover_url
    ? await resolveCover(rg.id, credits[0].name ?? credits[0].artist.name, recording.title)
    : { coverUrl: null, coverSource: null };

  let trackId = null;
  let previewTrack = null;
  const conn = await pool.getConnection();
  try {
    // 아티스트 상세 조회는 외부 요청이므로 트랜잭션 밖에서 먼저 반영한다(긴 트랜잭션 방지)
    const artistIds = [];
    for (const c of credits) artistIds.push(await resolveArtist(conn, c));

    await conn.beginTransaction();
    let albumId = null;
    if (rg) {
      const rgType = (rg['primary-type'] ?? '').toLowerCase();
      albumId = await upsertAlbum(conn, {
        mbid: rg.id,
        releaseMbid: release.id,
        title: rg.title ?? release.title,
        titleKo: hasHangul(rg.title ?? release.title) ? (rg.title ?? release.title) : null,
        type: ALBUM_TYPES[rgType] ?? null,
        releaseDate: fullDate(release.date),
        primaryArtistId: artistIds[0],
        coverUrl: cover.coverUrl,
        coverSource: cover.coverSource,
      });
    }

    const isrc = (recording.isrcs ?? []).find((i) => ISRC.test(i)) ?? null;
    trackId = await upsertTrack(conn, {
      mbid: recording.id,
      isrc: isrc && (await isrcAvailable(conn, isrc, recording.id)) ? isrc : null,
      title: recording.title,
      titleKo: hasHangul(recording.title) ? recording.title : null,
      albumId,
      durationMs: Number.isInteger(recording.length) && recording.length > 0 ? recording.length : null,
      releaseDate: fullDate(recording['first-release-date']) ?? fullDate(release?.date),
    });

    // 크레딧: 앞 크레딧의 joinphrase 가 feat. 류면 그 뒤는 피처링으로 본다
    let featured = false;
    for (let i = 0; i < credits.length; i += 1) {
      await linkTrackArtist(conn, trackId, artistIds[i], i + 1, featured ? 'featured' : 'main');
      if (/feat|with|prod/i.test(credits[i].joinphrase ?? '')) featured = true;
    }
    if (genreSlug) await linkTrackGenre(conn, trackId, genreSlug);

    const albumTitle = rg ? (rg.title ?? release.title) : null;
    let previewFeatured = false;
    const previewArtists = [];
    for (let i = 0; i < credits.length; i += 1) {
      previewArtists.push({
        name: credits[i].name ?? credits[i].artist?.name ?? '',
        nameKo: hasHangul(credits[i].name) ? credits[i].name : null,
        position: i + 1,
        role: previewFeatured ? 'featured' : 'main',
      });
      if (/feat|with|prod/i.test(credits[i].joinphrase ?? '')) previewFeatured = true;
    }
    previewTrack = {
      trackId,
      title: recording.title,
      titleKo: hasHangul(recording.title) ? recording.title : null,
      durationMs: Number.isInteger(recording.length) && recording.length > 0 ? recording.length : null,
      trackNo: recordingTrackNo(release, recording.id),
      albumTitle,
      albumTitleKo: hasHangul(albumTitle) ? albumTitle : null,
      artists: previewArtists,
    };
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  // 외부 조회는 트랜잭션 밖에서 한다. 실패해도 곡 적재는 유지하고, 미조회 상태로 백필이 다시 본다.
  if (trackId && previewTrack && config.itunesEnabled) {
    try {
      await resolvePreviewForTrack(previewTrack);
    } catch (err) {
      console.warn(`[import] 미리듣기 조회 실패(곡 ${trackId}): ${err.message}`);
    }
  }
  return trackId;
}

// 시드 CSV 한 줄(아티스트·곡명)로 녹음을 찾는다
export async function findRecordingFor(artist, title) {
  const q = `recording:"${luceneEscape(title)}" AND artist:"${luceneEscape(artist)}"`;
  return pickBestRecording(await searchRecordings(q, 15));
}

// 비교용 정규화: 소문자, 공백·기호 제거
const normalize = (s) => (s ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

// 자유 검색어로 후보 녹음 목록을 찾는다(곡명 또는 아티스트명).
// 여러 낱말이면 모두 포함해야 하고(AND), 가져오기 전에 곡명·아티스트명에 모든 낱말이 들어 있는지 다시 확인한다
// (예: 'Love Scenario' 로 엉뚱한 'Scenario' 가 들어오지 않게). 같은 곡의 중복 녹음은 하나만 남긴다
export async function findRecordingsForQuery(query, max = 5) {
  const words = query.split(/\s+/).filter(Boolean);
  const terms = words.map(luceneEscape).join(' AND ');
  const recordings = await searchRecordings(`recording:(${terms}) OR artist:(${terms})`, 25);
  const needles = words.map(normalize).filter(Boolean);
  const matchesAll = (r) => {
    const hay = normalize(r.title) + '|' + normalize((r['artist-credit'] ?? []).map((c) => `${c.name} ${c.artist?.name ?? ''}`).join(' '));
    return needles.every((n) => hay.includes(n));
  };
  const seen = new Set();
  const picked = [];
  const candidates = recordings
    .filter((r) => !r.video && (r.score ?? 0) >= 85 && !r.disambiguation && !NON_ORIGINAL.test(r.title) && pickRelease(r) && matchesAll(r))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  for (const r of candidates) {
    const key = `${normalize(r.title)}|${r['artist-credit']?.[0]?.artist?.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(r);
    if (picked.length >= max) break;
  }
  return picked;
}
