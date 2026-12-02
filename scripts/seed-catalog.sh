#!/usr/bin/env bash
# db/seed/seed_tracks.csv 의 곡을 catalog 가 MusicBrainz 에서 찾아 적재하게 하고, 끝날 때까지 진행률을 보여 준다.
# MusicBrainz 1 req/s 제한 때문에 100곡에 수 분 걸린다. 같은 곡을 다시 돌려도 mbid 기준으로 갱신만 된다.
# 사용: scripts/seed-catalog.sh   (catalog 컨테이너가 떠 있어야 한다: docker compose up -d)
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT_DIR"

# catalog 내부 API 는 gateway 로 노출되지 않으므로 catalog 컨테이너 안에서 호출한다
catalog_call() {
  dc exec -T catalog node -e "
    fetch('http://127.0.0.1:4001' + process.argv[1], {
      method: process.argv[2],
      headers: { 'X-Internal-Token': process.env.INTERNAL_API_TOKEN },
    }).then(async (r) => { const t = await r.text(); if (!r.ok) { console.error(r.status, t); process.exit(1); } console.log(t); })
      .catch((e) => { console.error(e.message); process.exit(1); });" "$1" "$2"
}

JOB_JSON="$(catalog_call /internal/import/seed POST)" || die "catalog 호출 실패(컨테이너가 떠 있는지 확인: docker compose ps)"
JOB_ID="$(printf '%s' "$JOB_JSON" | sed -E 's/.*"jobId":([0-9]+).*/\1/')"
echo "▶ 시드 작업 #$JOB_ID 시작"

while true; do
  sleep 5
  J="$(catalog_call "/internal/jobs/$JOB_ID" GET)"
  STATUS="$(printf '%s' "$J" | sed -E 's/.*"status":"([a-z]+)".*/\1/')"
  DONE="$(printf '%s' "$J" | sed -E 's/.*"itemsDone":([0-9]+).*/\1/')"
  TOTAL="$(printf '%s' "$J" | sed -E 's/.*"itemsTotal":([0-9]+).*/\1/')"
  printf '\r  %s %s/%s   ' "$STATUS" "$DONE" "$TOTAL"
  case "$STATUS" in
    succeeded|failed) echo; break;;
  esac
done
printf '%s\n' "$J" | sed -E 's/.*"errorMessage":(null|"(.*)")\}$/결과 메모: \2/'
[ "$STATUS" = "succeeded" ] || die "시드 작업 실패"
echo "✔ 완료(실패한 곡 전체 목록: docker compose logs catalog)"
