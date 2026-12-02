#!/usr/bin/env bash
# 커버 URL 이 비어 있는 앨범을 iTunes 에서 보충한다. 이미 있는 커버는 바꾸지 않는다.
# 사용: scripts/backfill-covers.sh
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

if [ "$#" -ne 0 ]; then
  die "사용법: scripts/backfill-covers.sh"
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

JOB_JSON="$(catalog_call /internal/catalog/backfill-covers POST '{}')" || die "catalog 호출 실패(컨테이너가 떠 있는지 확인: docker compose ps)"
JOB_ID="$(printf '%s' "$JOB_JSON" | sed -E 's/.*"jobId":([0-9]+).*/\1/')"
echo "▶ 앨범 커버 보충 작업 #$JOB_ID 시작"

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
[ "$STATUS" = "succeeded" ] || die "앨범 커버 보충 실패"
echo "✔ 완료(앨범별 로그: docker compose logs catalog)"
