# scripts/*.sh 공용 함수. source 해서 쓴다.
# .env 를 통째로 source 하지 않는 이유: 값에 공백·괄호가 있어도 셸이 해석하지 않게 하려는 것.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"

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
