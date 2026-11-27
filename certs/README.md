# certs/

이 폴더는 api·catalog 컨테이너에 `/certs`로 **읽기 전용** 마운트된다. 이 README를 뺀 모든 파일은 `.gitignore` 대상이라 커밋되지 않는다.

넣어 둘 파일:

| 파일 | 용도 | 받는 곳 |
|---|---|---|
| `global-bundle.pem` | RDS TLS 검증용 CA 번들(`DB_SSL_CA_PATH=/certs/global-bundle.pem`) | https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem |

```bash
curl -fsSo certs/global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
```

SSH 개인키와 known_hosts는 여기로 복사하지 않아도 된다. `.env`의 `SSH_TUNNEL_KEY_PATH`, `SSH_KNOWN_HOSTS_PATH`에 원래 위치(예: `~/.ssh/...`)의 절대경로를 적으면 db-tunnel 컨테이너에만 마운트된다.
