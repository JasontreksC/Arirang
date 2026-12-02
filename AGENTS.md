# AGENTS.md — Arirang 코딩 에이전트 가이드

이 문서는 이 레포에서 작업하는 코딩 에이전트와 기여자가 따를 규칙이다. 요구사항은 `RFP.md`, 프로젝트 소개는 `README.md`를 먼저 읽는다. 문서·주석·커밋 설명은 **한국어**, 코드 식별자는 영어로 쓴다.

## 1. 프로젝트 요약
한국 음악 리뷰·차트 사이트. 사용자 리뷰/평점을 **MySQL(AWS RDS)** 에서 집계해 일/주/월 차트를 만든다. DB 기능(트리거, 뷰, 저장 프로시저, 제약조건, 인덱스)이 평가 핵심이므로 **로직을 앱 코드로 옮기지 말고 DB에 두는 쪽**을 우선한다.

## 2. 스택
- Backend: Node.js(최신 LTS) + Express + **mysql2/promise (raw SQL, ORM 금지)**
- Frontend: React + Vite + TypeScript
- Gateway: Nginx
- 컨테이너: Docker Compose (서비스별 이미지)
- DB: **AWS RDS MySQL**(utf8mb4). 로컬 개발용 `db-local` 컨테이너는 선택
- 외부 API: MusicBrainz, Cover Art Archive(주), iTunes Search API(보조)

## 3. 아키텍처 규칙 (Docker Compose 마이크로서비스)
- 서비스: `gateway`, `frontend`, `api`, `catalog`, `mailer` (+ 선택 `db-local`). **서비스마다 독립 Dockerfile과 의존성**을 가진다. 서비스 간 코드 import 금지(공유가 필요하면 HTTP 계약으로).
- 네트워크: `edge`(gateway, frontend), `backend`(gateway, api, catalog, mailer, db-local). **호스트에 publish하는 포트는 gateway만**. 새 서비스를 추가할 때 `ports:` 대신 `expose:`를 쓴다.
- 서비스 간 호출은 compose 서비스명(`http://api:4000`, `http://catalog:4001`, `http://mailer:4002`). api→catalog 와 api→mailer 는 `X-Internal-Token` 헤더 검증 필수. `/internal/*` 경로는 gateway로 라우팅하지 않는다.
- 모든 서비스는 `/healthz`와 compose `healthcheck`를 제공한다. 로그는 stdout.
- 책임 경계: 음악 메타데이터 외부 API 는 **catalog만**, 트랜잭션 메일(Resend)은 **mailer만** 호출한다. api 는 둘 다 직접 호출하지 않는다. 회원/리뷰 쓰기는 api, 카탈로그 쓰기는 catalog. `RESEND_API_KEY` 와 `RESEND_FROM` 은 mailer 에만 전달한다.
- 설정은 환경변수로만 받는다(하드코딩 금지). 로컬/EC2 차이는 `.env` 값만으로 해결한다.

## 4. 폴더 구조 규칙
```
compose.yaml / .env(Git 제외, 직접 작성)
gateway/    nginx.conf, Dockerfile
frontend/   src/, Dockerfile
services/api/      src/{routes,services,db,middleware}, Dockerfile
services/catalog/  src/{clients,jobs,routes,db,middleware}, Dockerfile
services/mailer/   src/{routes,middleware}, Dockerfile   # Resend. gateway 로 라우팅하지 않음
db-tunnel/  SSH 터널 사이드카(프로필 tunnel)
db/schema/  01_schema.sql 02_triggers.sql 03_chart.sql 04_grants.sql 05_auth.sql  # 번호 순서로 적용
db/seed/    genres.sql, seed_tracks.csv, demo_reviews.*
db/local/   db-local 최초 기동 스크립트(init.sh)
scripts/    apply-schema.sh, seed-catalog.sh, seed-demo.sh, make-admin.sh, db-tunnel.sh, lib.sh
docs/       ERD, 보고서 자료
```
- api/catalog의 `config.js`, `db/pool.js`는 서비스 간 import 금지 규칙 때문에 각자 복사본을 둔다. 한쪽을 고치면 다른 쪽도 맞춘다.
- SQL은 **`db/schema`가 단일 진실 공급원**이다. 스키마를 바꾸면 SQL 파일과 `docs/`의 ERD, `RFP.md`의 DB 요구사항을 함께 갱신한다.
- 라우트 핸들러에 SQL을 직접 섞지 말고 `db/` 또는 `services/` 계층의 함수로 분리한다.

## 5. DB / SQL 규칙
1. 모든 쿼리는 **파라미터 바인딩(`?`)**. 문자열 이어붙이기로 값을 넣지 않는다. 동적 `ORDER BY`/컬럼은 화이트리스트로만.
2. 테이블/컬럼은 snake_case, 테이블은 복수형, PK는 `<단수>_id`. 문자셋 utf8mb4.
3. 무결성은 DB에 둔다: PK/FK/UNIQUE/CHECK를 앱 검증과 **중복으로** 건다(리뷰 1인 1곡 1건, 평점 1~10).
4. 곡별 평균/건수(`track_stats`)는 **트리거가 유지**한다. 앱 코드에서 직접 갱신하지 않는다. 트리거 UPDATE문은 같은 SET 안에서 갱신된 컬럼을 참조하지 말고 평균 계산을 별도 UPDATE로 분리한다(평가 순서 의존 금지).
5. 차트 집계는 `sp_build_chart` 프로시저로만 수행한다(멱등: 같은 기간은 교체). 앱은 `CALL`만 한다.
6. 스키마 변경 시 새 `ALTER`를 파일에 누적하지 말고 `db/schema/`의 해당 파일을 수정하되, 이미 배포된 RDS에는 별도 마이그레이션 SQL을 `db/migrations/NNN_설명.sql`로 추가하고 보고서에 기록한다.
7. 새 쿼리에는 필요한 인덱스를 함께 검토하고 `EXPLAIN` 결과를 PR/커밋 설명에 적는다(보고서 자료).
8. 서비스별 DB 계정을 사용한다: api=`arirang_api`(회원/리뷰 쓰기, 나머지 읽기), catalog=`arirang_catalog`(카탈로그 쓰기). 권한이 더 필요하면 `04_grants.sql`을 수정하고 이유를 남긴다. **root/admin 계정으로 앱을 실행하지 않는다.**
9. DDL/트리거/프로시저는 MySQL(RDS)에서 검증한다. MySQL 전용 요소(ngram FULLTEXT, `utf8mb4_0900_ai_ci`)는 MariaDB로 검증되지 않는다.

## 6. 외부 API 규칙
- MusicBrainz: 모든 요청에 `User-Agent: Arirang/<버전> ( <연락처> )`(env `MB_USER_AGENT`). 평균 **1 req/s 이하**(env `MB_MIN_INTERVAL_MS`≥1100), 503·네트워크 오류는 지수 백오프 재시도. 요청은 catalog 내부 큐로 직렬화.
- 커버 이미지는 Cover Art Archive/iTunes **URL만 저장**(파일 복사 저장 지양). 출처를 구분해 기록.
- iTunes 이미지·미리듣기는 앨범 홍보 목적 범위에서만. 미리듣기 오디오 파일 자체는 저장 금지(iTunes 30초 미리듣기 URL만 저장, 앨범 홍보 목적 범위).
- Deezer 등 약관상 DB 적재가 금지된 API를 쓰지 않는다. 새 API 도입 전 약관(무료 여부, 저장 허용, 레이트리밋)을 확인해 문서에 출처 URL과 함께 기록한다.
- 사용자 요청 경로에서 음악 외부 API를 동기 호출하지 않는다(DB 우선, 없을 때 catalog에 가져오기 요청). 인증 메일은 api 가 DB에 코드를 남긴 뒤 mailer 에 템플릿 id 만 보낸다.
- Resend: 무료 한도·레이트리밋·발신 도메인 요건은 RFP 7장. 테스트 발송은 `*@resend.dev` 만 쓴다.
- 화면 푸터에 데이터 출처를 표기한다.

## 7. 환경변수와 비밀 취급
- 비밀(`DB 비밀번호, JWT_SECRET, INTERNAL_API_TOKEN` 등)은 **`.env`에만** 둔다. `.env`는 `.gitignore`이며 템플릿 파일은 두지 않는다. 변수를 추가·삭제하면 `.env`를 직접 고치고 RFP 4장의 환경변수 목록을 함께 갱신한다. `DB_ADMIN_PASSWORD`는 `scripts/apply-schema.sh`만 쓰고 컨테이너에 넘기지 않는다.
- 코드, Dockerfile, compose, SQL, 로그, 문서, 커밋 메시지에 비밀·RDS 엔드포인트 전체 주소·IP 허용 목록을 쓰지 않는다. SQL의 계정 생성문은 `<API_DB_PASSWORD>` 같은 자리표시자만 쓴다.
- 커밋 전 `git status`/`git diff --staged`로 `.env`, `*.pem`, 키 파일이 포함되지 않았는지 확인한다.
- RDS 접속은 SSH 터널(배스천) 경유, 서비스별 계정·비밀번호 인증. MVP 단계에서는 DB 접속 TLS를 쓰지 않는다(RFP 0장). 보안그룹은 필요한 출처만 허용(0.0.0.0/0 금지).
- 비밀번호는 bcrypt 또는 argon2 해시, 쿠키는 `httpOnly`, `sameSite=lax`, HTTPS 환경에서 `secure`.
- 에이전트는 사용자 확인 없이 AWS 리소스(RDS/EC2)를 생성·삭제하거나 외부로 데이터를 전송하지 않는다.

## 8. 코드 스타일
- TypeScript/JS: ESLint + Prettier, `strict` 모드(프론트). 백엔드는 ES 모듈, async/await, 에러는 미들웨어에서 일괄 처리하고 클라이언트에는 상세 스택을 노출하지 않는다.
- 입력 검증은 서버에서 반드시 수행(예: zod). 프론트 검증은 UX용일 뿐이다.
- 주석은 "왜"를 한국어로 짧게. SQL에는 목적 주석을 단다(보고서 설명에 재사용).

## 9. 커밋 규칙
- 형식: `<type>(<scope>): <한국어 요약>` — type: `feat, fix, docs, refactor, test, chore, db`  
  scope 예: `api, catalog, frontend, gateway, db, compose`  
  예: `db(schema): 리뷰 삭제 트리거에 감사 이력 추가`
- 한 커밋은 한 목적. 스키마 변경은 `db` 타입으로 분리하고 관련 문서 변경을 같은 커밋에 포함.
- 브랜치: `main`(보호 대상, 동작하는 상태 유지), 작업은 `feat/<설명>` `fix/<설명>`에서 PR 후 병합.
- 강제 푸시(`--force`)와 이력 재작성 금지(main). `.env`/비밀 커밋 시 즉시 키를 폐기하고 팀에 알린다.
- 병합 전 최소 확인: `docker compose up --build`로 기동, `/healthz` 정상, 변경한 기능 수동 확인.

## 10. 실행·테스트 명령
```bash
# .env 는 프로젝트 루트에 직접 작성(변수 목록: RFP 4장)
scripts/apply-schema.sh                       # RDS에 스키마 적용(최초 1회, .env 의 DB_ADMIN_* 사용)
scripts/apply-schema.sh 02 03 04              # 트리거/프로시저/권한만 재적용
docker compose up --build                     # 전체 기동 (.env 의 COMPOSE_PROFILES: tunnel | local-db)
docker compose logs -f api catalog db-tunnel  # 로그
curl localhost/api/healthz                    # {"status":"ok","db":"ok"} 이어야 함
docker compose down                           # 종료 (local-db 데이터까지 지우려면 -v)
```
- DB 접속 경로는 `.env`만으로 바꾼다: 로컬 PC=`tunnel`(`DB_HOST=db-tunnel`), RDS 없이 개발=`local-db`(`DB_HOST=db-local`), EC2=프로필 비움(`DB_HOST=<RDS 엔드포인트>`).

## 11. 하지 말아야 할 것
- ORM 도입, 앱 코드에서 평균/집계 직접 갱신(트리거·프로시저 우회)
- api/catalog/frontend 포트를 호스트에 publish
- 외부 API 직접 호출을 프론트/api에 추가
- 비밀·키·`.env` 커밋, root DB 계정 사용
- 과제 범위 밖 기능(스트리밍, 결제 등) 추가 — 범위 변경은 `RFP.md` 합의 후
