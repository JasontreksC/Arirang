# RFP — Arirang (한국 음악 리뷰·차트 사이트)

문서 버전: v1.1 (2026-11-27) · 상태: **MVP 개발 단계**

## 0. 현재 단계: MVP
지금은 제출·발표에 필요한 핵심 흐름이 RDS 위에서 끝까지 동작하는 **MVP**를 만드는 단계다.
- **MVP 범위**: 5장의 우선순위 **M(필수)** 기능과 10장 인수 기준 ①~⑥. S(권장)·C(여유 시)는 MVP 이후에 한다.
- **완료 목표**: 12/04(금) 기능 동결 시점까지 M 기능 완성.
- **MVP에서 단순화한 것**
  - **DB 접속 TLS 미사용**: DB 인증은 계정·비밀번호로 한다. 로컬 PC→배스천 구간은 SSH 터널이 암호화하고, 배스천→RDS 구간은 VPC 내부 평문이다. 서비스 계정에 `REQUIRE SSL`을 걸지 않는다. 필요해지면 MVP 이후 다시 검토한다.
- 진행 상황: compose 골격·헬스체크, SSH 터널 접속, DB 스키마 초안(테이블·트리거·뷰·프로시저·권한) 작성 완료(2026-11-27). **RDS(MySQL 8.4.11)에 스키마 적용 완료(2026-11-28)** — 이후 스키마 변경은 `db/migrations/NNN_*.sql`로 한다(AGENTS 5-6).
- MVP 기능 구현(2026-11-28, `feat/mvp`): 회원가입·로그인(FR-01·02), 차트 조회(FR-03), 곡 상세(FR-04), 검색·외부 가져오기(FR-06), 리뷰 작성·수정·삭제(FR-07·08), 좋아요·도움순(FR-09), 내 리뷰(FR-10), MusicBrainz/CAA/iTunes 가져오기(FR-11), 시드(FR-12), 차트 배치·수동 재집계(FR-13). API 계약은 `docs/API.md`.
- 마이그레이션 기록: `001_fulltext_no_stopwords.sql` — InnoDB 기본 불용어가 ngram 토큰에 적용돼 'IU' 등이 검색되지 않던 문제 수정(FULLTEXT 색인 재생성). `002_catalog_sync.sql` — 추적 아티스트(`tracked_artists`)와 동기화 변경 내역(`sync_job_changes`), `sync_jobs.job_type` 에 `artist_import`. `005_track_preview.sql` — 곡별 iTunes 30초 미리듣기 URL(`tracks.preview_url` 등), `sync_jobs.job_type` 의 `preview_backfill`, `sync_job_changes.entity_type` 의 `preview`.
- 이메일 인증 마이그레이션: `004_email_auth.sql` — `users.email_verified_at`, `users.password_changed_at`, `email_codes`, `email_deliveries`, `sp_issue_email_code`, `sp_consume_email_code`. 적용 순간 기존 회원(데모 포함)만 인증 완료로 채운다.
- RDS 설정: 사용자 지정 파라미터 그룹 `rds-pmgr-arirang`에서 `log_bin_trust_function_creators=1`(바이너리 로그가 켜진 RDS에서 트리거 생성에 필요). `require_secure_transport=0`.
- 인증: 계정은 MySQL 8.4 기본 `caching_sha2_password`. TLS가 없으므로 클라이언트는 서버 RSA 공개키로 비밀번호를 암호화해 보낸다(mysql2는 자동, mysql CLI는 `--get-server-public-key`).

## 1. 배경과 목적
국내 음원 차트는 재생·다운로드 수 중심이다. Arirang은 사용자 **평점·리뷰 기반의 별도 차트**를 제공해 작품 단위 평가와 취향 기반 발견을 돕는다. 본 프로젝트는 데이터베이스 과목 팀 과제로, **DB 활용(AWS RDS MySQL)** 이 핵심 평가 요소다.

## 2. 과제 제약 (과목 개요)
- 팀 3~5인, 자유 주제
- **AWS RDS MySQL 필수**, 로컬 또는 EC2에서 실행, Node.js/JSP/Java/Python 등 사용 가능
- 제출: 2026-12-09(수) e-class(팀장만) — 프로젝트 개발 보고서(개요[목적·필요성, 주요개발내용, 기대효과], ERD, 개발 환경 및 주요 소스코드 설명, 주요 SQL 설명, 개발 후기) + 소스코드
- 발표: 2026-12-10(목) 수업시간

## 3. 범위
**포함**: 카탈로그(곡/앨범/아티스트/커버) 적재, 회원/인증, 리뷰·평점, 일/주/월 차트, 검색, 관리자(동기화·재집계), Docker Compose 컨테이너 배포, iTunes 30초 미리듣기 URL 제공·커스텀 플레이어 UI  
**제외**: 음원 풀 스트리밍, 결제, 소셜 로그인, 모바일 앱, 추천 알고리즘, 실서비스급 트래픽/고가용성

## 4. 시스템 요구사항 (아키텍처)
| ID | 요구사항 |
|---|---|
| SYS-01 | **Docker Compose 기반 서비스 분리**: gateway(Nginx), frontend, api, catalog, mailer 는 각각 별도 컨테이너 |
| SYS-02 | **DB는 AWS RDS MySQL**(utf8mb4). 로컬 개발용 MySQL 컨테이너(`db-local`)는 선택(profile)이며 제출·데모 기준 DB는 RDS |
| SYS-03 | 호스트에 공개하는 포트는 gateway뿐. 네트워크는 `edge`(gateway, frontend), `backend`(gateway, api, catalog, mailer, db-local) |
| SYS-04 | 서비스 간 호출은 compose 서비스명 DNS 사용. api→catalog 와 api→mailer 내부 호출은 `X-Internal-Token` 으로 보호. mailer 는 gateway 로 나가지 않는다 |
| SYS-05 | 모든 설정은 환경변수(`.env`)로 주입, 로컬/EC2는 동일 compose 파일 + `.env` 값만 차이 |
| SYS-06 | 서비스별 DB 계정(최소 권한). 하나의 RDS를 공유하되 테이블 소유권 분리(api: 회원/리뷰, catalog: 카탈로그) |
| SYS-07 | 각 서비스 `/healthz` 및 컨테이너 헬스체크, 로그는 stdout |
| SYS-08 | 배포: 로컬(`docker compose up --build`) 또는 AWS EC2(Docker + Compose, RDS 보안그룹에 EC2 허용) |
| SYS-09 | 로컬 PC → RDS 접속은 SSH 터널: `db-tunnel` 컨테이너(프로필 `tunnel`)가 배스천을 거쳐 포워딩. 배스천 호스트키는 첫 연결 때 등록하고 이후 바뀌면 거부(DBeaver와 같은 방식). DB 접속 자체는 TLS 없이 계정·비밀번호 인증(MVP) |

환경변수(키만, 값은 프로젝트 루트 `.env`에 직접 작성. `.env`는 Git 제외):
- 공통·DB: `NODE_ENV, COMPOSE_PROFILES, GATEWAY_HTTP_PORT, DB_HOST, DB_PORT, DB_NAME, DB_TIMEZONE, API_DB_USER, API_DB_PASSWORD, CATALOG_DB_USER, CATALOG_DB_PASSWORD, DB_ADMIN_USER, DB_ADMIN_PASSWORD`(스키마 적용 스크립트 전용, 컨테이너에 전달하지 않음)
- SSH 터널: `SSH_TUNNEL_HOST, SSH_TUNNEL_PORT, SSH_TUNNEL_USER, SSH_TUNNEL_KEY_PATH, RDS_HOST, RDS_PORT, TUNNEL_LOCAL_PORT`
- 앱: `JWT_SECRET, COOKIE_SECURE, INTERNAL_API_TOKEN, CATALOG_URL, MB_USER_AGENT, MB_MIN_INTERVAL_MS, ITUNES_ENABLED, ITUNES_MIN_INTERVAL_MS, MANIADB_ENABLED, CHART_CRON_DAILY, CHART_CRON_WEEKLY, CHART_CRON_MONTHLY, CHART_TIMEZONE, CHART_MIN_VOTES, CATALOG_REFRESH_CRON, LOCAL_DB_ROOT_PASSWORD, VITE_API_BASE`

`ITUNES_MIN_INTERVAL_MS` 기본값은 `3100`, 하한은 `2000` 이다. catalog 의 iTunes 커버 조회와 30초 미리듣기 조회가 한 큐를 쓴다. Apple 은 약 20 calls/분 을 넘기면 429 와 403 을 돌려준다.

`CATALOG_REFRESH_CRON` 기본값은 `0 1 * * *` 이다. 타임존은 따로 두지 않고 `CHART_TIMEZONE`(기본 `Asia/Seoul`)을 쓴다. 차트 배치(00:10·00:20·00:30)와 겹치지 않게 01:00 이다.

메일(mailer 컨테이너에만 전달): `RESEND_API_KEY`, `RESEND_FROM=<발신 주소>`, `MAILER_DRY_RUN`(기본 `false`. `true` 면 Resend 를 호출하지 않음). api 에는 `MAILER_URL`(기본 `http://mailer:4002`)만 전달한다. 인증 코드 HMAC 은 별도 비밀 없이 `JWT_SECRET` 을 쓴다.

## 5. 기능 요구사항
우선순위 M=필수(12/04 기능 동결 전), S=권장, C=여유 시

| ID | 기능 | 우선순위 | 서비스 |
|---|---|---|---|
| FR-01 | 회원가입(이메일·비밀번호·닉네임, 중복 불가, 6자리 코드로 이메일 소유 확인) | M | api→mailer |
| FR-02 | 로그인/로그아웃(비밀번호 해시, JWT httpOnly 쿠키)과 비밀번호 재설정(6자리 코드, 이전 세션 무효) | M | api→mailer |
| FR-03 | 차트 조회(일간/주간/월간 TOP 100, 점수, 순위 변동 ▲▼/NEW) | M | api |
| FR-04 | 곡 상세(메타, 커버, 평균 평점, 평점 분포, 리뷰 목록) | M | api |
| FR-05 | 앨범/아티스트 상세 | S | api |
| FR-06 | 한글 부분 검색, DB에 없으면 catalog가 외부 API에서 가져와 적재 | M | api→catalog |
| FR-07 | 리뷰 작성(곡당 1인 1리뷰, 평점 1~10) | M | api |
| FR-08 | 리뷰 수정/삭제(본인), 변경 이력은 DB 트리거가 기록 | M | api |
| FR-09 | 리뷰 좋아요/취소, 도움순 정렬 | S | api |
| FR-10 | 마이페이지(내 리뷰) | S | api |
| FR-11 | 카탈로그 가져오기(MusicBrainz + Cover Art Archive, 보조 iTunes) | M | catalog |
| FR-12 | 시드 데이터(큐레이션 CSV로 100~300곡) | M | catalog |
| FR-13 | 차트 집계 배치(일/주/월) + 수동 재집계 | M | catalog/DB |
| FR-14 | 관리자 동기화 화면(실행, 이력) | S | api→catalog |
| FR-15 | 곡 수동 등록(관리자) | S | api |
| FR-16 | 급상승 곡(이번 주 − 지난주 평균) | C | api |

## 6. DB 요구사항
- 핵심 테이블: users, artists, albums, tracks, track_artists, genres, track_genres, reviews, review_likes, track_stats, review_audit, chart_snapshots, chart_entries, sync_jobs, tracked_artists, sync_job_changes
- 카탈로그 갱신: catalog 가 `tracked_artists`(시드 `db/seed/seed_artists.csv`)의 공식 Album/Single/EP 를 MusicBrainz 에서 주기적으로 UPSERT 한다. 확정된 아티스트 MBID 는 다시 검색하지 않는다. 매일 `CATALOG_REFRESH_CRON`(기본 01:00 KST)에 `sync_jobs.job_type=refresh` 한 행을 남긴다. 제목·크레딧·커버가 바뀐 것만 `sync_job_changes` 에 남기고, 그대로인 항목은 요약 건수만 `sync_jobs.error_message` 에 남긴다. 필드 단위 이력은 트리거가 아니라 적재 트랜잭션이 기록한다(값이 그대로인 UPSERT 도 UPDATE 트리거가 실행되고, 조회 실패·크레딧 변경은 한 테이블의 OLD/NEW 로 안 잡힌다). `track_stats` 는 계속 트리거만 갱신한다.
- 무결성: UNIQUE(user_id, track_id), CHECK(rating 1~10), FK, `mbid`/`isrc` UNIQUE(외부 재수집 시 UPSERT)
- **트리거**: 리뷰 등록/수정/삭제 시 `track_stats` 갱신, 수정/삭제 이력 `review_audit` 기록, 곡 생성 시 통계 행 생성
- **뷰**: `v_track_detail`, `v_chart_entry_detail`(전체 스냅숏 + 순위 변동), `v_chart_latest`, `v_latest_tracks`(발매일 실시간 목록. 앨범당 최대 2곡. 집계 스냅숏이 아니라 `sp_build_chart` 대상이 아님. 배포본은 `db/migrations/003_latest_tracks_view.sql`)
- **저장 프로시저**: `sp_build_chart(type, start, end, min_votes)` — 한 트랜잭션에서 스냅샷 교체(멱등), 베이지안 점수, `ROW_NUMBER()` 순위, 직전 기간과 비교한 `prev_rank` / `sp_build_chart_for_date(type, ref_date, min_votes)` — 기준일이 속한 일·주(월~일)·월 기간 계산. 이메일 코드는 `sp_issue_email_code`, `sp_consume_email_code`(`05_auth.sql`). 유효 10분, 시도 5회, 재발송 60초, 목적별 수신자 5통/시간, IP 20통/시간
- 이메일 인증 테이블: `email_codes`(HMAC hex, 평문 없음), `email_deliveries`(마스킹된 수신 주소). `users.email_verified_at` NULL 은 미인증. `users.password_changed_at` 은 비밀번호 변경 트리거가 올리고 JWT `pca` 와 비교한다
- 추가 트리거: 리뷰 작성자·대상 곡 변경 금지, 본인 리뷰 좋아요 금지, `reviews.like_count` 유지
- 차트 점수: `score = (v/(v+m))·R + (m/(v+m))·C` (R: 기간 내 곡 평균, v: 기간 내 리뷰 수, C: 기간 내 전체 평균, m: 최소 신뢰 리뷰 수, 기본 3)
- 검색: `FULLTEXT ... WITH PARSER ngram`(한글 부분 검색)
- 인덱스: reviews(track_id, created_at), reviews(created_at) 등 — EXPLAIN으로 검증해 보고서에 기록. 최신 곡용 `tracks.ix_tracks_release_date (release_date, album_id, track_no)` 는 `003` 마이그레이션에만 있고 `01_schema.sql` 반영은 남아 있다. 미리듣기 미조회 재개용 `tracks.ix_tracks_preview_checked (preview_checked_at, track_id)` 는 `005_track_preview.sql` 과 `01_schema.sql` 에 있다
- 미리듣기: `tracks.preview_url` 은 iTunes 30초 미리듣기 URL 만 저장한다(오디오 파일은 저장하지 않음). `preview_source` 와 URL 은 함께 있거나 함께 없다(`ck_tracks_preview`). `itunes_track_id` 는 UNIQUE 가 아니다. 재개 시각은 `preview_checked_at`. 작업 유형 `preview_backfill`, 변경 대상 `preview`. 배포본은 `db/migrations/005_track_preview.sql`
- 권한: api/catalog 계정 분리 + GRANT(api는 컬럼 단위 INSERT/UPDATE, catalog는 회원·리뷰 접근 불가), 트리거/프로시저는 definer 권한으로 실행
- 시간: 앱 세션 `time_zone='+09:00'`, 차트 기간 경계는 KST 자정
- 문자셋 utf8mb4

## 7. 외부 API (조사일 2026-11-27, 무료)
| 구분 | API | 인증/제한 | 비고 |
|---|---|---|---|
| **주** | MusicBrainz Web Service | 키 없음, **User-Agent(연락처) 필수**, IP당 평균 1 req/s(초과 503) | 한글 별칭 존재·한글 검색 동작을 확인, 곡명 한글 커버리지는 부분적. 코어 데이터 CC0, 보충 CC BY-NC-SA 3.0 |
| **주(커버)** | Cover Art Archive | 키 없음, 문서상 레이트리밋 규칙 없음 | 릴리스/릴리스그룹 front 이미지(250/500/1200px). 없는 경우 404 |
| 보조 | iTunes Search API | 키 없음, 약 20 calls/분(변동 가능). `ITUNES_MIN_INTERVAL_MS` 기본 3100 | 커버와 30초 미리듣기 URL 만 저장(오디오 파일은 저장하지 않음). 조사 환경에서 `country=KR` 은 0건, `country=US` 에서 한글·영문 검색이 동작. 이미지·미리듣기는 앨범 홍보 목적 범위 |
| 선택 | maniadb Open API | 이메일을 key로 사용, 상업적 사용은 문의 | 한글 표기 보강용. 조사 환경에서는 차단되어 **미검증** |
| 제외 | Deezer | 2026-10-27 개정 약관: 승인제·비영리·**콘텐츠 DB 생성/로컬 복사 금지** | 자체 DB 적재 구조와 충돌 |
| 메일 | Resend | 무료 3,000통/월·100통/일(UTC). 팀당 10 req/s(429). 발신 도메인 인증(SPF·DKIM) 필요. 테스트 주소 `*@resend.dev` 도 쿼터에 포함 | 트랜잭션 메일만. 호출은 mailer. 조사 2026-11-29. [요금](https://resend.com/pricing) · [쿼터](https://resend.com/docs/knowledge-base/account-quotas-and-limits) · [레이트리밋](https://resend.com/docs/api-reference/rate-limit) · [도메인](https://resend.com/docs/add-a-domain) · [테스트 주소](https://resend.com/docs/dashboard/emails/send-test-emails) |
| 제외 | Spotify | 개발 모드는 앱 소유자 Premium 필수, 5 users, 검색 limit 최대 10 | 학교 과제 부적합 |
| 제외 | Last.fm / 멜론·지니·벅스 / 공공데이터포털 저작권등록정보 | 비상업·출처 의무 / 공개 개발자 API 없음 / 카탈로그 아님 | 상세는 Drive의 외부 API 조사 보고서 |

연동 원칙: ① 사용자 요청 경로에서 외부 API 직접 호출 금지(DB 우선, 없을 때만 catalog 큐 사용) ② MusicBrainz 호출 평균 1 req/s 이하 + 지수 백오프 재시도 ③ 커버는 URL만 저장(파일 복사 저장 지양) ④ 푸터에 출처 표기 ⑤ 외부 API가 죽어도 적재된 DB로 서비스 동작

## 8. 비기능 요구사항
- 보안: 비밀번호 해시, 모든 SQL 파라미터 바인딩, 비밀은 `.env`(Git 제외), RDS는 퍼블릭 접근 없이 SSH 터널(배스천)로만 접속, 보안그룹 최소 허용(0.0.0.0/0 금지). DB 접속 TLS는 MVP 범위에서 제외(0장)
- 성능: 차트·곡 상세 조회 일반 부하에서 1초 이내 목표, 주요 쿼리 인덱스 사용 확인
- 이식성: 로컬과 EC2에서 동일 compose
- 데이터: 데모용 더미 리뷰는 실제 데이터와 구분(시드 스크립트로만 생성)

## 9. 일정 (2026-11-27 ~ 12-09)
| 날짜 | 작업 |
|---|---|
| 11/27(금) | 기획 문서 v1, API 조사, 레포·Drive 세팅, RDS 생성 시작 |
| 11/28~29 | ERD 확정, DDL 적용, RDS 접속 확인, compose 골격 + 헬스체크 |
| 11/30~12/01 | catalog(MusicBrainz/CAA 가져오기·시드), 회원/로그인 API, 프론트 골격 |
| 12/02~12/03 | 리뷰·평점 + 트리거, 차트 프로시저·뷰, 차트·상세·검색 화면 |
| 12/04(금) | **기능 동결**, 통합 테스트, EC2 배포 리허설 |
| 12/05~12/06 | 버그 수정, 더미 데이터, EXPLAIN 캡처, 보고서 초안 |
| 12/07(월) | 보고서 완성, 소스 정리, 발표자료 |
| 12/08(화) | 최종 점검, 발표 리허설 |
| **12/09(수)** | **e-class 제출(팀장)** |
| 12/10(목) | 발표 |

## 10. 산출물과 인수 기준
산출물: 개발 보고서(양식 목차 준수) + 소스코드  
인수 기준: ① `docker compose up --build` 후 gateway로 접속해 차트가 보인다 ② 가입→로그인→검색→리뷰 작성 시 곡 평균이 즉시 갱신(트리거) ③ 재집계 후 차트 순위·변동이 바뀐다(프로시저) ④ 중복 리뷰·범위 밖 평점은 DB가 거절한다 ⑤ DB에 없는 곡 검색 시 외부 API로 적재되고 커버가 보인다 ⑥ RDS에 실제 데이터가 있음을 보여줄 수 있다

## 11. 위험과 대응
| 위험 | 대응 |
|---|---|
| RDS 접속/보안그룹 지연 | 첫 2일 내 연결 검증, 로컬 `db-local`로 병행 개발 |
| 외부 API 한글 커버리지 부족 | 시드 목록 큐레이션(영문·한글 병기), 관리자 수동 등록, iTunes 보조 |
| 외부 API 레이트리밋/장애 | 큐·스로틀·재시도, 발표 시 시드 DB로 시연 |
| AWS 비용 | 프리티어/크레딧 확인, 발표 후 인스턴스 중지·삭제 |
| 일정 지연 | 12/04 기능 동결, 이후 보고서·안정화만 |

## 12. 미결정 사항
팀 구성 확정(팀 구성 마감은 10/22였음), AWS 비용·계정, 데모 방식(로컬 vs EC2), 선택 기능 포함 범위
