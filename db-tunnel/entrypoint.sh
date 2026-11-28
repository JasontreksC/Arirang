#!/bin/sh
# 배스천을 거쳐 0.0.0.0:3306 → RDS_HOST:RDS_PORT 로 포워딩한다. 연결이 끊기면 autossh 가 다시 붙는다.
set -eu

: "${SSH_TUNNEL_HOST:?SSH_TUNNEL_HOST 가 비어 있습니다}"
: "${SSH_TUNNEL_USER:?SSH_TUNNEL_USER 가 비어 있습니다}"
: "${RDS_HOST:?RDS_HOST 가 비어 있습니다}"
SSH_TUNNEL_PORT="${SSH_TUNNEL_PORT:-22}"
RDS_PORT="${RDS_PORT:-3306}"

KEY_SRC=/run/secrets/ssh_tunnel_key
# 배스천 호스트키 저장소(named volume). 첫 연결 때 등록하고, 이후 키가 바뀌면 연결을 거부한다(DBeaver와 같은 방식).
# 배스천을 새로 만들어 키가 바뀌었다면: docker volume rm arirang_db-tunnel-ssh
KNOWN_HOSTS=/home/tunnel/.ssh/known_hosts
[ -r "$KEY_SRC" ] || { echo "[db-tunnel] 개인키를 읽을 수 없습니다(SSH_TUNNEL_KEY_PATH 확인)" >&2; exit 1; }

# 바인드 마운트 파일은 권한이 느슨하게 보여 ssh 가 키를 거부할 수 있으므로 0600 사본을 쓴다
umask 077
cp "$KEY_SRC" /tmp/id_tunnel

# 로그에 엔드포인트·주소를 남기지 않는다(AGENTS 7장)
echo "[db-tunnel] 터널 시작: 0.0.0.0:3306 → RDS:${RDS_PORT}"

export AUTOSSH_GATETIME=0
exec autossh -M 0 -N -T \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -o StrictHostKeyChecking=accept-new -o UpdateHostKeys=no \
  -o UserKnownHostsFile="$KNOWN_HOSTS" -o GlobalKnownHostsFile=/dev/null \
  -o IdentitiesOnly=yes -o BatchMode=yes -o GatewayPorts=yes \
  -i /tmp/id_tunnel -p "$SSH_TUNNEL_PORT" \
  -L "0.0.0.0:3306:${RDS_HOST}:${RDS_PORT}" \
  "${SSH_TUNNEL_USER}@${SSH_TUNNEL_HOST}"
