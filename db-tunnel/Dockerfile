# RDS(프라이빗)로 가는 SSH 로컬 포워딩을 유지하는 사이드카.
# api/catalog 는 DB_HOST=db-tunnel:3306 으로 접속하고, TLS는 그대로 RDS까지 종단 간 유지된다.
FROM alpine:3.22

RUN apk add --no-cache openssh-client autossh \
 && adduser -D -u 10001 tunnel

COPY --chmod=0755 entrypoint.sh /entrypoint.sh

USER tunnel
EXPOSE 3306
ENTRYPOINT ["/entrypoint.sh"]
