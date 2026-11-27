#!/usr/bin/env bash
# 호스트(내 PC)에서 RDS로 가는 SSH 터널을 연다. MySQL Workbench 같은 GUI 도구로 붙을 때 쓴다.
#   접속: 127.0.0.1:<TUNNEL_LOCAL_PORT>, TLS CA 검증만(호스트명 검증 불가)
# 컨테이너(api, catalog)는 이 터널이 아니라 compose 의 db-tunnel 서비스를 쓴다.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

SSH_TUNNEL_HOST="$(env_require SSH_TUNNEL_HOST)"
SSH_TUNNEL_PORT="$(env_get SSH_TUNNEL_PORT 22)"
SSH_TUNNEL_USER="$(env_require SSH_TUNNEL_USER)"
SSH_TUNNEL_KEY_PATH="$(env_require SSH_TUNNEL_KEY_PATH)"
RDS_HOST="$(env_require RDS_HOST)"
RDS_PORT="$(env_get RDS_PORT 3306)"
TUNNEL_LOCAL_PORT="$(env_get TUNNEL_LOCAL_PORT 3307)"

echo "터널 열림: 127.0.0.1:${TUNNEL_LOCAL_PORT} → RDS:${RDS_PORT} (Ctrl+C 로 종료)"
exec ssh -N \
  -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o IdentitiesOnly=yes \
  -i "$SSH_TUNNEL_KEY_PATH" -p "$SSH_TUNNEL_PORT" \
  -L "127.0.0.1:${TUNNEL_LOCAL_PORT}:${RDS_HOST}:${RDS_PORT}" \
  "${SSH_TUNNEL_USER}@${SSH_TUNNEL_HOST}"
