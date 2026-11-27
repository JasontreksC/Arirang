#!/usr/bin/env bash
# RDS에 db/schema(01~04)와 기본 시드를 순서대로 적용한다.
# 왜: 팀원 PC에 mysql 클라이언트가 없어도 되도록 mysql 컨테이너를 쓰고,
#     DB_HOST=db-tunnel 이면 compose 의 SSH 터널 컨테이너를 거쳐 접속한다.
# 관리자 비밀번호는 실행할 때 입력받고 디스크에는 임시 옵션 파일(0600)로만 잠깐 둔다.
#
# 사용: scripts/apply-schema.sh            # 전체 적용(최초 1회)
#       scripts/apply-schema.sh 02 03 04   # 트리거/프로시저/권한만 다시 적용
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

MYSQL_IMAGE="mysql:8.4"

DB_HOST="$(env_require DB_HOST)"
DB_PORT="$(env_get DB_PORT 3306)"
DB_SSL="$(env_get DB_SSL true)"
DB_SSL_CA_PATH="$(env_get DB_SSL_CA_PATH /certs/global-bundle.pem)"
DB_ADMIN_USER="$(env_require DB_ADMIN_USER)"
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
  FILES=(db/schema/01_schema.sql db/schema/02_triggers.sql db/schema/03_chart.sql db/schema/04_grants.sql db/seed/genres.sql)
fi

# 접속 경로: compose 서비스(db-tunnel)면 backend 네트워크에 붙는다
DOCKER_NET_ARGS=()
if [ "$DB_HOST" = "db-tunnel" ]; then
  echo "▶ SSH 터널 컨테이너 기동(db-tunnel)"
  docker compose --profile tunnel up -d --wait db-tunnel
  DOCKER_NET_ARGS=(--network arirang_backend)
fi

SSL_ARGS=(--ssl-mode=DISABLED)
if [ "$DB_SSL" = "true" ]; then
  [ -f "certs/$(basename "$DB_SSL_CA_PATH")" ] || die "certs/$(basename "$DB_SSL_CA_PATH") 가 없습니다(certs/README.md 참고)"
  # 터널을 거치면 접속 호스트명이 RDS 엔드포인트와 달라 VERIFY_IDENTITY 는 쓸 수 없다. CA 체인은 검증한다.
  SSL_ARGS=(--ssl-mode=VERIFY_CA "--ssl-ca=$DB_SSL_CA_PATH")
fi

read -rs -p "RDS 관리자($DB_ADMIN_USER) 비밀번호: " ADMIN_PW; echo
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
umask 077
printf '[client]\npassword="%s"\n' "$ADMIN_PW" > "$TMP_DIR/admin.cnf"
unset ADMIN_PW

render() {
  sed -e "s|<API_DB_PASSWORD>|${API_DB_PASSWORD}|g" \
      -e "s|<CATALOG_DB_PASSWORD>|${CATALOG_DB_PASSWORD}|g" "$1"
}

echo "▶ 적용: ${FILES[*]}"
for f in "${FILES[@]}"; do render "$f"; echo; done | docker run --rm -i \
  ${DOCKER_NET_ARGS[@]+"${DOCKER_NET_ARGS[@]}"} \
  -v "$ROOT_DIR/certs:/certs:ro" \
  -v "$TMP_DIR/admin.cnf:/run/admin.cnf:ro" \
  "$MYSQL_IMAGE" \
  mysql --defaults-extra-file=/run/admin.cnf \
        -h "$DB_HOST" -P "$DB_PORT" -u "$DB_ADMIN_USER" "${SSL_ARGS[@]}" \
        --default-character-set=utf8mb4

echo "✔ 완료"
