#!/usr/bin/env bash
# RDS에 db/schema(01~05)와 기본 시드를 순서대로 적용한다.
# 왜: 팀원 PC에 mysql 클라이언트가 없어도 되도록 mysql 컨테이너를 쓰고,
#     DB_HOST=db-tunnel 이면 compose 의 SSH 터널 컨테이너를 거쳐 접속한다.
# 관리자 계정은 .env 의 DB_ADMIN_USER / DB_ADMIN_PASSWORD 를 쓴다(컨테이너에는 넘기지 않는다).
#
# 사용: scripts/apply-schema.sh            # 전체 적용(최초 1회)
#       scripts/apply-schema.sh 02 03 04   # 트리거/프로시저/권한만 다시 적용(03 을 주면 04 는 자동 포함)
# 이미 배포된 RDS의 테이블 변경은 이 스크립트가 아니라 db/migrations/NNN_*.sql 로 한다(AGENTS 5-6).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

API_DB_PASSWORD="$(env_require API_DB_PASSWORD)"
CATALOG_DB_PASSWORD="$(env_require CATALOG_DB_PASSWORD)"
check_password_chars API_DB_PASSWORD "$API_DB_PASSWORD"
check_password_chars CATALOG_DB_PASSWORD "$CATALOG_DB_PASSWORD"
[ "$(env_require DB_HOST)" != "db-local" ] || die "db-local 은 컨테이너 최초 기동 때 자동으로 스키마가 적용됩니다(db/local/init.sh)."

# 적용할 파일 목록
if [ "$#" -gt 0 ]; then
  FILES=()
  for n in "$@"; do
    f="$(ls db/schema/"$n"_*.sql 2>/dev/null | head -n 1 || true)"
    [ -n "$f" ] || die "db/schema/${n}_*.sql 이 없습니다"
    FILES+=("$f")
  done
  # 03 은 프로시저를 DROP 후 다시 만들어 EXECUTE 권한이 함께 사라지므로, 04(권한)를 반드시 이어서 적용한다
  if printf '%s\n' "${FILES[@]}" | grep -q '/03_' && ! printf '%s\n' "${FILES[@]}" | grep -q '/04_'; then
    echo "ℹ 03 재적용으로 프로시저 권한이 사라지므로 04_grants.sql 도 함께 적용합니다" >&2
    FILES+=(db/schema/04_grants.sql)
  fi
else
  FILES=(db/schema/01_schema.sql db/schema/02_triggers.sql db/schema/03_chart.sql db/schema/04_grants.sql db/schema/05_auth.sql db/seed/genres.sql)
fi

admin_mysql_init

render() {
  sed -e "s|<API_DB_PASSWORD>|${API_DB_PASSWORD}|g" \
      -e "s|<CATALOG_DB_PASSWORD>|${CATALOG_DB_PASSWORD}|g" "$1"
}

echo "▶ 적용: ${FILES[*]}"
for f in "${FILES[@]}"; do render "$f"; echo; done | admin_mysql
echo "✔ 완료"
