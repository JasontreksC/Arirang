-- =====================================================================
-- 04_grants.sql — 서비스별 DB 계정과 최소 권한
-- <API_DB_PASSWORD>, <CATALOG_DB_PASSWORD> 는 자리표시자다. 실제 값은 적지 않는다.
--   scripts/apply-schema.sh(RDS)와 db/local/init.sh(로컬)가 .env 값으로 치환해 실행한다.
-- MVP 단계에서는 DB 접속에 TLS를 쓰지 않는다(RFP 0장). ALTER USER 의 REQUIRE NONE 은
--   예전에 REQUIRE SSL 로 만든 계정을 다시 적용할 때 그 요구를 해제하기 위한 것이다.
-- 트리거·프로시저·뷰는 DEFINER(스키마를 적용한 관리자) 권한으로 실행되므로,
--   서비스 계정에는 track_stats, review_audit, chart_* 쓰기 권한을 주지 않는다.
-- =====================================================================

CREATE USER IF NOT EXISTS 'arirang_api'@'%'     IDENTIFIED BY '<API_DB_PASSWORD>';
CREATE USER IF NOT EXISTS 'arirang_catalog'@'%' IDENTIFIED BY '<CATALOG_DB_PASSWORD>';
-- 다시 적용할 때 비밀번호를 .env 와 맞춘다
ALTER USER 'arirang_api'@'%'     IDENTIFIED BY '<API_DB_PASSWORD>'     REQUIRE NONE;
ALTER USER 'arirang_catalog'@'%' IDENTIFIED BY '<CATALOG_DB_PASSWORD>' REQUIRE NONE;

-- ---------------------------------------------------------------------
-- api: 전체 읽기 + 회원/리뷰/좋아요 쓰기
-- ---------------------------------------------------------------------
GRANT SELECT ON arirang.* TO 'arirang_api'@'%';

-- 컬럼 단위 권한: role·is_demo·like_count·created_at 은 api 가 넣거나 바꿀 수 없다
--   (관리자 지정·데모 데이터·과거 날짜 리뷰는 관리자 계정의 시드 스크립트로만 만든다)
GRANT INSERT (email, password_hash, nickname) ON arirang.users        TO 'arirang_api'@'%';
GRANT UPDATE (nickname, password_hash)        ON arirang.users        TO 'arirang_api'@'%';
-- 인증 시각·비밀번호 변경 시각. 코드 테이블은 프로시저(DEFINER)만 고치므로 DML 을 주지 않는다.
GRANT UPDATE (email_verified_at, password_changed_at) ON arirang.users TO 'arirang_api'@'%';
-- 발송 이력은 추가만 한다. 고치거나 지우면 감사 기록이 깨진다.
GRANT INSERT ON arirang.email_deliveries TO 'arirang_api'@'%';
GRANT INSERT (user_id, track_id, rating, body) ON arirang.reviews     TO 'arirang_api'@'%';
GRANT UPDATE (rating, body)                   ON arirang.reviews      TO 'arirang_api'@'%';
GRANT DELETE                                  ON arirang.reviews      TO 'arirang_api'@'%';
GRANT INSERT (user_id, review_id)             ON arirang.review_likes TO 'arirang_api'@'%';
GRANT DELETE                                  ON arirang.review_likes TO 'arirang_api'@'%';

-- ---------------------------------------------------------------------
-- catalog: 카탈로그·작업 이력 쓰기, 차트는 프로시저 실행만
--   회원·리뷰 테이블은 읽을 필요가 없어 권한을 주지 않는다(비밀번호 해시 보호).
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.genres        TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.artists       TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.albums        TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.tracks        TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.track_artists TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.track_genres  TO 'arirang_catalog'@'%';
GRANT SELECT, INSERT, UPDATE         ON arirang.sync_jobs     TO 'arirang_catalog'@'%';
-- 추적 목록은 catalog 만 고친다. api 는 위의 SELECT ON arirang.* 로 읽기만 한다.
GRANT SELECT, INSERT, UPDATE, DELETE ON arirang.tracked_artists TO 'arirang_catalog'@'%';
-- 변경 내역은 추가만 한다. 고치거나 지우면 이력이 깨지므로 catalog 에게는 주지 않는다.
GRANT SELECT, INSERT                 ON arirang.sync_job_changes TO 'arirang_catalog'@'%';
GRANT SELECT ON arirang.track_stats     TO 'arirang_catalog'@'%';
GRANT SELECT ON arirang.chart_snapshots TO 'arirang_catalog'@'%';
GRANT SELECT ON arirang.chart_entries   TO 'arirang_catalog'@'%';

GRANT EXECUTE ON PROCEDURE arirang.sp_build_chart          TO 'arirang_catalog'@'%';
GRANT EXECUTE ON PROCEDURE arirang.sp_build_chart_for_date TO 'arirang_catalog'@'%';
