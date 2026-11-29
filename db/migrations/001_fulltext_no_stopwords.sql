-- =====================================================================
-- 001_fulltext_no_stopwords.sql — FULLTEXT(ngram) 색인을 불용어 없이 다시 만든다
-- 대상: 2026-11-28 에 01_schema.sql 초안으로 만든 RDS
-- 문제: InnoDB 기본 불용어(i, a, is, it …)가 ngram 토큰에도 적용돼, 불용어 글자를 포함한 토큰이 색인에서 빠진다.
--       예) 아티스트 'IU' 의 토큰 iu 에 불용어 i 가 들어 있어 'IU' 검색 결과가 0건.
-- 해결: innodb_ft_enable_stopword 는 색인 생성 시점에 고정되므로, 세션에서 끄고 색인을 다시 만든다.
--       (01_schema.sql 에도 같은 설정을 넣어 새로 만드는 DB는 처음부터 불용어 없이 생성된다)
-- 적용: scripts/run-migration.sh db/migrations/001_fulltext_no_stopwords.sql
-- 여러 번 적용해도 결과는 같다(색인을 지우고 같은 정의로 다시 만든다).
-- =====================================================================
USE arirang;
SET SESSION innodb_ft_enable_stopword = OFF;

-- 주의: DROP 과 ADD 를 한 ALTER 문에 함께 쓰면 테이블의 FTS 설정(use_stopword=1)이 그대로 남는다(실측).
--       색인을 먼저 지우고 별도 문장으로 다시 만들어야 새 세션 설정(use_stopword=0)이 적용된다.
--       확인: SET GLOBAL innodb_ft_aux_table='arirang/artists'; SELECT * FROM information_schema.INNODB_FT_CONFIG;
ALTER TABLE artists DROP INDEX ft_artists_name;
ALTER TABLE artists ADD FULLTEXT INDEX ft_artists_name (name, name_ko) WITH PARSER ngram;
ALTER TABLE albums DROP INDEX ft_albums_title;
ALTER TABLE albums ADD FULLTEXT INDEX ft_albums_title (title, title_ko) WITH PARSER ngram;
ALTER TABLE tracks DROP INDEX ft_tracks_title;
ALTER TABLE tracks ADD FULLTEXT INDEX ft_tracks_title (title, title_ko) WITH PARSER ngram;
