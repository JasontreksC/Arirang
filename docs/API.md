# API 계약 — Arirang MVP

프론트엔드는 gateway를 통해 `/api` 아래로 호출한다(`VITE_API_BASE=/api`). 아래 경로는 `/api`를 뺀 api 서비스 기준이다.
JSON은 camelCase, 날짜는 `YYYY-MM-DD`, 시각은 KST 기준 ISO 문자열(`2026-11-28T21:05:00+09:00`).
인증은 httpOnly 쿠키(`arirang_token`, JWT). 프론트는 `fetch(..., { credentials: 'include' })`.
JWT 클레임 `pca` 는 `users.password_changed_at` 의 유닉스 밀리초다. 비밀번호가 바뀌거나 클레임이 없으면 쿠키는 거절된다.

## 공통 타입

```ts
type User = { id: number; email: string; nickname: string; role: 'user' | 'admin' };

type TrackSummary = {
  id: number;
  title: string;
  titleKo: string | null;       // 한글 표기(없으면 null)
  artistNames: string | null;   // "아이유, 박명수" 처럼 크레딧 순서로 합친 문자열
  albumId: number | null;
  albumTitle: string | null;
  coverUrl: string | null;      // 외부 이미지 URL(Cover Art Archive 또는 iTunes)
  previewUrl: string | null;    // iTunes 30초 미리듣기 URL. 오디오 파일은 저장하지 않음
  previewSource: 'itunes' | null;
  itunesTrackUrl: string | null; // iTunes / Apple Music 곡 페이지(앨범 홍보 링크)
  reviewCount: number;          // 누적
  avgRating: number | null;     // 누적 평균(1~10), 리뷰 없으면 null
};

type ChartType = 'daily' | 'weekly' | 'monthly';

type ChartEntry = {
  rank: number;                 // 1~100
  prevRank: number | null;
  movement: 'NEW' | 'UP' | 'DOWN' | 'SAME';
  rankChange: number | null;    // prevRank - rank (양수면 상승)
  score: number;                // 베이지안 점수
  avgRating: number;            // 기간 내 평균
  reviewCount: number;          // 기간 내 리뷰 수
  track: { id: number; title: string; titleKo: string | null; artistNames: string | null;
           albumTitle: string | null; coverUrl: string | null;
           previewUrl: string | null; previewSource: 'itunes' | null; itunesTrackUrl: string | null };
};

type Review = {
  id: number;
  trackId: number;
  rating: number;               // 1~10
  body: string | null;
  likeCount: number;
  createdAt: string;
  updatedAt: string;
  edited: boolean;              // updatedAt > createdAt
  user: { id: number; nickname: string };
  isMine: boolean;              // 로그인 사용자의 리뷰인가
  likedByMe: boolean;
};

type ApiError = { error: string; message?: string; details?: unknown };
```

## 오류 형식
상태 코드 + `ApiError`. `message`는 화면에 그대로 보여 줄 수 있는 한국어 문장이다.

| 상태 | error 예 | 의미 |
|---|---|---|
| 400 | `validation_failed` (`details`에 필드별 오류) | 입력 검증 실패 |
| 400 | `rule_violation` | DB 규칙 위반(본인 리뷰 좋아요 등) |
| 401 | `unauthorized`, `invalid_credentials` | 로그인 필요 / 로그인 실패 |
| 403 | `forbidden`, `email_unverified` | 권한 없음 / 비밀번호는 맞지만 이메일 미인증 |
| 404 | `not_found` | 대상 없음 |
| 409 | `email_taken`, `nickname_taken`, `already_reviewed` | 중복 |
| 429 | `resend_cooldown`, `rate_limited` | 재발송 대기·횟수 초과. `Retry-After` 와 `details.retryAfterSec` |
| 502 | `catalog_unavailable`, `email_unavailable` | catalog 또는 mailer 호출 실패 |

## 인증

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `POST /auth/signup` | `{ email, password (8~72자), nickname (2~30자) }` | `202 { status: 'verification_required', retryAfterSec }`. 쿠키 없음. 인증된 이메일은 `409 email_taken` |
| `POST /auth/verify` | `{ email, code (6자리) }` | `200 { user: User }` + 쿠키. 실패 `400 invalid_code`(`details.attemptsLeft`) · `code_expired` · `too_many_attempts` |
| `POST /auth/verify/resend` | `{ email }` | `200 { status: 'accepted', retryAfterSec }`. 미인증 계정의 쿨다운은 `429 resend_cooldown` |
| `POST /auth/login` | `{ email, password }` | `200 { user: User }` + 쿠키. 실패 `401 invalid_credentials`. 미인증은 `403 email_unverified` |
| `POST /auth/password/forgot` | `{ email }` | 항상 `200 { status: 'accepted', retryAfterSec: 60 }`. 계정 유무·발송 성공을 구분하지 않는다 |
| `POST /auth/password/reset` | `{ email, code, password }` | `200 { status: 'reset' }`. 쿠키는 주지 않는다. 이전 쿠키는 `pca` 불일치로 거절된다 |
| `POST /auth/logout` | — | `204` (쿠키 삭제) |
| `GET /auth/me` | — | `200 { user: User }`, 비로그인 `401` |

코드는 6자리 숫자, 유효 10분, 코드당 시도 5회다. 재발송 쿨다운은 60초다. 같은 목적·이메일 발송은 시간당 5통, 같은 IP 는 시간당 20통이며 이 상한은 `sp_issue_email_code` 가 지킨다. 그 위의 IP 메모리 한도(가입·재발송·비밀번호 요청 각 30회/시간, 코드 확인·재설정 각 60회/10분)는 api 프로세스 안에만 있어 인스턴스마다 따로 세고 재시작하면 사라진다.

미인증 계정은 `users` 행으로 둔다(`email_verified_at` NULL). 같은 이메일로 다시 가입하면 비밀번호·닉네임을 바꾸고 코드를 새로 보낸다. 인증이 끝난 이메일로 가입하면 409다. 비밀번호 재설정 메일은 인증된 계정에만 보낸다. 미인증 계정은 같은 이메일로 다시 가입해 비밀번호를 바꾼다.

코드 평문은 저장하지 않는다. HMAC-SHA256(`JWT_SECRET`, `목적\0사용자\0코드`) hex 만 `email_codes.code_hash` 에 둔다. 비교·시도 증가·만료·소비는 `sp_consume_email_code` 한 번의 `CALL` 이다.

## 차트

인기 차트(`daily`/`weekly`/`monthly`)는 `sp_build_chart` 스냅숏이다. 최신 곡은 그 유형이 아니며, 발매일 실시간 조회(`v_latest_tracks`와 같은 규칙)다. 경로가 겹치지 않게 `GET /charts/latest`를 `:chartType`보다 먼저 매칭한다.

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `GET /charts/latest` | `?limit=50`(1~100, 기본 50) `&offset=0`(0~10000) | `200 { limit, offset, hasMore, entries: LatestEntry[] }` |
| `GET /charts/:chartType` | `?periodStart=YYYY-MM-DD`(생략 시 최신) | `200 { chartType, periodStart, periodEnd, entries: ChartEntry[] }`, 스냅숏 없음 `404` |
| `GET /charts/:chartType/periods` | — | `200 { periods: { periodStart, periodEnd }[] }` 최신순 최대 30개 |

```ts
type LatestEntry = {
  releaseDate: string;          // 곡 발매일, 없으면 앨범 발매일. KST 오늘 이후·NULL 은 제외
  track: {
    id: number;
    title: string;
    titleKo: string | null;
    artistNames: string | null;
    albumId: number | null;
    albumTitle: string | null;
    coverUrl: string | null;
    previewUrl: string | null;
    previewSource: 'itunes' | null;
    itunesTrackUrl: string | null;
    reviewCount: number;        // 누적
    avgRating: number | null;   // 누적
  };
};
```

최신 목록 정렬은 발매일 내림차순, 같은 날은 앨범·트랙 번호 순이다. 한 앨범이 목록을 채우지 않도록 앨범당 최대 2곡(발매일이 늦은 곡 우선, 같은 날이면 트랙 번호가 작은 곡)만 남긴다. 앨범이 없는 곡은 묶지 않는다. 집계 스냅숏이 아니므로 재집계(`POST /admin/charts/rebuild`) 대상이 아니다.

## 곡

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `GET /tracks/:id` | — | `200 { track: TrackDetail }` |
| `GET /tracks/:id/reviews` | `?sort=latest\|helpful&page=1&pageSize=20` | `200 { reviews: Review[], page, pageSize, total }` |
| `POST /tracks/:id/reviews` | 로그인. `{ rating: 1~10 정수, body?: string(≤5000) }` | `201 { review: Review }`, 이미 작성 `409 already_reviewed` |

```ts
type TrackDetail = TrackSummary & {
  // previewUrl, previewSource, itunesTrackUrl 은 TrackSummary 에 포함된다.
  isrc: string | null;
  durationMs: number | null;
  trackNo: number | null;                                   // 앨범 안 트랙 번호
  source: 'musicbrainz' | 'itunes' | 'manual';              // 메타데이터 출처
  releaseDate: string | null;                               // 곡 발매일, 없으면 앨범 발매일
  album: { id: number; title: string; titleKo: string | null; coverUrl: string | null;
           coverSource: 'caa' | 'itunes' | 'manual' | null;
           albumType: 'album' | 'single' | 'ep' | 'broadcast' | 'other' | null;
           releaseDate: string | null;
           trackCount: number | null } | null;
  artists: { id: number; name: string; nameKo: string | null;
             role: 'main' | 'featured'; country: string | null }[];  // position 순
  genres: { id: number; name: string; slug: string }[];
  ratingDistribution: { rating: number; count: number }[];  // rating 1~10 모두 포함
  myReview: Review | null;                                  // 로그인 사용자의 리뷰
};
```

## 리뷰

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `PATCH /reviews/:id` | 로그인·본인. `{ rating?, body? }` (`body: null`이면 본문 삭제) | `200 { review: Review }` |
| `DELETE /reviews/:id` | 로그인·본인 | `204` |
| `POST /reviews/:id/like` | 로그인. 본인 리뷰는 `400 rule_violation` | `204` (이미 눌렀어도 204) |
| `DELETE /reviews/:id/like` | 로그인 | `204` |
| `GET /me/reviews` | 로그인 | `200 { reviews: MyReview[] }` 최신순 |

```ts
type MyReview = Review & {
  track: {
    id: number;
    title: string;
    titleKo: string | null;
    artistNames: string | null;
    coverUrl: string | null;
    previewUrl: string | null;
    previewSource: 'itunes' | null;
    itunesTrackUrl: string | null;
  };
};
```

## 검색

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `GET /search` | `?q=` (1~100자) | `200 { query, tracks: TrackSummary[], importJob: { id, status } \| null }` |
| `GET /search/jobs/:id` | — | `200 { id, status: 'queued'\|'running'\|'succeeded'\|'failed', itemsTotal, itemsDone, errorMessage }` |

- DB에서 곡명·한글명·아티스트명을 검색한다(2자 이상은 ngram FULLTEXT, 1자는 포함 검색 LIKE).
- 결과가 없으면 catalog에 외부 가져오기를 요청하고 `importJob`을 돌려준다. 프론트는 `GET /search/jobs/:id`를 2초 간격으로 확인하다가 `succeeded`/`failed`가 되면 검색을 다시 호출한다.

## 관리자

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `POST /admin/charts/rebuild` | 관리자. `{ chartType, date?: YYYY-MM-DD }` (date가 속한 기간, 생략 시 오늘) | `200 { chartType, periodStart, periodEnd, entryCount }` |

## 헬스체크
`GET /healthz` → `{ status, service, db }`, `GET /readyz` → DB 접속 시 200.

---

## catalog 내부 API (`X-Internal-Token` 필수, gateway 비공개)

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `POST /internal/import/search` | `{ query, requestedBy?: userId }` | `202 { jobId, status }` (같은 검색어의 진행 중·10분 내 작업은 재사용) |
| `POST /internal/import/seed` | — | `202 { jobId, status }` (`db/seed/seed_tracks.csv`) |
| `POST /internal/catalog/import` | — | `202 { jobId, status }` (`db/seed/seed_artists.csv` 반영 후 공식 앨범 적재. 이미 돌고 있으면 그 작업) |
| `POST /internal/catalog/refresh` | — | `202 { jobId, status, skipped? }` (활성 추적 아티스트 갱신. 이전 갱신이 안 끝났으면 건너뛰고 작업 행을 남긴다) |
| `POST /internal/catalog/backfill-previews` | `{ mode?: 'unchecked' \| 'missing' \| 'all', limit?: number }` (mode 기본 `unchecked`, limit 1~50000, 생략 시 해당 곡 전부) | `202 { jobId, status }` (이미 돌고 있으면 그 작업. 수동 실행은 `scripts/backfill-previews.sh`) |
| `POST /internal/charts/build` | `{ chartType, date?: YYYY-MM-DD }` | `200 { chartType, periodStart, periodEnd, entryCount }` |
| `GET /internal/jobs/:id` | — | `200 { id, jobType, status, itemsTotal, itemsDone, errorMessage }` |
| `GET /internal/jobs/:id/changes` | — | `200 { counts: { inserted, updated, skipped, failed }, byEntity: { action, entityType, n }[] }` |

갱신은 catalog 프로세스의 cron(기본 `0 1 * * *`, `Asia/Seoul`)으로도 돈다. 수동 실행은 `scripts/sync-catalog.sh import|refresh`. 갱신이 끝나면 `ITUNES_ENABLED` 이고 미조회 곡이 있을 때 미리듣기 백필을 이어서 큐에 넣는다. 미리듣기 수동 실행은 `scripts/backfill-previews.sh [unchecked|missing|all] [limit]`.
