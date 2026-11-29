# ERD — Arirang

기준: `db/schema/01_schema.sql` (2026-11-27 초안). 스키마를 바꾸면 이 문서도 함께 고친다(AGENTS 4장).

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
    ENUM job_type
    ENUM status
    JSON params
    BIGINT requested_by FK
  }
```

## 영역과 쓰기 소유

| 영역 | 테이블 | 쓰기 주체 |
|---|---|---|
| 카탈로그 | artists, albums, tracks, track_artists, genres, track_genres, sync_jobs | catalog 계정 |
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
