#!/usr/bin/env bash
# 데모 회원·리뷰·좋아요를 넣고(db/seed/demo_reviews.sql), 지난 기간 차트를 오래된 순서로 집계한다.
# 순서대로 집계해야 각 스냅숏의 prev_rank(순위 변동)가 앞 기간과 비교된다.
# 관리자 계정(DB_ADMIN_*, db-local 이면 root)으로 실행한다: api 계정은 작성일(created_at)을 정할 수 없게 막혀 있다.
#
# 사용: scripts/seed-demo.sh
# 먼저 scripts/seed-catalog.sh 로 곡을 적재해 두어야 리뷰가 생긴다.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

MIN_VOTES="$(env_get CHART_MIN_VOTES 3)"
[[ "$MIN_VOTES" =~ ^[0-9]+$ ]] || die "CHART_MIN_VOTES 는 0 이상의 정수여야 합니다"

admin_mysql_init

echo "▶ 데모 데이터 적재"
admin_mysql -t < db/seed/demo_reviews.sql

# 집계할 기준일 목록을 DB(KST)에서 만든다: 최근 14일, 최근 6주(각 주 월요일), 최근 2개월(각 월 1일)
echo "▶ 지난 기간 차트 집계(일 14 · 주 6 · 월 2)"
admin_mysql -N arirang <<SQL | admin_mysql arirang
SET time_zone = '+09:00';
WITH RECURSIVE d AS (SELECT 0 AS n UNION ALL SELECT n + 1 FROM d WHERE n < 13)
SELECT CONCAT('CALL sp_build_chart_for_date(''daily'', ''', CURDATE() - INTERVAL n DAY, ''', ${MIN_VOTES});')
  FROM d ORDER BY n DESC;
WITH RECURSIVE w AS (SELECT 0 AS n UNION ALL SELECT n + 1 FROM w WHERE n < 5)
SELECT CONCAT('CALL sp_build_chart_for_date(''weekly'', ''', CURDATE() - INTERVAL (7 * n) DAY, ''', ${MIN_VOTES});')
  FROM w ORDER BY n DESC;
SELECT CONCAT('CALL sp_build_chart_for_date(''monthly'', ''', CURDATE() - INTERVAL 1 MONTH, ''', ${MIN_VOTES});');
SELECT CONCAT('CALL sp_build_chart_for_date(''monthly'', ''', CURDATE(), ''', ${MIN_VOTES});');
SQL

admin_mysql -t arirang <<'SQL'
SELECT chart_type, COUNT(*) AS snapshots, MIN(period_start) AS first_period, MAX(period_start) AS last_period
  FROM chart_snapshots GROUP BY chart_type ORDER BY FIELD(chart_type, 'daily', 'weekly', 'monthly');
SQL
echo "✔ 완료"
