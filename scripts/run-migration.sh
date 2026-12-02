#!/usr/bin/env bash
# 배포된 DB에 db/migrations/NNN_*.sql 을 관리자 계정으로 적용한다(AGENTS 5-6).
# 적용한 마이그레이션은 보고서에 기록한다. 각 파일은 여러 번 적용해도 안전하게 작성한다.
# 사용: scripts/run-migration.sh db/migrations/001_fulltext_no_stopwords.sql
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

FILE="${1:-}"
[[ "$FILE" =~ ^db/migrations/[0-9]{3}_[A-Za-z0-9_]+\.sql$ ]] && [ -f "$FILE" ] || die "사용법: scripts/run-migration.sh db/migrations/NNN_설명.sql"

admin_mysql_init
echo "▶ 마이그레이션 적용: $FILE"
admin_mysql < "$FILE"
echo "✔ 완료"
