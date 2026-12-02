# scripts/*.sh 공용 함수. source 해서 쓴다.
# .env 를 통째로 source 하지 않는 이유: 값에 공백·괄호가 있어도 셸이 해석하지 않게 하려는 것.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# 테스트 등에서 다른 설정 파일·compose 프로젝트를 쓰려면 ARIRANG_ENV_FILE, COMPOSE_PROJECT_NAME 으로 바꾼다
ENV_FILE="${ARIRANG_ENV_FILE:-$ROOT_DIR/.env}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-arirang}"

die() { echo "오류: $*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die ".env 가 없습니다. 프로젝트 루트에 .env 를 만들고 값을 채우세요(변수 목록: RFP.md 4장)."

# env_get KEY [기본값] — .env 에서 마지막 KEY= 줄의 값을 읽는다(양끝 따옴표 제거)
env_get() {
  local line
  line="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"; line="${line#\"}"
  line="${line%\'}"; line="${line#\'}"
  printf '%s' "${line:-${2:-}}"
}

# env_require KEY — 값이 비어 있으면 중단
env_require() {
  local v
  v="$(env_get "$1")"
  [ -n "$v" ] || die ".env 의 $1 이 비어 있습니다"
  printf '%s' "$v"
}

# 비밀번호가 sed 치환과 SQL 문자열을 깨지 않는지 확인
check_password_chars() {
  [[ "$2" =~ ^[A-Za-z0-9_.@#%+=:,-]+$ ]] || die "$1 에 허용되지 않는 문자가 있습니다(영숫자 권장: openssl rand -hex 24)"
}

# 이 프로젝트의 compose 를 같은 설정 파일로 부른다
dc() { docker compose --project-directory "$ROOT_DIR" -p "$PROJECT_NAME" --env-file "$ENV_FILE" "$@"; }

MYSQL_IMAGE="mysql:8.4"

# 관리자 계정 접속 준비. DB_HOST 에 따라 터널(db-tunnel)·로컬(db-local)·직접 접속을 고른다.
# 비밀번호는 프로세스 인자에 보이지 않게 0600 임시 옵션 파일로만 mysql 컨테이너에 전달하고, 스크립트가 끝나면 지운다.
admin_mysql_init() {
  ADMIN_DB_HOST="$(env_require DB_HOST)"
  ADMIN_DB_PORT="$(env_get DB_PORT 3306)"
  local user pw
  ADMIN_NET_ARGS=()
  case "$ADMIN_DB_HOST" in
    db-tunnel)
      echo "▶ SSH 터널 컨테이너 기동(db-tunnel)" >&2
      dc --profile tunnel up -d --wait db-tunnel >&2
      ADMIN_NET_ARGS=(--network "${PROJECT_NAME}_backend")
      user="$(env_require DB_ADMIN_USER)"; pw="$(env_require DB_ADMIN_PASSWORD)";;
    db-local)
      dc --profile local-db up -d --wait db-local >&2
      ADMIN_NET_ARGS=(--network "${PROJECT_NAME}_backend")
      user=root; pw="$(env_require LOCAL_DB_ROOT_PASSWORD)";;
    *)
      user="$(env_require DB_ADMIN_USER)"; pw="$(env_require DB_ADMIN_PASSWORD)";;
  esac
  ADMIN_TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$ADMIN_TMP_DIR"' EXIT
  ( umask 077
    # 옵션 파일의 큰따옴표 값 안에서는 \ 와 " 를 이스케이프해야 특수문자 비밀번호도 그대로 전달된다
    pw="${pw//\\/\\\\}"; pw="${pw//\"/\\\"}"
    printf '[client]\nuser="%s"\npassword="%s"\n' "$user" "$pw" > "$ADMIN_TMP_DIR/admin.cnf" )
}

# 관리자 계정으로 mysql 실행(SQL 은 stdin). 추가 인자는 mysql 옵션으로 넘긴다
admin_mysql() {
  docker run --rm -i \
    ${ADMIN_NET_ARGS[@]+"${ADMIN_NET_ARGS[@]}"} \
    -v "$ADMIN_TMP_DIR/admin.cnf:/run/admin.cnf:ro" \
    "$MYSQL_IMAGE" \
    mysql --defaults-extra-file=/run/admin.cnf -h "$ADMIN_DB_HOST" -P "$ADMIN_DB_PORT" \
          --ssl-mode=DISABLED --get-server-public-key --default-character-set=utf8mb4 "$@"
}
