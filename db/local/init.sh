#!/bin/bash
# db-local 컨테이너 최초 기동 시 실행된다(/docker-entrypoint-initdb.d).
# 왜: 04_grants.sql 의 비밀번호 자리표시자를 .env 값으로 바꿔 서비스 계정을 만든다.
set -euo pipefail

: "${API_DB_PASSWORD:?API_DB_PASSWORD 가 비어 있습니다}"
: "${CATALOG_DB_PASSWORD:?CATALOG_DB_PASSWORD 가 비어 있습니다}"

# sed 치환·SQL 문자열을 깨지 않는 문자만 허용한다
for pw in "$API_DB_PASSWORD" "$CATALOG_DB_PASSWORD"; do
  if [[ ! "$pw" =~ ^[A-Za-z0-9_.@#%+=:,-]+$ ]]; then
    echo "[db-local] DB 비밀번호에 허용되지 않는 문자가 있습니다(영숫자 권장)" >&2
    exit 1
  fi
done

export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"
# 클라이언트 문자셋을 utf8mb4 로 고정한다. 기본값이면 트리거·프로시저 안의 한글(SIGNAL 메시지 등)이 깨져 저장된다
run_sql() { mysql --protocol=socket -uroot --default-character-set=utf8mb4; }

echo "[db-local] 스키마 적용"
run_sql < /schema/01_schema.sql
run_sql < /schema/02_triggers.sql
run_sql < /schema/03_chart.sql
sed -e "s|<API_DB_PASSWORD>|${API_DB_PASSWORD}|g" \
    -e "s|<CATALOG_DB_PASSWORD>|${CATALOG_DB_PASSWORD}|g" \
    /schema/04_grants.sql | run_sql
run_sql < /schema/05_auth.sql
run_sql < /seed/genres.sql
echo "[db-local] 완료"
