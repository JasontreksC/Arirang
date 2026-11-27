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
| 회원·리뷰 | users, reviews, review_likes | api 계정(컬럼 단위 권한) |
| 집계·이력 | track_stats, review_audit, reviews.like_count | 트리거(02_triggers.sql) |
| 차트 | chart_snapshots, chart_entries | 프로시저 `sp_build_chart`(03_chart.sql) |

## 설계 메모 (보고서용)

- **FK 동작**: `reviews`의 user/track FK는 `RESTRICT`다. MySQL은 FK `CASCADE`로 지워지는 행에 트리거를 실행하지 않아, 연쇄 삭제를 허용하면 `track_stats`가 어긋난다.
- **트리거 SET 순서**: 합계·건수 갱신과 평균 계산을 별도 UPDATE로 나눴다(AGENTS 5-4).
- **수정 판정**: 본문 비교는 `utf8mb4_bin`으로 한다. 기본 콜레이션 `utf8mb4_0900_ai_ci`는 대소문자를 무시해 'Good'→'good' 수정을 놓친다.
- **차트 점수**: `(기간 평점 합 + m·C) / (v + m)` = 베이지안 가중 평균. 같은 (유형, 시작일)은 한 트랜잭션에서 교체한다(멱등).
- **인덱스와 EXPLAIN (MySQL 8.4, 2026-11-27)**

| 쿼리 | 사용 인덱스 | 비고 |
|---|---|---|
| 기간 리뷰 집계(차트) | `ix_reviews_created_track` range | Using index(커버링) |
| 곡 상세 최신 리뷰 | `ix_reviews_track_created` ref | Backward index scan(정렬 없음) |
| 곡 평점 분포 | `ix_reviews_track_rating` ref | Using index(커버링) |
| 한글 부분 검색 | `ft_tracks_title` fulltext(ngram) | '밤편' → '밤편지' 매칭 |
