#!/usr/bin/env bash
# RDS에 db/schema(01~05)와 기본 시드를 순서대로 적용한다.
# 왜: 팀원 PC에 mysql 클라이언트가 없어도 되도록 mysql 컨테이너를 쓰고,
#     DB_HOST=db-tunnel 이면 compose 의 SSH 터널 컨테이너를 거쳐 접속한다.
# 관리자 계정은 .env 의 DB_ADMIN_USER / DB_ADMIN_PASSWORD 를 쓴다(컨테이너에는 넘기지 않는다).
# 비밀번호가 프로세스 인자에 보이지 않도록 임시 옵션 파일(0600)로 mysql 에 전달하고 끝나면 지운다.
#
# 사용: scripts/apply-schema.sh            # 전체 적용(최초 1회)
#       scripts/apply-schema.sh 02 03 04   # 트리거/프로시저/권한만 다시 적용
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

MYSQL_IMAGE="mysql:8.4"

DB_HOST="$(env_require DB_HOST)"
DB_PORT="$(env_get DB_PORT 3306)"
DB_ADMIN_USER="$(env_require DB_ADMIN_USER)"
DB_ADMIN_PASSWORD="$(env_require DB_ADMIN_PASSWORD)"
API_DB_PASSWORD="$(env_require API_DB_PASSWORD)"
CATALOG_DB_PASSWORD="$(env_require CATALOG_DB_PASSWORD)"
check_password_chars API_DB_PASSWORD "$API_DB_PASSWORD"
check_password_chars CATALOG_DB_PASSWORD "$CATALOG_DB_PASSWORD"

[ "$DB_HOST" != "db-local" ] || die "db-local 은 컨테이너 최초 기동 때 자동으로 스키마가 적용됩니다(db/local/init.sh)."

# 적용할 파일 목록
if [ "$#" -gt 0 ]; then
  FILES=()
  for n in "$@"; do
    f="$(ls db/schema/"$n"_*.sql 2>/dev/null | head -n 1 || true)"
    [ -n "$f" ] || die "db/schema/${n}_*.sql 이 없습니다"
    FILES+=("$f")
  done
else
  FILES=(db/schema/01_schema.sql db/schema/02_triggers.sql db/schema/03_chart.sql db/schema/04_grants.sql db/schema/05_auth.sql db/seed/genres.sql)
fi

# 접속 경로: compose 서비스(db-tunnel)면 backend 네트워크에 붙는다
DOCKER_NET_ARGS=()
if [ "$DB_HOST" = "db-tunnel" ]; then
  echo "▶ SSH 터널 컨테이너 기동(db-tunnel)"
  docker compose --profile tunnel up -d --wait db-tunnel
  DOCKER_NET_ARGS=(--network arirang_backend)
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
umask 077
# 옵션 파일의 큰따옴표 값 안에서는 \ 와 " 를 이스케이프해야 특수문자 비밀번호도 그대로 전달된다
ADMIN_PW_ESCAPED="${DB_ADMIN_PASSWORD//\\/\\\\}"
ADMIN_PW_ESCAPED="${ADMIN_PW_ESCAPED//\"/\\\"}"
printf '[client]\npassword="%s"\n' "$ADMIN_PW_ESCAPED" > "$TMP_DIR/admin.cnf"
unset DB_ADMIN_PASSWORD ADMIN_PW_ESCAPED

render() {
  sed -e "s|<API_DB_PASSWORD>|${API_DB_PASSWORD}|g" \
      -e "s|<CATALOG_DB_PASSWORD>|${CATALOG_DB_PASSWORD}|g" "$1"
}

echo "▶ 적용: ${FILES[*]}"
for f in "${FILES[@]}"; do render "$f"; echo; done | docker run --rm -i \
  ${DOCKER_NET_ARGS[@]+"${DOCKER_NET_ARGS[@]}"} \
  -v "$TMP_DIR/admin.cnf:/run/admin.cnf:ro" \
  "$MYSQL_IMAGE" \
  mysql --defaults-extra-file=/run/admin.cnf \
        -h "$DB_HOST" -P "$DB_PORT" -u "$DB_ADMIN_USER" --ssl-mode=DISABLED --get-server-public-key \
        --default-character-set=utf8mb4

echo "✔ 완료"
