-- =====================================================================
-- 002_catalog_sync.sql — 추적 아티스트와 동기화 변경 내역
-- 대상: 2026-11-28 에 01_schema.sql 초안으로 만든 RDS
-- 내용: sync_jobs.job_type 에 artist_import 추가, 겹침 확인·커버 조회용 인덱스,
--       tracked_artists, sync_job_changes, catalog 계정 권한.
-- 변경 내역을 트리거로 만들지 않은 이유는 01_schema.sql 의 sync_job_changes 주석과 docs/ERD.md.
-- 적용: scripts/run-migration.sh db/migrations/002_catalog_sync.sql
-- 여러 번 적용해도 된다(없는 것만 만들고, 권한은 다시 줘도 같다).
-- =====================================================================
USE arirang;

SET @need_enum := (
  SELECT COUNT(*) = 0
    FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'sync_jobs' AND COLUMN_NAME = 'job_type'
     AND COLUMN_TYPE LIKE '%artist_import%'
);
SET @sql_enum := IF(@need_enum = 1,
  'ALTER TABLE sync_jobs MODIFY job_type ENUM(''seed'',''search_import'',''refresh'',''chart_build'',''artist_import'') NOT NULL COMMENT ''artist_import=추적 아티스트 적재, refresh=매일 갱신''',
  'DO 0');
PREPARE stmt_enum FROM @sql_enum;
EXECUTE stmt_enum;
DEALLOCATE PREPARE stmt_enum;

SET @need_job_idx := (
  SELECT COUNT(*) = 0
    FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'sync_jobs' AND INDEX_NAME = 'ix_sync_jobs_type_status'
);
SET @sql_job_idx := IF(@need_job_idx = 1,
  'ALTER TABLE sync_jobs ADD KEY ix_sync_jobs_type_status (job_type, status, sync_job_id)',
  'DO 0');
PREPARE stmt_job_idx FROM @sql_job_idx;
EXECUTE stmt_job_idx;
DEALLOCATE PREPARE stmt_job_idx;

SET @need_album_idx := (
  SELECT COUNT(*) = 0
    FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'albums' AND INDEX_NAME = 'ix_albums_artist_type_cover'
);
SET @sql_album_idx := IF(@need_album_idx = 1,
  'ALTER TABLE albums ADD KEY ix_albums_artist_type_cover (primary_artist_id, album_type, cover_url)',
  'DO 0');
PREPARE stmt_album_idx FROM @sql_album_idx;
EXECUTE stmt_album_idx;
DEALLOCATE PREPARE stmt_album_idx;

CREATE TABLE IF NOT EXISTS tracked_artists (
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

CREATE TABLE IF NOT EXISTS sync_job_changes (
  change_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sync_job_id    BIGINT UNSIGNED NOT NULL,
  entity_type    ENUM('artist','album','track','cover') NOT NULL,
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

-- api 의 SELECT ON arirang.* 가 새 테이블 읽기를 이미 포함한다. 쓰기는 주지 않는다.
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.tracked_artists TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT ON arirang.sync_job_changes TO 'arirang_catalog'@'%';
