# RDS(프라이빗)로 가는 SSH 로컬 포워딩을 유지하는 사이드카.
# api/catalog 는 DB_HOST=db-tunnel:3306 으로 접속한다(SSH가 PC→배스천 구간을 암호화).
FROM alpine:3.22

# ~/.ssh 는 compose 의 named volume 으로 유지된다(배스천 호스트키를 첫 연결 때 저장해 재사용)
RUN apk add --no-cache openssh-client autossh \
 && adduser -D -u 10001 tunnel \
 && install -d -m 700 -o tunnel -g tunnel /home/tunnel/.ssh

COPY --chmod=0755 entrypoint.sh /entrypoint.sh

USER tunnel
EXPOSE 3306
ENTRYPOINT ["/entrypoint.sh"]
