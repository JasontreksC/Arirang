// docs/API.md 의 계약 타입. 계약이 바뀌면 이 파일을 함께 고친다.

export type Role = 'user' | 'admin';

export type User = { id: number; email: string; nickname: string; role: Role };

// iTunes 30초 미리듣기. previewUrl 이 없으면 재생 UI 를 그리지 않는다.
export type PreviewSource = 'itunes';

export type PreviewFields = {
  previewUrl: string | null;
  previewSource: PreviewSource | null;
  itunesTrackUrl: string | null;
};

export type TrackSummary = {
  id: number;
  title: string;
  titleKo: string | null;
  artistNames: string | null;
  albumId: number | null;
  albumTitle: string | null;
  coverUrl: string | null;
  reviewCount: number;
  avgRating: number | null;
} & PreviewFields;

export type ChartType = 'daily' | 'weekly' | 'monthly';

export const CHART_TYPES: readonly ChartType[] = ['daily', 'weekly', 'monthly'];

export type Movement = 'NEW' | 'UP' | 'DOWN' | 'SAME';

export type ChartTrack = {
  id: number;
  title: string;
  titleKo: string | null;
  artistNames: string | null;
  albumTitle: string | null;
  coverUrl: string | null;
} & PreviewFields;

export type ChartEntry = {
  rank: number;
  prevRank: number | null;
  movement: Movement;
  rankChange: number | null;
  score: number;
  avgRating: number;
  reviewCount: number;
  track: ChartTrack;
};

export type Chart = {
  chartType: ChartType;
  periodStart: string;
  periodEnd: string;
  entries: ChartEntry[];
};

export type ChartPeriod = { periodStart: string; periodEnd: string };

// 최신 곡은 인기 차트 스냅숏이 아니다. 발매일 실시간 목록.
export type LatestEntry = {
  releaseDate: string;
  track: ChartTrack & {
    albumId: number | null;
    reviewCount: number;
    avgRating: number | null;
  };
};

export type LatestChart = {
  limit: number;
  offset: number;
  hasMore: boolean;
  entries: LatestEntry[];
};

export type Review = {
  id: number;
  trackId: number;
  rating: number;
  body: string | null;
  likeCount: number;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  user: { id: number; nickname: string };
  isMine: boolean;
  likedByMe: boolean;
};

export type MyReview = Review & {
  track: {
    id: number;
    title: string;
    titleKo: string | null;
    artistNames: string | null;
    coverUrl: string | null;
  } & PreviewFields;
};

export type CoverSource = 'caa' | 'itunes' | 'manual';
export type AlbumType = 'album' | 'single' | 'ep' | 'broadcast' | 'other';
export type TrackSource = 'musicbrainz' | 'itunes' | 'manual';
export type ArtistRole = 'main' | 'featured';

export type TrackArtistCredit = {
  id: number;
  name: string;
  nameKo: string | null;
  role: ArtistRole;
  country: string | null;
};

export type TrackGenre = { id: number; name: string; slug: string };

export type TrackDetail = TrackSummary & {
  isrc: string | null;
  durationMs: number | null;
  trackNo: number | null;
  source: TrackSource;
  releaseDate: string | null;
  album: {
    id: number;
    title: string;
    titleKo: string | null;
    coverUrl: string | null;
    coverSource: CoverSource | null;
    albumType: AlbumType | null;
    releaseDate: string | null;
    trackCount: number | null;
  } | null;
  artists: TrackArtistCredit[];
  genres: TrackGenre[];
  ratingDistribution: { rating: number; count: number }[];
  myReview: Review | null;
};

export type ReviewSort = 'latest' | 'helpful';

export type ReviewPage = { reviews: Review[]; page: number; pageSize: number; total: number };

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export type SearchResult = {
  query: string;
  tracks: TrackSummary[];
  importJob: { id: number; status: JobStatus } | null;
};

export type ImportJob = {
  id: number;
  status: JobStatus;
  itemsTotal: number;
  itemsDone: number;
  errorMessage: string | null;
};

export type RebuildResult = { chartType: ChartType; periodStart: string; periodEnd: string; entryCount: number };

export type ApiError = { error: string; message?: string; details?: unknown };
