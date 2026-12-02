#!/usr/bin/env bash
# 가입한 회원을 관리자로 지정한다(차트 수동 재집계 등). api 계정은 role 을 바꿀 수 없어 관리자 DB 계정으로 실행한다.
# 사용: scripts/make-admin.sh you@example.com
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

EMAIL="${1:-}"
# SQL 문자열에 넣기 전에 형식을 엄격히 검사한다(따옴표 등 특수문자 차단)
[[ "$EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "사용법: scripts/make-admin.sh <가입한 이메일>"

admin_mysql_init
admin_mysql -t arirang <<SQL
UPDATE users SET role = 'admin' WHERE email = '${EMAIL}';
SELECT user_id, email, nickname, role FROM users WHERE email = '${EMAIL}';
SQL
