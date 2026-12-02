-- =====================================================================
-- 03_chart.sql — 조회용 뷰와 차트 집계 프로시저
-- 인기 차트(일/주/월)는 sp_build_chart 로만 만든다(AGENTS 5-5). 앱은 CALL 만 한다.
-- v_latest_tracks 는 예외다. 집계 스냅숏이 아니라 발매일 실시간 조회라 프로시저 대상이 아니다.
-- 시간 기준: 앱 커넥션의 time_zone 을 +09:00(KST)으로 두므로 CURDATE() 와 차트 기간 경계는 KST 자정이다.
-- =====================================================================
USE arirang;

-- ---------------------------------------------------------------------
-- 뷰
-- ---------------------------------------------------------------------

-- 곡 상세: 곡 + 앨범/커버 + 아티스트 표기 + 누적 통계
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

-- 모든 스냅숏의 차트 항목 + 순위 변동 + 곡 정보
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

-- 차트 유형별 가장 최근 스냅숏만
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

-- 최신 곡. 인기 차트 스냅숏과 별개이며 sp_build_chart 로 만들지 않는다.
-- 발매일 = 곡 release_date, 없으면 앨범 release_date. NULL 과 오늘(세션 time_zone) 이후는 제외.
-- 앨범당 최대 2곡: 발매일이 늦은 곡을 남기고, 같은 날이면 트랙 번호가 작은 곡을 남긴다.
--   한 앨범이 같은 날 통째로 올라와도 목록을 도배하지 않고, 나중에 추가된 수록곡은 남을 수 있다.
--   앨범이 없는 곡은 묶지 않는다(PARTITION 의 두 번째 키가 곡마다 다르다).
-- COALESCE(곡, 앨범) 한 절로 거르면 날짜 인덱스를 타지 못한다.
--   곡 날짜가 있는 행과, 곡 날짜가 없고 앨범 날짜만 있는 행을 UNION ALL 로 나눈다.
-- UNION 과 윈도우 때문에 이 뷰는 병합되지 않고 임시 테이블이 된다.
--   뷰를 SELECT 한 뒤 LIMIT 하면 제목 조인이 상한 적용 결과 전체에 먼저 붙는다.
--   api 는 뷰를 조회하지 않고, 같은 조건을 베이스 테이블에 건 다음
--   LIMIT 된 파생 테이블에만 제목·아티스트를 조인한다(services/api/src/db/latest.js).
-- 정렬(뷰 밖): release_date DESC, album_id, track_no, track_id.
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

-- ---------------------------------------------------------------------
-- 프로시저
-- ---------------------------------------------------------------------
DELIMITER $$

-- sp_build_chart(유형, 시작일, 종료일(포함), 최소 신뢰 리뷰 수 m)
--   점수 = (v/(v+m))·R + (m/(v+m))·C  =  (기간 내 평점 합 + m·C) / (v + m)
--     R: 기간 내 곡 평균, v: 기간 내 곡 리뷰 수, C: 기간 내 전체 평균
--   한 트랜잭션에서 같은 (유형, 시작일) 스냅숏을 지우고 새로 만든다(멱등).
--   prev_rank 는 같은 유형의 바로 이전 스냅숏에서 가져온다.
DROP PROCEDURE IF EXISTS sp_build_chart $$
CREATE PROCEDURE sp_build_chart(
  IN p_chart_type VARCHAR(10),
  IN p_start      DATE,
  IN p_end        DATE,
  IN p_min_votes  INT UNSIGNED
)
MODIFIES SQL DATA
SQL SECURITY DEFINER
COMMENT '기간 리뷰로 베이지안 점수 TOP 100 차트 스냅숏을 만든다(같은 기간은 교체)'
BEGIN
  DECLARE v_from         DATETIME;
  DECLARE v_to           DATETIME;
  DECLARE v_total        INT UNSIGNED;
  DECLARE v_global_avg   DECIMAL(6,4);
  DECLARE v_snapshot_id  BIGINT UNSIGNED;
  DECLARE v_prev_id      BIGINT UNSIGNED;

  -- 어떤 오류든 스냅숏을 반쯤 만든 상태로 남기지 않는다
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  IF p_chart_type IS NULL OR p_chart_type NOT IN ('daily', 'weekly', 'monthly') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'chart_type 은 daily, weekly, monthly 중 하나여야 합니다';
  END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '기간이 올바르지 않습니다(start <= end)';
  END IF;
  IF p_min_votes IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'min_votes 가 필요합니다';
  END IF;

  -- 종료일을 포함하는 반열린 구간 [시작일 00:00, 종료일+1 00:00) — created_at 인덱스 범위 검색이 된다
  SET v_from = p_start;
  SET v_to   = p_end + INTERVAL 1 DAY;

  START TRANSACTION;

  SELECT COUNT(*), AVG(rating)
    INTO v_total, v_global_avg
    FROM reviews
   WHERE created_at >= v_from AND created_at < v_to;

  -- 멱등: 같은 기간 스냅숏 교체(chart_entries 는 FK CASCADE 로 함께 삭제)
  DELETE FROM chart_snapshots
   WHERE chart_type = p_chart_type AND period_start = p_start;

  SET v_prev_id = (
    SELECT snapshot_id
      FROM chart_snapshots
     WHERE chart_type = p_chart_type AND period_start < p_start
     ORDER BY period_start DESC
     LIMIT 1
  );

  INSERT INTO chart_snapshots
    (chart_type, period_start, period_end, min_votes, global_avg, total_reviews)
  VALUES
    (p_chart_type, p_start, p_end, p_min_votes, v_global_avg, v_total);
  SET v_snapshot_id = LAST_INSERT_ID();

  INSERT INTO chart_entries
    (snapshot_id, rank_no, track_id, score, avg_rating, review_count, prev_rank)
  WITH period_stats AS (
    SELECT track_id,
           COUNT(*)    AS v,
           SUM(rating) AS rating_sum,
           AVG(rating) AS r
      FROM reviews
     WHERE created_at >= v_from AND created_at < v_to
     GROUP BY track_id
  ),
  scored AS (
    SELECT track_id, v, r,
           (rating_sum + p_min_votes * v_global_avg) / (v + p_min_votes) AS score
      FROM period_stats
  ),
  ranked AS (
    SELECT track_id, v, r, score,
           -- 동점이면 리뷰 수가 많은 곡, 그다음 먼저 등록된 곡
           ROW_NUMBER() OVER (ORDER BY score DESC, v DESC, track_id ASC) AS rn
      FROM scored
  )
  SELECT v_snapshot_id, rk.rn, rk.track_id, ROUND(rk.score, 4), ROUND(rk.r, 2), rk.v, prev.rank_no
    FROM ranked rk
    LEFT JOIN chart_entries prev
      ON prev.snapshot_id = v_prev_id AND prev.track_id = rk.track_id
   WHERE rk.rn <= 100;

  COMMIT;
END $$

-- sp_build_chart_for_date(유형, 기준일, m): 기준일이 속한 일/주(월~일)/월 기간을 계산해 sp_build_chart 호출
-- catalog 배치는 보통 '어제'를 기준일로 넘긴다.
DROP PROCEDURE IF EXISTS sp_build_chart_for_date $$
CREATE PROCEDURE sp_build_chart_for_date(
  IN p_chart_type VARCHAR(10),
  IN p_ref_date   DATE,
  IN p_min_votes  INT UNSIGNED
)
MODIFIES SQL DATA
SQL SECURITY DEFINER
COMMENT '기준일이 속한 기간의 차트를 만든다'
BEGIN
  DECLARE v_start DATE;
  DECLARE v_end   DATE;

  IF p_ref_date IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '기준일이 필요합니다';
  END IF;

  CASE p_chart_type
    WHEN 'daily' THEN
      SET v_start = p_ref_date;
      SET v_end   = p_ref_date;
    WHEN 'weekly' THEN
      SET v_start = p_ref_date - INTERVAL WEEKDAY(p_ref_date) DAY;  -- 월요일
      SET v_end   = v_start + INTERVAL 6 DAY;                        -- 일요일
    WHEN 'monthly' THEN
      SET v_start = p_ref_date - INTERVAL (DAYOFMONTH(p_ref_date) - 1) DAY;
      SET v_end   = LAST_DAY(p_ref_date);
    ELSE
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'chart_type 은 daily, weekly, monthly 중 하나여야 합니다';
  END CASE;

  CALL sp_build_chart(p_chart_type, v_start, v_end, p_min_votes);
END $$

DELIMITER ;
