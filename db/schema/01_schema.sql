-- =====================================================================
-- 01_schema.sql — Arirang 테이블 정의 (MySQL 8.0+ / AWS RDS)
-- 적용 순서: 01_schema → 02_triggers → 03_chart → 04_grants → 05_auth (scripts/apply-schema.sh)
-- 데이터베이스 이름은 arirang 으로 고정한다(.env 의 DB_NAME 과 일치).
-- 테이블은 최초 1회 생성용이다. 배포된 RDS 변경은 db/migrations/NNN_*.sql 로 한다.
-- =====================================================================

CREATE DATABASE IF NOT EXISTS arirang
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;
USE arirang;

-- FULLTEXT 불용어 끄기: InnoDB 기본 불용어(i, a, is …)는 ngram 토큰에도 적용돼
-- 'IU'(토큰 iu 에 i 포함) 같은 이름이 색인에서 빠진다. 이 설정은 색인을 만드는 시점에 고정된다.
SET SESSION innodb_ft_enable_stopword = OFF;

-- ---------------------------------------------------------------------
-- 카탈로그 영역 (쓰기 소유: catalog 서비스)
-- ---------------------------------------------------------------------

-- 장르 마스터
CREATE TABLE genres (
  genre_id    SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(50)  NOT NULL COMMENT '표시 이름 (예: K-Pop, 발라드)',
  slug        VARCHAR(50)  NOT NULL COMMENT 'URL용 식별자',
  PRIMARY KEY (genre_id),
  UNIQUE KEY uq_genres_name (name),
  UNIQUE KEY uq_genres_slug (slug),
  CONSTRAINT ck_genres_slug CHECK (slug REGEXP '^[a-z0-9-]+$')
) ENGINE=InnoDB COMMENT='장르';

-- 아티스트. mbid 는 외부 재수집 시 UPSERT 기준(NULL 은 수동 등록)
CREATE TABLE artists (
  artist_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  mbid        CHAR(36)     NULL COMMENT 'MusicBrainz artist MBID',
  name        VARCHAR(255) NOT NULL COMMENT '대표 표기 (MusicBrainz name)',
  name_ko     VARCHAR(255) NULL COMMENT '한글 표기(별칭)',
  sort_name   VARCHAR(255) NULL,
  artist_type ENUM('person','group','orchestra','choir','character','other') NULL,
  country     CHAR(2)      NULL COMMENT 'ISO 3166-1 alpha-2',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (artist_id),
  UNIQUE KEY uq_artists_mbid (mbid),
  FULLTEXT KEY ft_artists_name (name, name_ko) WITH PARSER ngram
) ENGINE=InnoDB COMMENT='아티스트';

-- 앨범(MusicBrainz release-group 단위). 커버는 URL만 저장한다
CREATE TABLE albums (
  album_id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  mbid              CHAR(36)     NULL COMMENT 'MusicBrainz release-group MBID',
  release_mbid      CHAR(36)     NULL COMMENT '대표 release MBID (커버 조회용)',
  title             VARCHAR(255) NOT NULL,
  title_ko          VARCHAR(255) NULL COMMENT '한글 표기',
  album_type        ENUM('album','single','ep','broadcast','other') NULL,
  release_date      DATE         NULL,
  primary_artist_id BIGINT UNSIGNED NULL,
  cover_url         VARCHAR(500) NULL COMMENT '커버 이미지 URL (파일은 저장하지 않음)',
  cover_source      ENUM('caa','itunes','manual') NULL COMMENT '커버 출처',
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (album_id),
  UNIQUE KEY uq_albums_mbid (mbid),
  KEY ix_albums_primary_artist (primary_artist_id),
  KEY ix_albums_release_date (release_date),
  -- 추적 아티스트의 커버 없는 정규 앨범을 세는 쿼리
  KEY ix_albums_artist_type_cover (primary_artist_id, album_type, cover_url),
  FULLTEXT KEY ft_albums_title (title, title_ko) WITH PARSER ngram,
  CONSTRAINT fk_albums_primary_artist FOREIGN KEY (primary_artist_id)
    REFERENCES artists (artist_id) ON DELETE SET NULL,
  -- 커버 URL과 출처는 함께 있거나 함께 없다
  CONSTRAINT ck_albums_cover CHECK ((cover_url IS NULL) = (cover_source IS NULL))
) ENGINE=InnoDB COMMENT='앨범';

-- 곡(MusicBrainz recording 단위)
CREATE TABLE tracks (
  track_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  mbid         CHAR(36)     NULL COMMENT 'MusicBrainz recording MBID',
  isrc         CHAR(12)     NULL COMMENT '국제 표준 녹음 코드',
  title        VARCHAR(255) NOT NULL,
  title_ko     VARCHAR(255) NULL COMMENT '한글 표기',
  album_id     BIGINT UNSIGNED NULL,
  track_no     SMALLINT UNSIGNED NULL,
  duration_ms  INT UNSIGNED NULL,
  release_date DATE         NULL,
  source       ENUM('musicbrainz','itunes','manual') NOT NULL DEFAULT 'musicbrainz' COMMENT '메타데이터 출처',
  -- 30초 미리듣기. 오디오 파일은 저장하지 않고 iTunes URL만 둔다(앨범 홍보 목적).
  preview_url    VARCHAR(500) NULL COMMENT '30초 미리듣기 오디오 URL (오디오 파일 자체는 저장하지 않음, 앨범 홍보 목적)',
  preview_source ENUM('itunes') NULL COMMENT '미리듣기 출처',
  -- 서로 다른 MusicBrainz 녹음이 같은 iTunes 트랙에 붙을 수 있어 UNIQUE가 아니다.
  itunes_track_id BIGINT UNSIGNED NULL COMMENT 'iTunes trackId (재조회·식별용, UNIQUE 아님)',
  itunes_track_url VARCHAR(500) NULL COMMENT 'iTunes / Apple Music 곡 페이지 URL (앨범 홍보 링크)',
  preview_checked_at DATETIME NULL COMMENT 'iTunes 미리듣기 최종 조회 시각 (재시도·재개 관리용)',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (track_id),
  UNIQUE KEY uq_tracks_mbid (mbid),
  UNIQUE KEY uq_tracks_isrc (isrc),
  KEY ix_tracks_album (album_id, track_no),
  -- 최신 곡: 곡 발매일 <= 오늘 범위. 003 마이그레이션과 같다
  KEY ix_tracks_release_date (release_date, album_id, track_no),
  -- 미조회(preview_checked_at IS NULL) 곡을 track_id 순으로 잘라 백필을 재개한다
  KEY ix_tracks_preview_checked (preview_checked_at, track_id),
  FULLTEXT KEY ft_tracks_title (title, title_ko) WITH PARSER ngram,
  CONSTRAINT fk_tracks_album FOREIGN KEY (album_id)
    REFERENCES albums (album_id) ON DELETE SET NULL,
  CONSTRAINT ck_tracks_isrc CHECK (isrc IS NULL OR isrc REGEXP '^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$'),
  CONSTRAINT ck_tracks_duration CHECK (duration_ms IS NULL OR duration_ms > 0),
  CONSTRAINT ck_tracks_preview CHECK ((preview_url IS NULL) = (preview_source IS NULL)),
  CONSTRAINT ck_tracks_preview_url CHECK (preview_url IS NULL OR preview_url LIKE 'https://%'),
  CONSTRAINT ck_tracks_itunes_url CHECK (itunes_track_url IS NULL OR itunes_track_url LIKE 'https://%')
) ENGINE=InnoDB COMMENT='곡';

-- 곡-아티스트 N:M (크레딧 순서와 피처링 구분)
CREATE TABLE track_artists (
  track_id   BIGINT UNSIGNED  NOT NULL,
  artist_id  BIGINT UNSIGNED  NOT NULL,
  position   TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '크레딧 표기 순서',
  role       ENUM('main','featured') NOT NULL DEFAULT 'main',
  PRIMARY KEY (track_id, artist_id),
  KEY ix_track_artists_artist (artist_id),
  CONSTRAINT fk_track_artists_track FOREIGN KEY (track_id)
    REFERENCES tracks (track_id) ON DELETE CASCADE,
  CONSTRAINT fk_track_artists_artist FOREIGN KEY (artist_id)
    REFERENCES artists (artist_id) ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='곡-아티스트 크레딧';

-- 곡-장르 N:M
CREATE TABLE track_genres (
  track_id  BIGINT UNSIGNED   NOT NULL,
  genre_id  SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (track_id, genre_id),
  KEY ix_track_genres_genre (genre_id),
  CONSTRAINT fk_track_genres_track FOREIGN KEY (track_id)
    REFERENCES tracks (track_id) ON DELETE CASCADE,
  CONSTRAINT fk_track_genres_genre FOREIGN KEY (genre_id)
    REFERENCES genres (genre_id) ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='곡-장르';

-- ---------------------------------------------------------------------
-- 회원·리뷰 영역 (쓰기 소유: api 서비스)
-- ---------------------------------------------------------------------

CREATE TABLE users (
  user_id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email         VARCHAR(255) NOT NULL COMMENT '대소문자 무시 UNIQUE(ai_ci 콜레이션)',
  password_hash VARCHAR(255) NOT NULL COMMENT 'bcrypt/argon2 해시',
  nickname      VARCHAR(30)  NOT NULL,
  role          ENUM('user','admin') NOT NULL DEFAULT 'user',
  is_demo       BOOLEAN      NOT NULL DEFAULT FALSE COMMENT '시드 스크립트로 만든 데모 계정',
  -- 미인증 회원도 이 테이블의 행이다. NULL 이면 인증 전이고, email UNIQUE 가 대기·완료를 함께 지킨다.
  email_verified_at   DATETIME(3) NULL COMMENT '이메일 소유 확인 시각',
  -- JWT pca(밀리초)와 비교한다. 비밀번호가 바뀌면 이전 쿠키는 거절된다.
  password_changed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '비밀번호 변경 시각',
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_nickname (nickname),
  CONSTRAINT ck_users_email CHECK (email LIKE '%_@_%'),
  CONSTRAINT ck_users_nickname CHECK (CHAR_LENGTH(nickname) BETWEEN 2 AND 30)
) ENGINE=InnoDB COMMENT='회원';

-- 이메일 인증·비밀번호 재설정 코드. 평문 코드는 저장하지 않고 HMAC-SHA256 hex 만 둔다.
-- 발급·소비는 sp_issue_email_code / sp_consume_email_code (05_auth.sql) 만 수행한다.
CREATE TABLE email_codes (
  email_code_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL,
  purpose       ENUM('signup','password_reset') NOT NULL,
  code_hash     CHAR(64) NOT NULL COMMENT 'HMAC-SHA256 hex',
  expires_at    DATETIME(3) NOT NULL,
  attempts      TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '틀린 횟수. 5 이면 더 받지 않는다',
  consumed_at   DATETIME(3) NULL COMMENT '성공·만료·새 코드 발급으로 무효가 된 시각',
  request_ip    VARCHAR(45) NULL COMMENT '발급 요청 IP. 시간당 발송 상한',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (email_code_id),
  KEY ix_email_codes_user_purpose_created (user_id, purpose, created_at),
  KEY ix_email_codes_active (user_id, purpose, consumed_at, email_code_id),
  KEY ix_email_codes_ip_created (request_ip, created_at),
  CONSTRAINT fk_email_codes_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT ck_email_codes_attempts CHECK (attempts <= 5),
  CONSTRAINT ck_email_codes_hash CHECK (CHAR_LENGTH(code_hash) = 64),
  CONSTRAINT ck_email_codes_expiry CHECK (expires_at > created_at)
) ENGINE=InnoDB COMMENT='이메일 인증 코드';

-- 발송 이력. 수신 주소는 마스킹만 남긴다. api 는 INSERT 만 한다.
CREATE TABLE email_deliveries (
  email_delivery_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id             BIGINT UNSIGNED NULL,
  purpose             ENUM('signup','password_reset') NOT NULL,
  recipient_masked    VARCHAR(255) NOT NULL COMMENT '마스킹된 수신 주소',
  provider_message_id VARCHAR(128) NULL,
  status              ENUM('sent','failed','dry_run') NOT NULL,
  error_code          VARCHAR(64) NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (email_delivery_id),
  KEY ix_email_deliveries_user_purpose_created (user_id, purpose, created_at),
  KEY ix_email_deliveries_created (created_at),
  CONSTRAINT fk_email_deliveries_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE SET NULL,
  CONSTRAINT ck_email_deliveries_mask CHECK (CHAR_LENGTH(recipient_masked) BETWEEN 3 AND 255)
) ENGINE=InnoDB COMMENT='메일 발송 이력';

-- 리뷰·평점. 1인 1곡 1리뷰, 평점 1~10 은 DB가 강제한다.
-- FK가 RESTRICT 인 이유: MySQL은 FK CASCADE로 지워지는 행에 트리거를 실행하지 않으므로,
-- 회원/곡 삭제가 리뷰를 연쇄 삭제하면 track_stats 가 어긋난다. 리뷰는 반드시 DELETE 문으로 지운다.
CREATE TABLE reviews (
  review_id   BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED  NOT NULL,
  track_id    BIGINT UNSIGNED  NOT NULL,
  rating      TINYINT UNSIGNED NOT NULL COMMENT '1~10',
  body        TEXT             NULL COMMENT '리뷰 본문(선택)',
  like_count  INT UNSIGNED     NOT NULL DEFAULT 0 COMMENT 'review_likes 트리거가 유지',
  created_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '평점/본문 변경 시각(트리거가 갱신)',
  PRIMARY KEY (review_id),
  UNIQUE KEY uq_reviews_user_track (user_id, track_id),
  KEY ix_reviews_track_created (track_id, created_at),   -- 곡 상세: 최신 리뷰 목록
  KEY ix_reviews_track_rating (track_id, rating),        -- 곡 상세: 평점 분포(커버링)
  KEY ix_reviews_created_track (created_at, track_id, rating), -- 차트: 기간 범위 집계(커버링)
  CONSTRAINT fk_reviews_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_reviews_track FOREIGN KEY (track_id)
    REFERENCES tracks (track_id) ON DELETE RESTRICT,
  CONSTRAINT ck_reviews_rating CHECK (rating BETWEEN 1 AND 10),
  CONSTRAINT ck_reviews_body CHECK (body IS NULL OR CHAR_LENGTH(body) <= 5000)
) ENGINE=InnoDB COMMENT='리뷰·평점';

-- 리뷰 좋아요(도움돼요). 본인 리뷰 금지는 트리거가 검사한다
CREATE TABLE review_likes (
  user_id    BIGINT UNSIGNED NOT NULL,
  review_id  BIGINT UNSIGNED NOT NULL,
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, review_id),
  KEY ix_review_likes_review (review_id),
  CONSTRAINT fk_review_likes_user FOREIGN KEY (user_id)
    REFERENCES users (user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_review_likes_review FOREIGN KEY (review_id)
    REFERENCES reviews (review_id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='리뷰 좋아요';

-- ---------------------------------------------------------------------
-- 집계·이력 영역 (쓰기: 트리거와 프로시저만)
-- ---------------------------------------------------------------------

-- 곡별 누적 통계. 앱은 읽기만 하고 갱신은 02_triggers.sql 의 트리거가 한다
CREATE TABLE track_stats (
  track_id     BIGINT UNSIGNED NOT NULL,
  review_count INT UNSIGNED    NOT NULL DEFAULT 0,
  rating_sum   INT UNSIGNED    NOT NULL DEFAULT 0,
  avg_rating   DECIMAL(4,2)    NULL COMMENT 'rating_sum / review_count, 리뷰 없으면 NULL',
  updated_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (track_id),
  CONSTRAINT fk_track_stats_track FOREIGN KEY (track_id)
    REFERENCES tracks (track_id) ON DELETE CASCADE,
  -- 평점이 1~10 이므로 합계는 건수의 1배~10배 사이여야 한다(트리거 오류 감지용)
  CONSTRAINT ck_track_stats_sum CHECK (rating_sum BETWEEN review_count AND review_count * 10)
) ENGINE=InnoDB COMMENT='곡별 평점 통계(트리거 유지)';

-- 리뷰 수정/삭제 이력. 원본이 지워져도 남도록 FK를 걸지 않는다
CREATE TABLE review_audit (
  audit_id    BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  review_id   BIGINT UNSIGNED  NOT NULL,
  user_id     BIGINT UNSIGNED  NOT NULL,
  track_id    BIGINT UNSIGNED  NOT NULL,
  action      ENUM('UPDATE','DELETE') NOT NULL,
  old_rating  TINYINT UNSIGNED NOT NULL,
  new_rating  TINYINT UNSIGNED NULL,
  old_body    TEXT             NULL,
  new_body    TEXT             NULL,
  db_user     VARCHAR(288)     NOT NULL COMMENT '변경을 실행한 DB 계정(USER())',
  changed_at  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY ix_review_audit_review (review_id, changed_at),
  KEY ix_review_audit_user (user_id, changed_at),
  CONSTRAINT ck_review_audit_new CHECK ((action = 'DELETE') = (new_rating IS NULL))
) ENGINE=InnoDB COMMENT='리뷰 변경 이력(트리거 기록)';

-- 차트 스냅숏: (유형, 시작일)당 1개. sp_build_chart 가 교체한다
CREATE TABLE chart_snapshots (
  snapshot_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  chart_type    ENUM('daily','weekly','monthly') NOT NULL,
  period_start  DATE            NOT NULL,
  period_end    DATE            NOT NULL COMMENT '종료일 포함',
  min_votes     INT UNSIGNED    NOT NULL COMMENT '베이지안 m',
  global_avg    DECIMAL(6,4)    NULL COMMENT '기간 전체 평균 C (리뷰 없으면 NULL)',
  total_reviews INT UNSIGNED    NOT NULL,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (snapshot_id),
  UNIQUE KEY uq_chart_snapshots_period (chart_type, period_start),
  CONSTRAINT ck_chart_snapshots_period CHECK (period_end >= period_start)
) ENGINE=InnoDB COMMENT='차트 스냅숏';

-- 차트 항목(TOP 100). rank 는 예약어라 rank_no 를 쓴다
CREATE TABLE chart_entries (
  snapshot_id  BIGINT UNSIGNED   NOT NULL,
  rank_no      SMALLINT UNSIGNED NOT NULL,
  track_id     BIGINT UNSIGNED   NOT NULL,
  score        DECIMAL(6,4)      NOT NULL COMMENT '베이지안 가중 평균',
  avg_rating   DECIMAL(4,2)      NOT NULL COMMENT '기간 내 단순 평균 R',
  review_count INT UNSIGNED      NOT NULL COMMENT '기간 내 리뷰 수 v',
  prev_rank    SMALLINT UNSIGNED NULL COMMENT '직전 스냅숏 순위, 없으면 NEW',
  PRIMARY KEY (snapshot_id, rank_no),
  UNIQUE KEY uq_chart_entries_track (snapshot_id, track_id),
  KEY ix_chart_entries_track (track_id),
  CONSTRAINT fk_chart_entries_snapshot FOREIGN KEY (snapshot_id)
    REFERENCES chart_snapshots (snapshot_id) ON DELETE CASCADE,
  CONSTRAINT fk_chart_entries_track FOREIGN KEY (track_id)
    REFERENCES tracks (track_id) ON DELETE RESTRICT,
  CONSTRAINT ck_chart_entries_rank CHECK (rank_no BETWEEN 1 AND 100)
) ENGINE=InnoDB COMMENT='차트 항목';

-- 외부 API 동기화·배치 작업 이력 (쓰기 소유: catalog)
CREATE TABLE sync_jobs (
  sync_job_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  job_type      ENUM('seed','search_import','refresh','chart_build','artist_import','preview_backfill') NOT NULL COMMENT 'artist_import=추적 아티스트 적재, refresh=매일 갱신, preview_backfill=iTunes 미리듣기 백필',
  status        ENUM('queued','running','succeeded','failed') NOT NULL DEFAULT 'queued',
  params        JSON            NULL COMMENT '요청 파라미터(검색어, 기간 등)',
  requested_by  BIGINT UNSIGNED NULL COMMENT '요청한 회원(배치는 NULL)',
  items_total   INT UNSIGNED    NOT NULL DEFAULT 0,
  items_done    INT UNSIGNED    NOT NULL DEFAULT 0,
  error_message VARCHAR(1000)   NULL,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at    DATETIME        NULL,
  finished_at   DATETIME        NULL,
  PRIMARY KEY (sync_job_id),
  KEY ix_sync_jobs_status (status, created_at),
  KEY ix_sync_jobs_type (job_type, created_at),
  -- 같은 종류가 queued/running 인지 확인(갱신 겹침 방지)
  KEY ix_sync_jobs_type_status (job_type, status, sync_job_id),
  CONSTRAINT fk_sync_jobs_user FOREIGN KEY (requested_by)
    REFERENCES users (user_id) ON DELETE SET NULL,
  CONSTRAINT ck_sync_jobs_time CHECK (finished_at IS NULL OR started_at IS NULL OR finished_at >= started_at)
) ENGINE=InnoDB COMMENT='동기화·배치 작업';

-- 외부에서 주기적으로 맞출 아티스트. 확정된 mbid 가 있으면 다음 실행은 검색하지 않는다.
-- 같은 사람(악동뮤지션/AKMU 등)은 mbid UNIQUE 로 한 행만 남기고, 나머지는 resolve_status=duplicate, enabled=0.
CREATE TABLE tracked_artists (
  tracked_artist_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  artist_id         BIGINT UNSIGNED NULL COMMENT 'artists 연결. MBID 확정 후 채운다',
  name              VARCHAR(255) NOT NULL COMMENT '시드 표기. 재검색 키',
  mbid              CHAR(36) NULL COMMENT '확정된 MusicBrainz artist MBID',
  genre_slug        VARCHAR(50) NULL COMMENT '적재한 곡에 붙일 genres.slug',
  enabled           BOOLEAN NOT NULL DEFAULT TRUE COMMENT '0이면 정기 갱신에서 제외',
  resolve_status    ENUM('pending','resolved','ambiguous','not_found','failed','duplicate') NOT NULL DEFAULT 'pending',
  resolve_note      VARCHAR(500) NULL COMMENT '모호·실패 사유',
  last_synced_at    DATETIME NULL,
  last_sync_job_id  BIGINT UNSIGNED NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tracked_artist_id),
  UNIQUE KEY uq_tracked_artists_name (name),
  UNIQUE KEY uq_tracked_artists_mbid (mbid),
  KEY ix_tracked_artists_enabled (enabled, tracked_artist_id),
  KEY ix_tracked_artists_artist (artist_id),
  CONSTRAINT fk_tracked_artists_artist FOREIGN KEY (artist_id)
    REFERENCES artists (artist_id) ON DELETE SET NULL,
  CONSTRAINT fk_tracked_artists_genre FOREIGN KEY (genre_slug)
    REFERENCES genres (slug) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_tracked_artists_job FOREIGN KEY (last_sync_job_id)
    REFERENCES sync_jobs (sync_job_id) ON DELETE SET NULL,
  CONSTRAINT ck_tracked_artists_mbid CHECK (mbid IS NULL OR mbid REGEXP '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
) ENGINE=InnoDB COMMENT='카탈로그 추적 아티스트';

-- 값이 바뀐 항목만 남긴다. 동일한 재수집은 행을 만들지 않고 작업 요약 건수로만 센다.
-- 트리거로 두지 않은 이유: 값이 그대로인 ON DUPLICATE KEY UPDATE 도 UPDATE 트리거가 실행되고,
-- 크레딧(N:M)·조회 실패는 한 행의 OLD/NEW 로 표현되지 않는다. 작업 번호는 세션 변수가 필요하다.
-- 그래서 catalog 가 적재 트랜잭션 안에서 직접 기록한다. track_stats 는 계속 트리거가 유지한다.
CREATE TABLE sync_job_changes (
  change_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sync_job_id    BIGINT UNSIGNED NOT NULL,
  entity_type    ENUM('artist','album','track','cover','preview') NOT NULL,
  entity_id      BIGINT UNSIGNED NULL COMMENT '대상 PK. 행이 생기기 전에 실패하면 NULL',
  action         ENUM('inserted','updated','skipped','failed') NOT NULL,
  changed_fields JSON NULL COMMENT '바뀐 컬럼의 {from,to}',
  message        VARCHAR(500) NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (change_id),
  KEY ix_sync_job_changes_job (sync_job_id, action, entity_type),
  KEY ix_sync_job_changes_entity (entity_type, entity_id),
  CONSTRAINT fk_sync_job_changes_job FOREIGN KEY (sync_job_id)
    REFERENCES sync_jobs (sync_job_id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='카탈로그 동기화 변경 내역';
