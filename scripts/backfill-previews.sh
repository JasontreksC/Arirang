#!/usr/bin/env bash
# iTunes 30초 미리듣기 백필. catalog 컨테이너 안에서 내부 API 를 호출하고 진행률을 보여 준다.
# 곡마다 preview_checked_at 을 남기므로 같은 모드를 다시 돌려도 이미 본 곡은 건너뛴다.
# 사용: scripts/backfill-previews.sh [unchecked|missing|all] [limit]
#   기본은 unchecked. limit 를 생략하면 그 모드의 곡을 모두 본다.
#   예: scripts/backfill-previews.sh unchecked 30
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

MODE="${1:-unchecked}"
LIMIT="${2:-}"
case "$MODE" in
  unchecked|missing|all) ;;
  *) die "사용법: scripts/backfill-previews.sh [unchecked|missing|all] [limit]" ;;
esac
if [ -n "$LIMIT" ]; then
  [[ "$LIMIT" =~ ^[0-9]+$ ]] && [ "$LIMIT" -ge 1 ] || die "limit 는 1 이상의 정수여야 합니다"
  BODY="{\"mode\":\"$MODE\",\"limit\":$LIMIT}"
else
  BODY="{\"mode\":\"$MODE\"}"
fi

catalog_call() {
  dc exec -T catalog node -e "
    const path = process.argv[1];
    const method = process.argv[2];
    const body = process.argv[3] || '';
    const headers = { 'X-Internal-Token': process.env.INTERNAL_API_TOKEN };
    if (body) headers['Content-Type'] = 'application/json';
    fetch('http://127.0.0.1:4001' + path, { method, headers, body: body || undefined })
      .then(async (r) => {
        const t = await r.text();
        if (!r.ok) { console.error(r.status, t); process.exit(1); }
        console.log(t);
      })
      .catch((e) => { console.error(e.message); process.exit(1); });" "$1" "$2" "${3:-}"
}

JOB_JSON="$(catalog_call /internal/catalog/backfill-previews POST "$BODY")" || die "catalog 호출 실패(컨테이너가 떠 있는지 확인: docker compose ps)"
JOB_ID="$(printf '%s' "$JOB_JSON" | sed -E 's/.*"jobId":([0-9]+).*/\1/')"
echo "▶ 미리듣기 백필($MODE${LIMIT:+ limit $LIMIT}) 작업 #$JOB_ID 시작"

while true; do
  J=""
  for attempt in 1 2 3 4 5; do
    if J="$(catalog_call "/internal/jobs/$JOB_ID" GET)"; then
      break
    fi
    echo
    echo "  진행 조회 실패(${attempt}/5). 터널이 잠깐 끊겼을 수 있어 다시 봅니다."
    sleep $((attempt * 3))
    J=""
  done
  [ -n "$J" ] || die "진행 조회가 계속 실패합니다. catalog 로그를 확인하세요."
  STATUS="$(printf '%s' "$J" | sed -E 's/.*"status":"([a-z]+)".*/\1/')"
  DONE="$(printf '%s' "$J" | sed -E 's/.*"itemsDone":([0-9]+).*/\1/')"
  TOTAL="$(printf '%s' "$J" | sed -E 's/.*"itemsTotal":([0-9]+).*/\1/')"
  printf '\r  %s %s/%s   ' "$STATUS" "$DONE" "$TOTAL"
  case "$STATUS" in
    succeeded|failed) echo; break ;;
  esac
  sleep 10
done
printf '%s\n' "$J"
echo "▶ 변경 내역"
catalog_call "/internal/jobs/$JOB_ID/changes" GET || true
[ "$STATUS" = "succeeded" ] || die "미리듣기 백필 실패"
echo "✔ 완료(곡별 로그: docker compose logs catalog)"
