// DB 행 → API 응답(camelCase) 변환. 시각은 KST ISO 문자열로 보낸다(docs/API.md).

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function toKstIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().replace('Z', '+09:00').replace(/\.\d{3}/, '');
}

export function trackSummary(row) {
  return {
    id: row.track_id,
    title: row.title,
    titleKo: row.title_ko ?? null,
    artistNames: row.artist_names ?? null,
    albumId: row.album_id ?? null,
    albumTitle: row.album_title ?? null,
    coverUrl: row.cover_url ?? null,
    previewUrl: row.preview_url ?? null,
    previewSource: row.preview_source ?? null,
    itunesTrackUrl: row.itunes_track_url ?? null,
    reviewCount: row.review_count ?? 0,
    avgRating: row.avg_rating ?? null,
  };
}

export function review(row, viewerId) {
  const createdAt = row.created_at;
  const updatedAt = row.updated_at;
  return {
    id: row.review_id,
    trackId: row.track_id,
    rating: row.rating,
    body: row.body ?? null,
    likeCount: row.like_count,
    createdAt: toKstIso(createdAt),
    updatedAt: toKstIso(updatedAt),
    edited: new Date(updatedAt).getTime() > new Date(createdAt).getTime(),
    user: { id: row.user_id, nickname: row.nickname },
    isMine: viewerId != null && row.user_id === viewerId,
    likedByMe: Boolean(row.liked_by_me),
  };
}

export function user(row) {
  return { id: row.user_id, email: row.email, nickname: row.nickname, role: row.role };
}
