#!/usr/bin/env bash
# 추적 아티스트 초기 적재 또는 즉시 갱신. catalog 내부 API 를 컨테이너 안에서 호출하고 진행률을 보여 준다.
# MusicBrainz 1 req/s 때문에 초기 적재는 한 시간 안팎이다. 같은 곡을 다시 돌려도 mbid 기준으로 갱신만 된다.
# 사용: scripts/sync-catalog.sh import|refresh   (catalog 컨테이너가 떠 있어야 한다)
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

MODE="${1:-}"
case "$MODE" in
  import) API_PATH=/internal/catalog/import ;;
  refresh) API_PATH=/internal/catalog/refresh ;;
  *) die "사용법: scripts/sync-catalog.sh import|refresh" ;;
esac

catalog_call() {
  dc exec -T catalog node -e "
    fetch('http://127.0.0.1:4001' + process.argv[1], {
      method: process.argv[2],
      headers: { 'X-Internal-Token': process.env.INTERNAL_API_TOKEN },
    }).then(async (r) => { const t = await r.text(); if (!r.ok) { console.error(r.status, t); process.exit(1); } console.log(t); })
      .catch((e) => { console.error(e.message); process.exit(1); });" "$1" "$2"
}

JOB_JSON="$(catalog_call "$API_PATH" POST)" || die "catalog 호출 실패(컨테이너가 떠 있는지 확인: docker compose ps)"
JOB_ID="$(printf '%s' "$JOB_JSON" | sed -E 's/.*"jobId":([0-9]+).*/\1/')"
echo "▶ 카탈로그 $MODE 작업 #$JOB_ID 시작"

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
[ "$STATUS" = "succeeded" ] || die "카탈로그 $MODE 실패"
echo "✔ 완료(아티스트별 로그: docker compose logs catalog)"
