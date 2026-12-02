-- =====================================================================
-- 003_latest_tracks_view.sql — 최신 곡 실시간 조회 뷰와 곡 발매일 인덱스
-- 대상: 이미 배포된 RDS. 정의의 원본은 db/schema/03_chart.sql 의 v_latest_tracks.
-- 인기 차트(일/주/월) 스냅숏이 아니다. sp_build_chart 대상이 아니므로 프로시저는 건드리지 않는다.
-- 인덱스 ix_tracks_release_date 는 01_schema.sql 의 tracks 에도 있다.
-- 이미 만들어진 RDS 에는 이 파일이 그 인덱스를 넣는다.
-- 적용: scripts/run-migration.sh db/migrations/003_latest_tracks_view.sql
-- 여러 번 적용해도 결과는 같다(인덱스는 없을 때만 추가, 뷰는 CREATE OR REPLACE).
-- 주의: v_latest_tracks 의 미리듣기 컬럼은 005_track_preview.sql 이 다시 정의한다.
-- 이 파일을 005 이후에 다시 적용하면 뷰에서 그 컬럼이 빠지므로 005 를 한 번 더 적용한다.
-- =====================================================================
USE arirang;

-- 곡 자신의 발매일로 "오늘(KST) 이전" 범위를 탄다. PK(track_id)가 딸려 있어
-- (track_id, release_date, album_id, track_no) 조회는 테이블을 다시 읽지 않는다.
-- 앨범 발매일 분기는 기존 ix_albums_release_date + ix_tracks_album 을 쓴다.
SET @idx := (
  SELECT COUNT(*)
    FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'tracks'
     AND index_name = 'ix_tracks_release_date'
);
SET @ddl := IF(
  @idx = 0,
  'ALTER TABLE tracks ADD INDEX ix_tracks_release_date (release_date, album_id, track_no), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''ix_tracks_release_date already exists'' AS note'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 최신 곡. 발매일 = 곡 release_date, 없으면 앨범 release_date.
-- NULL 과 오늘(세션 time_zone, api 는 +09:00) 이후는 제외.
-- 앨범당 최대 2곡: 발매일이 늦은 순, 같은 날이면 트랙 번호가 작은 순.
-- 앨범이 없는 곡은 한 묶음으로 치지 않는다.
-- UNION·윈도우라 병합되지 않는다. 뷰를 SELECT 한 뒤 LIMIT 하면 제목 조인이 결과 전체에 먼저 붙는다.
-- api 는 이 뷰를 SELECT 하지 않고, 같은 조건으로 곡 id 페이지만 자른 다음 제목을 조인한다.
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
       c.release_date,
       COALESCE(s.review_count, 0) AS review_count,
       s.avg_rating
  FROM capped c
  JOIN tracks t           ON t.track_id = c.track_id
  LEFT JOIN albums a      ON a.album_id = c.album_id
  LEFT JOIN track_stats s ON s.track_id = c.track_id
 WHERE c.album_rn <= 2;
