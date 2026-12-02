# Arirang (아리랑)

한국 음악(곡·앨범·아티스트)에 사용자가 **1~10점 평점과 리뷰**를 남기면, 그 데이터를 **DB에서 집계해 일간·주간·월간 차트**를 보여주는 "빌보드 형식" 음악 평론 사이트. 데이터베이스 팀 프로젝트(AWS RDS MySQL 필수) 과제 결과물입니다.

> 상태: **골격 구성** (2026-11-27). compose 골격·헬스체크와 DB 스키마 초안(테이블·트리거·뷰·프로시저·권한)까지 작성. 기능 구현은 진행 중.  
> 제출: 2026-12-09(수) e-class(팀장) · 발표: 2026-12-10(목)

## 핵심 아이디어
- 리뷰·평점 데이터로 **자체 차트**를 만든다(재생 수가 아니라 평가 기반).
- DB 기능을 적극 활용: 제약조건(UNIQUE/CHECK/FK), **트리거**(곡별 평균 자동 갱신, 리뷰 이력), **뷰**, **저장 프로시저**(차트 집계, 베이지안 가중 평균, 윈도우 함수), ngram FULLTEXT 한글 검색, 서비스별 DB 권한 분리.
- 곡/앨범/아티스트/커버 이미지 메타데이터는 **무료 공개 API**(MusicBrainz + Cover Art Archive, 보조 iTunes Search API)에서 가져와 자체 DB에 적재.

## 아키텍처 (Docker Compose 마이크로서비스)

```mermaid
flowchart TB
  U["사용자 브라우저"] -->|"HTTP 80 / 443"| GW
  subgraph HOST["Docker Compose 호스트 (로컬 PC 또는 AWS EC2)"]
    subgraph EDGE["network: edge"]
      GW["gateway<br/>Nginx 리버스 프록시<br/>(외부 공개 포트는 여기만)"]
      FE["frontend<br/>React 빌드 정적 파일<br/>Nginx :80"]
    end
    subgraph BACK["network: backend"]
      API["api<br/>Node.js Express :4000<br/>회원 · 리뷰 · 차트 조회"]
      CAT["catalog<br/>Node.js Express :4001<br/>외부 API 연동 · 동기화 · 차트 배치"]
      DBL[("db-local<br/>MySQL 컨테이너<br/>선택 · 로컬 개발 전용")]
    end
  end
  GW -->|"/"| FE
  GW -->|"/api/*"| API
  API -->|"내부 HTTP (/internal/*)"| CAT
  API -->|"3306 (SSH 터널 경유)"| RDS[("AWS RDS MySQL<br/>컨테이너 아님")]
  CAT -->|"3306 (SSH 터널 경유)"| RDS
  CAT -->|"HTTPS"| MB["MusicBrainz API"]
  CAT -->|"HTTPS"| CAA["Cover Art Archive"]
  CAT -->|"HTTPS"| IT["iTunes Search API"]
```

| 서비스 | 기술 | 역할 |
|---|---|---|
| gateway | Nginx | 단일 진입점(외부 공개 포트). `/`→frontend, `/api/`→api |
| frontend | React + Vite + TypeScript, Nginx 정적 서빙 | 웹 UI (별도 컨테이너) |
| api | Node.js + Express + mysql2(raw SQL) | 인증, 리뷰/평점, 차트·곡·검색 조회 |
| catalog | Node.js + Express + node-cron | 외부 API 연동, 동기화, 차트 배치 스케줄 |
| DB | **AWS RDS MySQL** (컨테이너 아님) | 모든 데이터. 로컬 개발용 `db-local` MySQL 컨테이너는 **선택(profile)** |

- 네트워크: `edge`(gateway, frontend), `backend`(gateway, api, catalog, db-local). 호스트에 publish하는 포트는 gateway 하나뿐.
- 서비스 간 호출은 compose 서비스 이름(`http://api:4000`, `http://catalog:4001`)과 내부 토큰 헤더 사용.
- 하나의 RDS를 공유하되 **테이블 소유권과 DB 계정 권한을 서비스별로 분리**(api: 회원/리뷰, catalog: 카탈로그).

## 기술 스택
Node.js(최신 LTS) · Express · mysql2 · React · Vite · TypeScript · Nginx · Docker Compose · AWS RDS MySQL(utf8mb4) · (배포) 로컬 또는 AWS EC2  
외부 API: MusicBrainz(메타데이터), Cover Art Archive(커버), iTunes Search API(보조)

## 폴더 구조
```
arirang/
├─ compose.yaml
├─ .env                      # 설정·비밀 값 (Git 제외, 직접 작성 — 변수 목록은 RFP 4장)
├─ README.md  RFP.md  AGENTS.md
├─ gateway/                  # nginx.conf + Dockerfile
├─ frontend/                 # React(Vite) + Dockerfile(멀티 스테이지 → nginx)
├─ services/
│  ├─ api/                   # Express API + Dockerfile
│  └─ catalog/               # 외부 API 연동/배치 + Dockerfile
├─ db-tunnel/                # SSH 터널 사이드카(프로필 tunnel)
├─ db/
│  ├─ schema/                # 01_schema.sql, 02_triggers.sql, 03_chart.sql, 04_grants.sql
│  ├─ seed/                  # 장르, 시드 곡 목록(CSV), 데모 리뷰 생성
│  └─ local/                 # db-local 최초 기동 스크립트
├─ scripts/                  # apply-schema.sh, seed-catalog.sh, seed-demo.sh, make-admin.sh, db-tunnel.sh
└─ docs/                     # ERD, 보고서 자료
```

## 실행 방법
사전 준비: Docker + Docker Compose, AWS RDS MySQL 인스턴스, RDS에 닿는 SSH 배스천(EC2).

로컬 PC는 **SSH 터널**로 RDS에 접속한다. compose의 `db-tunnel` 컨테이너(프로필 `tunnel`)가 배스천을 거쳐 RDS로 포워딩하고, api/catalog는 `DB_HOST=db-tunnel`로 붙는다. DB 인증은 서비스별 계정·비밀번호로 하며, MVP 단계에서는 DB 접속에 TLS를 쓰지 않는다(RFP 0장).

```bash
# 0) 프로젝트 루트의 .env 작성: SSH_TUNNEL_*, RDS_HOST, DB 계정·비밀번호, DB_ADMIN_*, JWT_SECRET 등
# 1) RDS에 스키마 적용(최초 1회, .env 의 DB_ADMIN_USER/DB_ADMIN_PASSWORD 사용) — 01~04 + 장르 시드
scripts/apply-schema.sh
# 2) 전체 기동
docker compose up -d --build
# 3) 곡 적재(최초 1회, MusicBrainz 1 req/s 라 100곡에 수 분) — db/seed/seed_tracks.csv
scripts/seed-catalog.sh
# 4) (선택) 데모 회원·리뷰와 지난 2주·6주·2개월 차트 — 발표용, is_demo 로 실제 데이터와 구분
scripts/seed-demo.sh
# 5) 가입한 계정을 관리자로 지정(차트 수동 재집계 버튼)
scripts/make-admin.sh you@example.com
# 접속: http://localhost  (헬스체크: /healthz, /api/healthz)
```

- API 계약: `docs/API.md`. 차트는 catalog가 매일 00:10(일간)·월요일 00:20(주간)·1일 00:30(월간, KST)에 지난 기간을 `sp_build_chart_for_date`로 집계한다.

- RDS 파라미터 그룹: 바이너리 로그가 켜진 RDS는 트리거 생성에 `log_bin_trust_function_creators=1`이 필요하다(사용자 지정 그룹 `rds-pmgr-arirang`에 설정됨).
- mysql CLI로 서비스 계정에 접속할 때는 `--get-server-public-key`를 붙인다. TLS 없이 `caching_sha2_password` 인증을 하려면 서버 공개키가 필요하다(앱의 mysql2는 자동 처리).
- 배스천 sshd는 `AllowTcpForwarding yes`여야 한다(Amazon Linux 기본값).
- SSH 설정은 DBeaver의 SSH 탭과 같다: `SSH_TUNNEL_HOST`=Host, `SSH_TUNNEL_PORT`=Port, `SSH_TUNNEL_USER`=User Name, `SSH_TUNNEL_KEY_PATH`=Private Key 파일 경로(패스프레이즈 없는 키).
- 배스천 호스트키는 첫 연결 때 `db-tunnel-ssh` 볼륨에 저장되고 이후 바뀌면 거부된다. 배스천을 새로 만들어 키가 바뀌었다면 `docker compose down` 후 `docker volume rm arirang_db-tunnel-ssh`.
- GUI 도구(Workbench 등)로 붙을 때: `scripts/db-tunnel.sh` → `127.0.0.1:3307`(`TUNNEL_LOCAL_PORT`).
- 트리거/프로시저만 다시 적용: `scripts/apply-schema.sh 02 03 04`.

로컬 MySQL 컨테이너로 개발하려면(선택): `.env`에서 `COMPOSE_PROFILES=local-db`, `DB_HOST=db-local`, `LOCAL_DB_ROOT_PASSWORD` 설정 후 `docker compose up --build`. 최초 기동 때 스키마·권한·장르 시드가 자동 적용된다(`db/local/init.sh`).

AWS EC2 배포: 같은 compose 파일 사용 — EC2에 Docker 설치 → 레포 clone → 서버에서 `.env` 작성 → RDS 보안그룹에 EC2 보안그룹 허용 → `docker compose up -d --build`. 자세한 내용은 RFP.md 4장(SYS-08)과 Drive의 시스템 아키텍처 설계서 참고.

## 문서
- RFP.md: 요구사항(기능/비기능), 외부 API 선정, 범위, 일정
- AGENTS.md: 코딩 에이전트/기여자 규칙
- docs/API.md: 프론트·api·catalog 사이의 API 계약
- docs/ERD.md: ERD와 인덱스·EXPLAIN 기록
- 상세 기획 문서(계획서, 요구사항 정의서, 외부 API 조사 보고서, 아키텍처 설계서, DB 설계서, 보고서 템플릿)는 Google Drive `음악차트과제/v1`에서 관리(개정 시 v2, v3 폴더)

## 팀
팀 구성(3~5인)은 확정 후 기재. 역할 초안: A(팀장, DB 설계) / B(백엔드 api) / C(프론트엔드) / D(catalog + 인프라) / E(QA·문서, 선택)

## 데이터 출처
Metadata: MusicBrainz (코어 데이터 CC0 / 보충 데이터 CC BY-NC-SA 3.0) · Cover art: Cover Art Archive · 보조: iTunes Search API(앨범 홍보 목적 범위). 학교 과제용 비영리 프로젝트입니다.
