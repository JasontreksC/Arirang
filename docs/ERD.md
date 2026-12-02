# ERD — Arirang

기준: `db/schema/01_schema.sql` (2026-11-28, 추적 아티스트·동기화 이력 포함). 스키마를 바꾸면 이 문서도 함께 고친다(AGENTS 4장).

```mermaid
erDiagram
  artists ||--o{ albums : "primary_artist_id"
  artists ||--o{ track_artists : ""
  albums  ||--o{ tracks : "album_id"
  tracks  ||--o{ track_artists : ""
  tracks  ||--o{ track_genres : ""
  genres  ||--o{ track_genres : ""
  tracks  ||--|| track_stats : "트리거 유지"
  users   ||--o{ reviews : ""
  users   ||--o{ email_codes : ""
  users   |o--o{ email_deliveries : ""
  tracks  ||--o{ reviews : ""
  users   ||--o{ review_likes : ""
  reviews ||--o{ review_likes : ""
  reviews ||..o{ review_audit : "FK 없음(이력 보존)"
  chart_snapshots ||--o{ chart_entries : ""
  tracks  ||--o{ chart_entries : ""
  users   |o--o{ sync_jobs : "requested_by"
  artists |o--o{ tracked_artists : "artist_id"
  genres  |o--o{ tracked_artists : "genre_slug"
  sync_jobs |o--o{ tracked_artists : "last_sync_job_id"
  sync_jobs ||--o{ sync_job_changes : ""

  artists {
    BIGINT artist_id PK
    CHAR36 mbid UK
    VARCHAR name
    VARCHAR name_ko
    ENUM artist_type
    CHAR2 country
  }
  albums {
    BIGINT album_id PK
    CHAR36 mbid UK "release-group"
    CHAR36 release_mbid
    VARCHAR title
    VARCHAR title_ko
    ENUM album_type
    DATE release_date
    BIGINT primary_artist_id FK
    VARCHAR cover_url
    ENUM cover_source "caa|itunes|manual"
  }
  tracks {
    BIGINT track_id PK
    CHAR36 mbid UK "recording"
    CHAR12 isrc UK
    VARCHAR title
    VARCHAR title_ko
    BIGINT album_id FK
    INT duration_ms
    ENUM source
    VARCHAR preview_url "30초 URL, 파일 아님"
    ENUM preview_source "itunes"
    BIGINT itunes_track_id "UNIQUE 아님"
    VARCHAR itunes_track_url
    DATETIME preview_checked_at
  }
  track_artists {
    BIGINT track_id PK,FK
    BIGINT artist_id PK,FK
    TINYINT position
    ENUM role "main|featured"
  }
  genres {
    SMALLINT genre_id PK
    VARCHAR name UK
    VARCHAR slug UK
  }
  track_genres {
    BIGINT track_id PK,FK
    SMALLINT genre_id PK,FK
  }
  users {
    BIGINT user_id PK
    VARCHAR email UK
    VARCHAR password_hash
    VARCHAR nickname UK
    ENUM role "user|admin"
    BOOLEAN is_demo
    DATETIME email_verified_at "NULL 이면 미인증"
    DATETIME password_changed_at
  }
  email_codes {
    BIGINT email_code_id PK
    BIGINT user_id FK
    ENUM purpose "signup|password_reset"
    CHAR64 code_hash "HMAC hex"
    DATETIME expires_at
    TINYINT attempts "CHECK 0~5"
  }
  email_deliveries {
    BIGINT email_delivery_id PK
    BIGINT user_id FK
    VARCHAR recipient_masked
    ENUM status "sent|failed|dry_run"
  }
  reviews {
    BIGINT review_id PK
    BIGINT user_id FK "UK(user_id, track_id)"
    BIGINT track_id FK
    TINYINT rating "CHECK 1~10"
    TEXT body
    INT like_count "트리거 유지"
    DATETIME created_at
    DATETIME updated_at
  }
  review_likes {
    BIGINT user_id PK,FK
    BIGINT review_id PK,FK
  }
  track_stats {
    BIGINT track_id PK,FK
    INT review_count
    INT rating_sum
    DECIMAL avg_rating
  }
  review_audit {
    BIGINT audit_id PK
    BIGINT review_id
    ENUM action "UPDATE|DELETE"
    TINYINT old_rating
    TINYINT new_rating
    VARCHAR db_user
    DATETIME changed_at
  }
  chart_snapshots {
    BIGINT snapshot_id PK
    ENUM chart_type "UK(type, period_start)"
    DATE period_start
    DATE period_end
    INT min_votes
    DECIMAL global_avg
  }
  chart_entries {
    BIGINT snapshot_id PK,FK
    SMALLINT rank_no PK
    BIGINT track_id FK
    DECIMAL score
    SMALLINT prev_rank
  }
  sync_jobs {
    BIGINT sync_job_id PK
    ENUM job_type "preview_backfill 포함"
    ENUM status
    JSON params
    BIGINT requested_by FK
  }
  tracked_artists {
    BIGINT tracked_artist_id PK
    BIGINT artist_id FK
    VARCHAR name UK
    CHAR36 mbid UK
    VARCHAR genre_slug FK
    BOOLEAN enabled
    ENUM resolve_status
    DATETIME last_synced_at
    BIGINT last_sync_job_id FK
  }
  sync_job_changes {
    BIGINT change_id PK
    BIGINT sync_job_id FK
    ENUM entity_type "preview 포함"
    BIGINT entity_id
    ENUM action
    JSON changed_fields
    DATETIME created_at
  }
```

## 영역과 쓰기 소유

| 영역 | 테이블 | 쓰기 주체 |
|---|---|---|
| 카탈로그 | artists, albums, tracks, track_artists, genres, track_genres, sync_jobs, tracked_artists, sync_job_changes | catalog 계정(변경 내역은 INSERT만) |
| 회원·리뷰 | users, reviews, review_likes, email_codes, email_deliveries | api 계정(컬럼 단위 권한, 코드 테이블은 프로시저) |
| 집계·이력 | track_stats, review_audit, reviews.like_count | 트리거(02_triggers.sql) |
| 차트 | chart_snapshots, chart_entries | 프로시저 `sp_build_chart`(03_chart.sql) |

## 설계 메모 (보고서용)

- **FK 동작**: `reviews`의 user/track FK는 `RESTRICT`다. MySQL은 FK `CASCADE`로 지워지는 행에 트리거를 실행하지 않아, 연쇄 삭제를 허용하면 `track_stats`가 어긋난다.
- **트리거 SET 순서**: 합계·건수 갱신과 평균 계산을 별도 UPDATE로 나눴다(AGENTS 5-4).
- **수정 판정**: 본문 비교는 `utf8mb4_bin`으로 한다. 기본 콜레이션 `utf8mb4_0900_ai_ci`는 대소문자를 무시해 'Good'→'good' 수정을 놓친다.
- **차트 점수**: `(기간 평점 합 + m·C) / (v + m)` = 베이지안 가중 평균. 같은 (유형, 시작일)은 한 트랜잭션에서 교체한다(멱등).

## 이메일 인증 (2026-11-29)

미인증 회원도 `users` 행이다. `email_verified_at` 이 NULL 이면 인증 전이고, `email` UNIQUE 하나가 대기와 완료를 함께 지킨다. 로그인·재가입·코드 발급이 같은 행을 본다. 별도 대기 테이블은 이메일 유일성이 두 곳으로 나뉘고, 미인증 로그인 판별도 갈라진다.

`email_codes` 는 평문 대신 HMAC-SHA256 hex 만 저장한다. 목적(`signup`, `password_reset`)마다 유효 10분, 시도 5회, 재발송 60초, 시간당 5통이다. 같은 IP 는 시간당 20통이다. 새 코드를 발급하면 같은 목적의 이전 코드는 `consumed_at` 으로 무효가 된다. 발급·소비는 `sp_issue_email_code`, `sp_consume_email_code`(`db/schema/05_auth.sql`)만 하고 api 는 `CALL` 만 한다. HMAC 64자는 프로시저 안에서 한 글자씩 비트 XOR(`^`) 한다. MySQL `XOR` 키워드는 논리 연산이라 서로 다른 글자도 같다고 본다.

`password_changed_at` 은 비밀번호 해시가 바뀔 때 트리거 `trg_users_bu_password_changed` 가 올린다. JWT `pca` 는 이 시각의 유닉스 밀리초다. 재설정 뒤 이전 쿠키는 미들웨어에서 거절된다.

`email_deliveries` 는 마스킹된 수신 주소와 Resend message id, 상태만 남긴다. api 계정은 이 테이블에 INSERT 만 있다. 코드 테이블 DML 은 없고 프로시저 EXECUTE 만 있다.

도입 전에 있던 회원과 데모 계정은 `db/migrations/004_email_auth.sql` 이 컬럼을 추가하는 그 실행에서만 `email_verified_at = created_at` 으로 채운다. 다시 실행할 때는 채우지 않아, 그 사이 생긴 미인증 가입이 인증 완료로 바뀌지 않는다.

### 이메일 코드 EXPLAIN

측정: MySQL 8.4, 세션 `time_zone='+09:00'`, 2026-11-29. 샘플 30행(사용자 1명, IP·`created_at`·`consumed_at` 을 섞음)을 넣고 `ANALYZE TABLE` 한 뒤 측정하고 샘플은 지웠다.

| 쿼리 | 사용 인덱스 | 비고 |
|---|---|---|
| 활성 코드 `user_id, purpose, consumed_at IS NULL ORDER BY email_code_id DESC LIMIT 1` | `ix_email_codes_active` ref (key_len 17) | Backward index scan. `consumed_at` 까지 인덱스에 포함. filesort 없음 |
| 시간당 발송 수 `user_id, purpose, created_at > 1시간` | `ix_email_codes_active` ref (key_len 9) | 샘플 30행이 모두 1시간 안이라 `created_at` 구간이 행을 더 줄이지 못함. `ix_email_codes_user_purpose_created` 는 possible_keys |
| IP 시간당 발송 수 `request_ip, created_at > 1시간` | `ix_email_codes_ip_created` range | Using index (커버링) |

- **인덱스와 EXPLAIN (MySQL 8.4, 2026-11-27)**

| 쿼리 | 사용 인덱스 | 비고 |
|---|---|---|
| 기간 리뷰 집계(차트) | `ix_reviews_created_track` range | Using index(커버링) |
| 곡 상세 최신 리뷰 | `ix_reviews_track_created` ref | Backward index scan(정렬 없음) |
| 곡 평점 분포 | `ix_reviews_track_rating` ref | Using index(커버링) |
| 한글 부분 검색 | `ft_tracks_title` fulltext(ngram) | '밤편' → '밤편지' 매칭 |
| 검색 API(곡명 ∪ 아티스트명) | `ft_tracks_title`·`ft_artists_name` fulltext → `tracks`·`albums`·`track_stats` PK eq_ref | 일치 ID를 먼저 좁힌 뒤 조인(아래 메모) |
| 곡 리뷰 목록(최신순)+좋아요 여부 | `ix_reviews_track_created` ref(Backward index scan), `review_likes` PK eq_ref | 정렬용 filesort 없음 |
| 곡 상세(`v_track_detail WHERE track_id=?`) | 파생 테이블에 조건 푸시다운 → `tracks`·`albums`·`track_stats` const | |

- **뷰 병합 메모**: `v_track_detail`은 SELECT 절에 아티스트 이름 서브쿼리가 있어 MySQL이 뷰를 병합하지 못하고 임시 테이블로 만든다. `track_id = ?` 같은 상수 조건은 파생 테이블로 내려가(derived condition pushdown) 문제없지만, `IN (서브쿼리)`로 거르면 전체 곡을 스캔했다. 그래서 검색 API는 FULLTEXT로 일치 ID를 먼저 구한 뒤 PK로 조인한다(services/api/src/db/search.js).

## 최신 곡 `v_latest_tracks` (2026-11-28)

인기 차트 스냅숏(`sp_build_chart`)과 별개다. 조회 시점의 발매일 목록이고, 프로시저로 만들지 않는다. 세션 `time_zone` 이 `+09:00` 일 때 `CURDATE()` 는 KST 오늘이다.

- 발매일은 곡 `release_date`, 없으면 앨범 `release_date`. NULL 과 오늘 이후는 제외.
- 앨범당 최대 2곡. 남기는 기준은 발매일이 늦은 곡이고, 같은 날이면 트랙 번호가 작은 곡이다. 한 앨범이 같은 날 전부 올라와도 목록을 채우지 않고, 나중에 실린 곡은 트랙 번호가 커도 날짜가 더 최근이면 남는다. 앨범이 없는 곡은 묶지 않는다.
- `COALESCE(곡, 앨범)` 한 조건은 날짜 인덱스를 타지 못한다. 곡 날짜가 있는 행과, 곡 날짜가 NULL 이고 앨범 날짜가 있는 행을 `UNION ALL` 로 나눈다.
- 정렬은 발매일 내림차순, 같은 날은 `album_id`, `track_no`, `track_id`.
- 인덱스 `ix_tracks_release_date (release_date, album_id, track_no)` 는 `01_schema.sql` 의 `tracks` 와 `db/migrations/003_latest_tracks_view.sql` 에 같다. 이미 배포된 RDS 는 마이그레이션으로 넣었다. `albums.ix_albums_release_date` 는 원래 있다.
- api 계정은 기존 `GRANT SELECT ON arirang.*` 로 뷰와 베이스 테이블을 읽는다(`schema_privileges` 에 `arirang_api` SELECT 확인). `04_grants.sql` 은 고치지 않았다.

EXPLAIN (`FORMAT=TREE`, MySQL 8.4, 세션 `+09:00`, 곡 2190행 중 발매일 있는 곡 2186, 없는 곡 4, 앨범 556).

| 쿼리 | 접근 | 임시 테이블 |
|---|---|---|
| 곡 발매일 `<= CURDATE()` | `ix_tracks_release_date` covering range (`NULL < release_date <= 오늘`), Using index, 약 2186행 | 없음 |
| 곡 발매일 NULL + 앨범 발매일 | 지금은 NULL 4행을 `ix_tracks_release_date` 로 찾은 뒤 앨범 PK. `possible_keys` 에 `ix_albums_release_date` 가 있다 | 없음 |
| `v_latest_tracks` `ORDER BY` `LIMIT 50` | 안쪽은 위와 같은 인덱스. 이어서 윈도우로 `capped` 를 물질화(약 2190행)하고, LIMIT 보다 먼저 곡·앨범·통계를 그 결과에 조인 | 뷰가 병합되지 않음. UNION·윈도우 임시 테이블 후 조인이 페이지 밖으로 퍼짐 |
| api 페이지 (`LIMIT` 파생 테이블 뒤 PK 조인) | 같은 인덱스와 같은 윈도우 임시 테이블. `Limit: 51` 이 조인 앞에 있고, 물질화된 51행만 앨범·곡 PK 로 조인 | 앨범 상한용 임시 테이블은 남음. 제목·아티스트 조회는 페이지 행만 |

앨범당 2곡을 고르려면 발매된 곡 전체를 한 번 나눠야 해서, 윈도우 임시 테이블 자체를 없애지는 못했다. api 는 그래서 뷰를 `SELECT` 하지 않고 `services/api/src/db/latest.js` 에 같은 조건을 두며, 조인만 페이지 뒤로 미룬다.

## 카탈로그 동기화 (2026-11-28)

`tracked_artists` 는 시드(`db/seed/seed_artists.csv`)로 고른 아티스트다. `mbid` 가 비어 있으면 MusicBrainz 검색(이름·별칭)으로 한 번만 확정하고, 이후에는 그 MBID로 release-group 을 페이지 조회한다. 공식 Album/Single/EP 만 두고 Live·Compilation·Remix·DJ-mix·Demo·Soundtrack 같은 세컨더리 타입은 제외한다. 릴리스 그룹마다 대표 릴리스 하나(한국 발매 우선, 그다음 가장 이른 공식 발매)의 수록곡을 mbid 기준 UPSERT 한다. `track_stats` 는 곡 INSERT 트리거가 만든다.

release-group browse 의 `inc=releases` 는 MusicBrainz 가 400 으로 거절한다. 그래서 발매 browse 에 `inc=release-groups+artist-credits+media+recordings+isrcs` 를 붙여 10건씩 받고, 릴리스 그룹으로 묶는다. 그룹 크레딧에 그 아티스트가 있는 것만 자신의 앨범으로 본다. 수록곡이 응답에 없을 때만 그 릴리스를 다시 조회한다. 피처링 아티스트의 상세 조회는 하지 않고 크레딧의 이름·MBID만 저장한다. 한글 표기가 없을 때만 추적 아티스트 본인을 한 번 더 조회한다.

매일 01:00(`CATALOG_REFRESH_CRON`, 타임존 `CHART_TIMEZONE`)에 `job_type=refresh` 한 건으로 활성 아티스트를 다시 맞춘다. 차트 배치(00:10·00:20·00:30)와 시각이 다르다. 이전 갱신이 `queued`/`running` 이면 새 실행은 즉시 끝나고 `sync_jobs.error_message` 에 건너뛴 이유를 남긴다. 제목·크레딧이 같으면 `sync_job_changes` 에 행을 넣지 않고 요약 건수만 `error_message` 에 남긴다. 추가·변경·실패·모호는 행으로 남긴다. 커버는 없을 때만 CAA 를 다시 보고, iTunes 는 정규 앨범에만 쓴다(약 20회/분).

변경 이력을 트리거로 만들지 않은 이유:

1. `ON DUPLICATE KEY UPDATE` 는 값이 그대로여도 UPDATE 트리거가 실행된다. "안 바뀐 항목은 행을 남기지 않는다"를 트리거만으로 지키려면 컬럼마다 OLD/NEW 를 비교해야 하고, 크레딧은 다른 테이블이라 한 트리거에 안 들어간다.
2. 검색이 모호하거나 외부 조회가 실패한 경우는 행이 생기지 않아 트리거가 없다.
3. 어떤 `sync_job_id` 에 붙일지는 앱이 아는 작업 문맥이다. 시드·검색 가져오기까지 세션 변수로 구분하면 다른 쓰기와 섞인다.

그래서 catalog 가 같은 트랜잭션에서 `sync_job_changes` 에 INSERT 한다. 롤백되면 이력도 함께 사라진다.

곡 번호(`track_no`)는 처음 저장한 값을 유지한다. 같은 recording 이 앨범과 싱글에 다른 번호로 있으면, 새 번호를 우선할 때마다 갱신 이력이 생긴다(2026-11-28 갱신 #9 에서 track updated 1181건이 모두 `track_no` 였다).

### 새 쿼리 EXPLAIN

측정: MySQL 8.4, 2026-11-29. `tracked_artists` 75행, `sync_job_changes` 는 작업 9 기준 1191행.

| 쿼리 | type | key | rows | Extra |
|---|---|---|---|---|
| 갱신 겹침 `sync_jobs` `job_type`+`status IN` `ORDER BY sync_job_id DESC LIMIT 1` | range | `ix_sync_jobs_type_status` | 2 | Using where; Using index; Using filesort |
| 활성 추적 `tracked_artists WHERE enabled=1 ORDER BY tracked_artist_id` | index | PRIMARY | 75 | Using where. `ix_tracked_artists_enabled` 가 possible 이나 PK 순 정렬이 더 싸다 |
| 변경 집계 `sync_job_changes WHERE sync_job_id=? GROUP BY action, entity_type` | ref | `ix_sync_job_changes_job` | 1191 | Using index |
| 커버 없는 정규 앨범. `tracked_artists` 를 읽고 `albums` 를 `primary_artist_id` 로 조인 | ALL + ref | (t) 없음, (a) `ix_albums_artist_type_cover` | 75 / 1 | t Using where. a Using where; Using index |

갱신 겹침은 인덱스만 읽고 filesort 가 남는다. 열린 작업이 거의 없어 행 수는 2다. 추적 아티스트는 테이블이 작아 enabled 인덱스 대신 PK 를 탄다.

## 미리듣기 (2026-12-01)

iTunes 30초 미리듣기는 URL 만 `tracks` 에 둔다. 오디오 파일은 저장하지 않는다. `preview_url` 과 `preview_source` 는 `ck_tracks_preview` 로 함께 있거나 함께 없고, URL 은 `https://` 만 허용한다. `itunes_track_id` 는 UNIQUE 가 아니다. 서로 다른 MusicBrainz 녹음이 같은 iTunes 트랙에 붙을 수 있다. 조회를 마친 곡은 `preview_checked_at` 을 찍어, 백필이 끊겨도 미조회 곡부터 다시 시작한다.

`sync_jobs.job_type` 에 `preview_backfill`, `sync_job_changes.entity_type` 에 `preview` 를 넣었다. 뷰 `v_track_detail`, `v_chart_entry_detail`, `v_chart_latest`(`SELECT d.*` 라 컬럼이 생성 시점에 고정되므로 반드시 다시 만듦), `v_latest_tracks` 에 `preview_url`, `preview_source`, `itunes_track_url` 을 넣었다. 프로시저는 바꾸지 않았다. 배포본은 `db/migrations/005_track_preview.sql` 이고 두 번 적용해도 같다.

인덱스 `ix_tracks_preview_checked (preview_checked_at, track_id)` 는 `preview_checked_at IS NULL` 인 곡을 `track_id` 순으로 자를 때 쓴다. NULL 이 두 번째 컬럼 앞에 모여 있고, `track_id` 가 그 다음이라 `ORDER BY track_id` 에 filesort 가 없다.

### 미리듣기 EXPLAIN

측정: MySQL 8.4, 2026-12-01. `tracks` 9178행, `albums` 2098, `artists` 954. 측정 시점에는 `preview_url` 이 있는 곡이 0건이고 `preview_checked_at IS NULL` 이 9178건이었다.

| 쿼리 | type | key | key_len | rows | Extra |
|---|---|---|---|---|---|
| `tracks WHERE preview_checked_at IS NULL ORDER BY track_id LIMIT 50` | ref | `ix_tracks_preview_checked` | 6 | 9178 | Using where; Using index. filesort 없음 |
| `v_track_detail WHERE track_id = 2` (상수. API 의 `?` 와 같음) | const | `tracks`·`albums`·`track_stats` PRIMARY | 8 | 1 | 파생 테이블로 조건이 내려감. 아티스트 이름은 `track_artists` PK ref |

`FORMAT=TREE` 의 미조회 조회는 `Limit: 50` 이 바깥이고, 안쪽은 `ix_tracks_preview_checked (preview_checked_at=NULL)` 커버링 인덱스다. 비용은 약 924, 추정 행은 NULL 구간 전체인 9178 이다. 지금은 전 곡이 미조회라 그 구간이 테이블과 같다.

`v_track_detail` 은 SELECT 절 서브쿼리 때문에 병합되지 않는다. `track_id` 가 상수면 파생 테이블 안에서 `tracks` PK const 1행으로 줄고, 앨범·통계도 const 다. `track_id = (SELECT MIN(track_id) ...)` 처럼 상수가 아니면 푸시다운이 되지 않아 곡 전체를 읽었다(추정 9221행). API 는 바인딩된 곡 id 만 넣는다.
