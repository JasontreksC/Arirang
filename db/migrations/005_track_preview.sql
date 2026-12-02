-- =====================================================================
-- 005_track_preview.sql — iTunes 30초 미리듣기 URL
-- 대상: 이미 배포된 RDS. 정의의 원본은 db/schema/01_schema.sql, db/schema/03_chart.sql.
-- 오디오 파일은 저장하지 않는다. preview_url 은 https URL 만 허용하고 preview_source 와 함께 있거나 함께 없다.
-- itunes_track_id 는 UNIQUE 가 아니다. 서로 다른 MusicBrainz 녹음이 같은 iTunes 트랙에 붙을 수 있다.
-- 프로시저(sp_build_chart*)는 건드리지 않는다. 뷰만 다시 만든다.
-- MySQL 은 SELECT d.* 뷰의 컬럼 목록을 생성 시점에 고정하므로 v_chart_latest 를 반드시 다시 만든다.
--   그 뷰가 살아있는 동안 아래 뷰의 컬럼을 늘리면 1356 으로 실패한다. 그래서 의존 뷰를 먼저 지운다.
-- 적용: scripts/run-migration.sh db/migrations/005_track_preview.sql
-- 여러 번 적용해도 된다(없는 컬럼·인덱스·제약만 추가, ENUM 은 새 값이 없을 때만 수정, 뷰는 교체).
-- =====================================================================
USE arirang;

-- ---------------------------------------------------------------------
-- tracks 컬럼
-- ---------------------------------------------------------------------
SET @need_preview_url := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND COLUMN_NAME = 'preview_url'
);
SET @sql_preview_url := IF(@need_preview_url = 1,
  'ALTER TABLE tracks ADD COLUMN preview_url VARCHAR(500) NULL COMMENT ''30초 미리듣기 오디오 URL (오디오 파일 자체는 저장하지 않음, 앨범 홍보 목적)'' AFTER source',
  'DO 0');
PREPARE stmt_preview_url FROM @sql_preview_url;
EXECUTE stmt_preview_url;
DEALLOCATE PREPARE stmt_preview_url;

SET @need_preview_source := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND COLUMN_NAME = 'preview_source'
);
SET @sql_preview_source := IF(@need_preview_source = 1,
  'ALTER TABLE tracks ADD COLUMN preview_source ENUM(''itunes'') NULL COMMENT ''미리듣기 출처'' AFTER preview_url',
  'DO 0');
PREPARE stmt_preview_source FROM @sql_preview_source;
EXECUTE stmt_preview_source;
DEALLOCATE PREPARE stmt_preview_source;

SET @need_itunes_track_id := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND COLUMN_NAME = 'itunes_track_id'
);
SET @sql_itunes_track_id := IF(@need_itunes_track_id = 1,
  'ALTER TABLE tracks ADD COLUMN itunes_track_id BIGINT UNSIGNED NULL COMMENT ''iTunes trackId (재조회·식별용, UNIQUE 아님)'' AFTER preview_source',
  'DO 0');
PREPARE stmt_itunes_track_id FROM @sql_itunes_track_id;
EXECUTE stmt_itunes_track_id;
DEALLOCATE PREPARE stmt_itunes_track_id;

SET @need_itunes_track_url := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND COLUMN_NAME = 'itunes_track_url'
);
SET @sql_itunes_track_url := IF(@need_itunes_track_url = 1,
  'ALTER TABLE tracks ADD COLUMN itunes_track_url VARCHAR(500) NULL COMMENT ''iTunes / Apple Music 곡 페이지 URL (앨범 홍보 링크)'' AFTER itunes_track_id',
  'DO 0');
PREPARE stmt_itunes_track_url FROM @sql_itunes_track_url;
EXECUTE stmt_itunes_track_url;
DEALLOCATE PREPARE stmt_itunes_track_url;

SET @need_preview_checked := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND COLUMN_NAME = 'preview_checked_at'
);
SET @sql_preview_checked := IF(@need_preview_checked = 1,
  'ALTER TABLE tracks ADD COLUMN preview_checked_at DATETIME NULL COMMENT ''iTunes 미리듣기 최종 조회 시각 (재시도·재개 관리용)'' AFTER itunes_track_url',
  'DO 0');
PREPARE stmt_preview_checked FROM @sql_preview_checked;
EXECUTE stmt_preview_checked;
DEALLOCATE PREPARE stmt_preview_checked;

-- 미조회 곡 페이징. (preview_checked_at, track_id)
SET @need_preview_idx := (
  SELECT COUNT(*) = 0 FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND INDEX_NAME = 'ix_tracks_preview_checked'
);
SET @sql_preview_idx := IF(@need_preview_idx = 1,
  'ALTER TABLE tracks ADD KEY ix_tracks_preview_checked (preview_checked_at, track_id)',
  'DO 0');
PREPARE stmt_preview_idx FROM @sql_preview_idx;
EXECUTE stmt_preview_idx;
DEALLOCATE PREPARE stmt_preview_idx;

SET @need_ck_preview := (
  SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND CONSTRAINT_NAME = 'ck_tracks_preview'
);
SET @sql_ck_preview := IF(@need_ck_preview = 1,
  'ALTER TABLE tracks ADD CONSTRAINT ck_tracks_preview CHECK ((preview_url IS NULL) = (preview_source IS NULL))',
  'DO 0');
PREPARE stmt_ck_preview FROM @sql_ck_preview;
EXECUTE stmt_ck_preview;
DEALLOCATE PREPARE stmt_ck_preview;

SET @need_ck_preview_url := (
  SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND CONSTRAINT_NAME = 'ck_tracks_preview_url'
);
SET @sql_ck_preview_url := IF(@need_ck_preview_url = 1,
  'ALTER TABLE tracks ADD CONSTRAINT ck_tracks_preview_url CHECK (preview_url IS NULL OR preview_url LIKE ''https://%'')',
  'DO 0');
PREPARE stmt_ck_preview_url FROM @sql_ck_preview_url;
EXECUTE stmt_ck_preview_url;
DEALLOCATE PREPARE stmt_ck_preview_url;

SET @need_ck_itunes_url := (
  SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'arirang' AND TABLE_NAME = 'tracks' AND CONSTRAINT_NAME = 'ck_tracks_itunes_url'
);
SET @sql_ck_itunes_url := IF(@need_ck_itunes_url = 1,
  'ALTER TABLE tracks ADD CONSTRAINT ck_tracks_itunes_url CHECK (itunes_track_url IS NULL OR itunes_track_url LIKE ''https://%'')',
  'DO 0');
PREPARE stmt_ck_itunes_url FROM @sql_ck_itunes_url;
EXECUTE stmt_ck_itunes_url;
DEALLOCATE PREPARE stmt_ck_itunes_url;

-- ---------------------------------------------------------------------
-- ENUM
-- ---------------------------------------------------------------------
SET @need_job_enum := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'sync_jobs' AND COLUMN_NAME = 'job_type'
     AND COLUMN_TYPE LIKE '%preview_backfill%'
);
SET @sql_job_enum := IF(@need_job_enum = 1,
  'ALTER TABLE sync_jobs MODIFY job_type ENUM(''seed'',''search_import'',''refresh'',''chart_build'',''artist_import'',''preview_backfill'') NOT NULL COMMENT ''artist_import=추적 아티스트 적재, refresh=매일 갱신, preview_backfill=iTunes 미리듣기 백필''',
  'DO 0');
PREPARE stmt_job_enum FROM @sql_job_enum;
EXECUTE stmt_job_enum;
DEALLOCATE PREPARE stmt_job_enum;

SET @need_entity_enum := (
  SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'arirang' AND TABLE_NAME = 'sync_job_changes' AND COLUMN_NAME = 'entity_type'
     AND COLUMN_TYPE LIKE '%preview%'
);
SET @sql_entity_enum := IF(@need_entity_enum = 1,
  'ALTER TABLE sync_job_changes MODIFY entity_type ENUM(''artist'',''album'',''track'',''cover'',''preview'') NOT NULL',
  'DO 0');
PREPARE stmt_entity_enum FROM @sql_entity_enum;
EXECUTE stmt_entity_enum;
DEALLOCATE PREPARE stmt_entity_enum;

-- ---------------------------------------------------------------------
-- 뷰. v_chart_latest 는 SELECT d.* 라 컬럼이 생성 시점에 고정된다.
-- 의존 뷰를 먼저 지운 뒤 상세 → 차트 항목 → 최신 스냅숏 → 최신 곡 순으로 다시 만든다.
-- 정의는 db/schema/03_chart.sql 과 같다. 프로시저는 호출하지 않는다.
-- ---------------------------------------------------------------------
DROP VIEW IF EXISTS v_chart_latest;
DROP VIEW IF EXISTS v_chart_entry_detail;

CREATE OR REPLACE VIEW v_track_detail AS
SELECT
  t.track_id,
  t.mbid,
  t.isrc,
  t.title,
  t.title_ko,
  t.duration_ms,
  t.release_date,
  t.preview_url,
  t.preview_source,
  t.itunes_track_url,
  t.source,
  a.album_id,
  a.title         AS album_title,
  a.title_ko      AS album_title_ko,
  a.cover_url,
  a.cover_source,
  (SELECT GROUP_CONCAT(COALESCE(ar.name_ko, ar.name) ORDER BY ta.position SEPARATOR ', ')
     FROM track_artists ta
     JOIN artists ar ON ar.artist_id = ta.artist_id
    WHERE ta.track_id = t.track_id) AS artist_names,
  COALESCE(s.review_count, 0) AS review_count,
  s.avg_rating
FROM tracks t
LEFT JOIN albums a      ON a.album_id = t.album_id
LEFT JOIN track_stats s ON s.track_id = t.track_id;

CREATE OR REPLACE VIEW v_chart_entry_detail AS
SELECT
  cs.snapshot_id,
  cs.chart_type,
  cs.period_start,
  cs.period_end,
  ce.rank_no,
  ce.prev_rank,
  CASE
    WHEN ce.prev_rank IS NULL       THEN 'NEW'
    WHEN ce.prev_rank > ce.rank_no  THEN 'UP'
    WHEN ce.prev_rank < ce.rank_no  THEN 'DOWN'
    ELSE 'SAME'
  END AS movement,
  CAST(ce.prev_rank AS SIGNED) - CAST(ce.rank_no AS SIGNED) AS rank_change,
  ce.score,
  ce.avg_rating,
  ce.review_count,
  ce.track_id,
  v.title,
  v.title_ko,
  v.artist_names,
  v.album_id,
  v.album_title,
  v.cover_url,
  v.preview_url,
  v.preview_source,
  v.itunes_track_url
FROM chart_snapshots cs
JOIN chart_entries ce  ON ce.snapshot_id = cs.snapshot_id
JOIN v_track_detail v  ON v.track_id = ce.track_id;

CREATE OR REPLACE VIEW v_chart_latest AS
SELECT d.*
FROM v_chart_entry_detail d
JOIN (
  SELECT chart_type, MAX(period_start) AS period_start
    FROM chart_snapshots
   GROUP BY chart_type
) latest
  ON latest.chart_type = d.chart_type
 AND latest.period_start = d.period_start;

CREATE OR REPLACE VIEW v_latest_tracks AS
WITH eligible AS (
  SELECT t.track_id, t.release_date AS release_date, t.album_id, t.track_no
    FROM tracks t
   WHERE t.release_date IS NOT NULL
     AND t.release_date <= CURDATE()
  UNION ALL
  SELECT t.track_id, a.release_date, t.album_id, t.track_no
    FROM albums a
    JOIN tracks t
      ON t.album_id = a.album_id
     AND t.release_date IS NULL
   WHERE a.release_date IS NOT NULL
     AND a.release_date <= CURDATE()
),
capped AS (
  SELECT track_id, release_date, album_id, track_no,
         ROW_NUMBER() OVER (
           PARTITION BY album_id, IF(album_id IS NULL, track_id, 0)
           ORDER BY release_date DESC, track_no IS NULL, track_no, track_id
         ) AS album_rn
    FROM eligible
)
SELECT c.track_id,
       t.title,
       t.title_ko,
       c.album_id,
       a.title AS album_title,
       c.track_no,
       a.cover_url,
       t.preview_url,
       t.preview_source,
       t.itunes_track_url,
       c.release_date,
       COALESCE(s.review_count, 0) AS review_count,
       s.avg_rating
  FROM capped c
  JOIN tracks t           ON t.track_id = c.track_id
  LEFT JOIN albums a      ON a.album_id = c.album_id
  LEFT JOIN track_stats s ON s.track_id = c.track_id
 WHERE c.album_rn <= 2;
