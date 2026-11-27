# Arirang (아리랑)

한국 음악(곡·앨범·아티스트)에 사용자가 **1~10점 평점과 리뷰**를 남기면, 그 데이터를 **DB에서 집계해 일간·주간·월간 차트**를 보여주는 "빌보드 형식" 음악 평론 사이트. 데이터베이스 팀 프로젝트(AWS RDS MySQL 필수) 과제 결과물입니다.

> 상태: **기획 단계** (2026-11-27). 아래 구조·실행 방법은 **계획**이며 구현이 진행되면서 갱신합니다.  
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
  API -->|"3306 TLS"| RDS[("AWS RDS MySQL<br/>컨테이너 아님")]
  CAT -->|"3306 TLS"| RDS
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

## 폴더 구조 (계획)
```
arirang/
├─ compose.yaml
├─ .env.example              # 키만, 값은 비움 (.env 는 Git 제외)
├─ README.md  RFP.md  AGENTS.md
├─ gateway/                  # nginx.conf
├─ frontend/                 # React(Vite) + Dockerfile(멀티 스테이지 → nginx)
├─ services/
│  ├─ api/                   # Express API + Dockerfile
│  └─ catalog/               # 외부 API 연동/배치 + Dockerfile
├─ db/
│  ├─ schema/                # 01_schema.sql, 02_triggers.sql, 03_chart.sql, 04_grants.sql
│  └─ seed/                  # 장르, 시드 곡 목록(CSV), 데모 리뷰 생성
└─ docs/                     # ERD, 보고서 자료
```

## 실행 방법 (계획)
사전 준비: Docker + Docker Compose, AWS RDS MySQL 인스턴스(보안그룹에서 접속 IP 허용), RDS CA 번들.

```bash
cp .env.example .env                 # RDS 엔드포인트, DB 계정, JWT_SECRET 등 채우기
# 1) RDS에 스키마 적용 (최초 1회, 관리자 계정으로)
mysql -h <RDS_ENDPOINT> -u <admin> -p --ssl-mode=VERIFY_IDENTITY --ssl-ca=<ca-bundle.pem> < db/schema/01_schema.sql
# 이어서 02_triggers.sql, 03_chart.sql, 04_grants.sql 순서로 적용
# 2) 전체 기동
docker compose up --build
# 접속: http://localhost
```

로컬 MySQL 컨테이너로 개발하려면(선택): `docker compose --profile local-db up --build` 후 `.env`의 `DB_HOST=db-local`, `DB_SSL=false`.

AWS EC2 배포: 같은 compose 파일 사용 — EC2에 Docker 설치 → 레포 clone → 서버에서 `.env` 작성 → RDS 보안그룹에 EC2 보안그룹 허용 → `docker compose up -d --build`. 자세한 내용은 RFP.md 4장(SYS-08)과 Drive의 시스템 아키텍처 설계서 참고.

## 문서
- RFP.md: 요구사항(기능/비기능), 외부 API 선정, 범위, 일정
- AGENTS.md: 코딩 에이전트/기여자 규칙
- 상세 기획 문서(계획서, 요구사항 정의서, 외부 API 조사 보고서, 아키텍처 설계서, DB 설계서, 보고서 템플릿)는 Google Drive `음악차트과제/v1`에서 관리(개정 시 v2, v3 폴더)

## 팀
팀 구성(3~5인)은 확정 후 기재. 역할 초안: A(팀장, DB 설계) / B(백엔드 api) / C(프론트엔드) / D(catalog + 인프라) / E(QA·문서, 선택)

## 데이터 출처
Metadata: MusicBrainz (코어 데이터 CC0 / 보충 데이터 CC BY-NC-SA 3.0) · Cover art: Cover Art Archive · 보조: iTunes Search API(앨범 홍보 목적 범위). 학교 과제용 비영리 프로젝트입니다.
