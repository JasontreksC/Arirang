-- =====================================================================
-- demo_reviews.sql — 발표용 데모 회원·리뷰·좋아요 (scripts/seed-demo.sh)
-- 실사용 회원(is_demo = FALSE)과 그 리뷰·좋아요는 지우거나 고치지 않는다.
-- 데모 계정은 로그인 해시가 아니므로 인증이 끝나 있어도 로그인되지 않는다.
-- 곡은 480~520곡만 고른다. tracks 전체와 회원을 CROSS JOIN 하지 않는다.
-- 리뷰 시각은 CURDATE()/NOW() 기준 0~45일, 항상 NOW() 이하. 차트 스냅숏은 이 파일이 만들지 않고
-- seed-demo.sh 의 sp_build_chart_for_date 만 만든다.
-- track_stats 와 reviews.like_count 는 트리거에 맡긴다.
-- 좋아요 INSERT 는 reviews 를 직접 읽지 않는 임시 테이블에서 넣는다(Error 1442 회피).
-- 다시 실행하면 데모 리뷰·좋아요·잉여 데모 계정만 지우고 같은 분포로 다시 넣는다.
-- =====================================================================
USE arirang;
SET NAMES utf8mb4;
SET time_zone = '+09:00';
SET SESSION sql_safe_updates = 0;
SET SESSION innodb_lock_wait_timeout = 180;

-- 날짜가 문장 중간에 넘어가도 기준일이 흔들리지 않게 한 번만 잡아 둔다.
SET @asof = NOW();
SET @today_start = DATE(@asof);
SET @now_cap = @asof - INTERVAL 1 MINUTE;
SET @day0_hi = GREATEST(TIMESTAMPDIFF(SECOND, @today_start, @now_cap), 0);

SET @real_users_before = (SELECT COUNT(*) FROM users WHERE is_demo = FALSE);
SET @real_reviews_before = (
  SELECT COUNT(*) FROM reviews r
    JOIN users u ON u.user_id = r.user_id
   WHERE u.is_demo = FALSE
);
SET @real_rating_sum_before = (
  SELECT COALESCE(SUM(r.rating), 0) FROM reviews r
    JOIN users u ON u.user_id = r.user_id
   WHERE u.is_demo = FALSE
);
-- 실사용 회원이 데모 리뷰에 남긴 좋아요는 리뷰 삭제 CASCADE 로 지워지므로, 있으면 중단한다.
SET @real_likes_on_demo = (
  SELECT COUNT(*)
    FROM review_likes rl
    JOIN reviews r ON r.review_id = rl.review_id
    JOIN users author ON author.user_id = r.user_id AND author.is_demo = TRUE
    JOIN users liker ON liker.user_id = rl.user_id AND liker.is_demo = FALSE
);
SET @email_clash = (
  SELECT COUNT(*) FROM users
   WHERE is_demo = FALSE
     AND email REGEXP '^demo[0-9]{3}@demo\\.arirang\\.invalid$'
     AND CAST(SUBSTRING(email, 5, 3) AS UNSIGNED) BETWEEN 1 AND 120
);
SET @nick_clash = (
  SELECT COUNT(*) FROM users
   WHERE is_demo = FALSE
     AND nickname IN ('새벽플레이리스트', '바이닐수집가', '성수동이어폰', '빗소리발라드', '밤공기산책', '인디덕후민수', '레코드바단골', '출근길재즈', '코노단골손님', '한강노을감성', '테이프감성', '볼륨업주말', '골목어쿠스틱', '심야라디오', '헤드폰작업실', '저음수집중', '후렴중독자', '가사밑줄노트', '홍대퇴근길', '카세트여행', '피아노연습생', '베이스라인러', '신스덕후', '드럼의자', '보컬톤수집', '믹스테잎', '엘피먼지구이', '이어폰줄꼬임', '플레이리스트광', '잔잔한비트', '비오는날재즈', '야간버스음악', '창가발라드', '골든아워감성', '서브우퍼집착', '코러스따라함', '라이브우선', '음원차트중독', '앨범자켓수집', '블랙반팔리스너', '화이트노이즈', '멜로디메모', '코드진행노트', '브릿지예찬', '아웃트로수집', '전주부터듣음', '스킵금지', '반복재생중', '볼륨은항상최대', '소리낮춰듣기', '새벽에만듣는곡', '퇴근후재즈', '월요일모닝콜', '금요일신스팝', '일요일피아노', '비오는토요일', '한강러닝곡', '지하철2호선', '막차플레이어', '카페사운드', '독서용잔잔', '집중용로우파이', '설거지재즈', '요리중발라드', '밤샘작업곡', '낮잠인디', '오후세시록', '해질녘보컬', '가로등아래', '골목끝재즈바', '단골디제이', '신청곡단골', '앵콜요청러', '스탠딩앞열', '페스티벌먼지', '우산속이어폰', '창틈바람소리', '담요속헤드폰', '이불킥드럼', '베개옆스피커', '책상위턴테이블', '벽걸이포스터', '티켓스텁수집', '세트리스트광', '앙코르두번', '사운드체크파', '리허설선호', '원테이크예찬', '라이브음원파', '스튜디오버전', '어쿠스틱선호', '일렉기타톤', '나일론기타', '그랜드피아노', '로데스사랑', '웜패드중독', '아날로그잔향', '테이프히스', '바이닐잡음', '크레딧정독', '작곡가이름기억', '편곡자팬', '세션이야기', '믹싱노트', '마스터링귀', '모노로듣기', '스테레오집착', '좌우팬관찰', '공간계예민', '리버브취향', '딜레이적당히', '컴프는살짝', '보컬앞배치', '악기사이공기', '여백있는믹스', '과한튜닝싫음', '날것의보컬', '허스키톤선호', '맑은고음러', '야간작업곡')
);

DROP TEMPORARY TABLE IF EXISTS tmp_seed_guard;
CREATE TEMPORARY TABLE tmp_seed_guard (n TINYINT NOT NULL PRIMARY KEY);
INSERT INTO tmp_seed_guard VALUES (1);
-- 조건이 깨지면 PK 중복으로 여기서 멈춘다. 아직 데모 데이터는 지우지 않은 상태다.
INSERT INTO tmp_seed_guard (n)
SELECT 1 FROM DUAL
 WHERE IFNULL(@real_likes_on_demo, 1) > 0
    OR IFNULL(@email_clash, 1) > 0
    OR IFNULL(@nick_clash, 1) > 0
    OR IFNULL(@real_users_before, -1) <> 10;

-- 데모 좋아요를 먼저 지운다. 리뷰 삭제 CASCADE 는 like 트리거를 태우지 않아
-- 실사용 리뷰에 눌린 데모 좋아요의 like_count 가 어긋날 수 있다.
DELETE rl
  FROM review_likes rl
  JOIN users u ON u.user_id = rl.user_id
 WHERE u.is_demo = TRUE;

DELETE r
  FROM reviews r
  JOIN users u ON u.user_id = r.user_id
 WHERE u.is_demo = TRUE;

DELETE FROM users
 WHERE is_demo = TRUE
   AND NOT (
     email REGEXP '^demo[0-9]{3}@demo\\.arirang\\.invalid$'
     AND CAST(SUBSTRING(email, 5, 3) AS UNSIGNED) BETWEEN 1 AND 120
   );

INSERT INTO users (email, password_hash, nickname, is_demo, email_verified_at)
VALUES
  ('demo001@demo.arirang.invalid', '!demo-account-cannot-login', '새벽플레이리스트', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo002@demo.arirang.invalid', '!demo-account-cannot-login', '바이닐수집가', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo003@demo.arirang.invalid', '!demo-account-cannot-login', '성수동이어폰', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo004@demo.arirang.invalid', '!demo-account-cannot-login', '빗소리발라드', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo005@demo.arirang.invalid', '!demo-account-cannot-login', '밤공기산책', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo006@demo.arirang.invalid', '!demo-account-cannot-login', '인디덕후민수', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo007@demo.arirang.invalid', '!demo-account-cannot-login', '레코드바단골', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo008@demo.arirang.invalid', '!demo-account-cannot-login', '출근길재즈', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo009@demo.arirang.invalid', '!demo-account-cannot-login', '코노단골손님', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo010@demo.arirang.invalid', '!demo-account-cannot-login', '한강노을감성', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo011@demo.arirang.invalid', '!demo-account-cannot-login', '테이프감성', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo012@demo.arirang.invalid', '!demo-account-cannot-login', '볼륨업주말', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo013@demo.arirang.invalid', '!demo-account-cannot-login', '골목어쿠스틱', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo014@demo.arirang.invalid', '!demo-account-cannot-login', '심야라디오', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo015@demo.arirang.invalid', '!demo-account-cannot-login', '헤드폰작업실', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo016@demo.arirang.invalid', '!demo-account-cannot-login', '저음수집중', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo017@demo.arirang.invalid', '!demo-account-cannot-login', '후렴중독자', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo018@demo.arirang.invalid', '!demo-account-cannot-login', '가사밑줄노트', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo019@demo.arirang.invalid', '!demo-account-cannot-login', '홍대퇴근길', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo020@demo.arirang.invalid', '!demo-account-cannot-login', '카세트여행', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo021@demo.arirang.invalid', '!demo-account-cannot-login', '피아노연습생', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo022@demo.arirang.invalid', '!demo-account-cannot-login', '베이스라인러', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo023@demo.arirang.invalid', '!demo-account-cannot-login', '신스덕후', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo024@demo.arirang.invalid', '!demo-account-cannot-login', '드럼의자', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo025@demo.arirang.invalid', '!demo-account-cannot-login', '보컬톤수집', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo026@demo.arirang.invalid', '!demo-account-cannot-login', '믹스테잎', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo027@demo.arirang.invalid', '!demo-account-cannot-login', '엘피먼지구이', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo028@demo.arirang.invalid', '!demo-account-cannot-login', '이어폰줄꼬임', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo029@demo.arirang.invalid', '!demo-account-cannot-login', '플레이리스트광', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo030@demo.arirang.invalid', '!demo-account-cannot-login', '잔잔한비트', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo031@demo.arirang.invalid', '!demo-account-cannot-login', '비오는날재즈', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo032@demo.arirang.invalid', '!demo-account-cannot-login', '야간버스음악', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo033@demo.arirang.invalid', '!demo-account-cannot-login', '창가발라드', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo034@demo.arirang.invalid', '!demo-account-cannot-login', '골든아워감성', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo035@demo.arirang.invalid', '!demo-account-cannot-login', '서브우퍼집착', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo036@demo.arirang.invalid', '!demo-account-cannot-login', '코러스따라함', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo037@demo.arirang.invalid', '!demo-account-cannot-login', '라이브우선', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo038@demo.arirang.invalid', '!demo-account-cannot-login', '음원차트중독', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo039@demo.arirang.invalid', '!demo-account-cannot-login', '앨범자켓수집', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo040@demo.arirang.invalid', '!demo-account-cannot-login', '블랙반팔리스너', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo041@demo.arirang.invalid', '!demo-account-cannot-login', '화이트노이즈', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo042@demo.arirang.invalid', '!demo-account-cannot-login', '멜로디메모', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo043@demo.arirang.invalid', '!demo-account-cannot-login', '코드진행노트', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo044@demo.arirang.invalid', '!demo-account-cannot-login', '브릿지예찬', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo045@demo.arirang.invalid', '!demo-account-cannot-login', '아웃트로수집', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo046@demo.arirang.invalid', '!demo-account-cannot-login', '전주부터듣음', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo047@demo.arirang.invalid', '!demo-account-cannot-login', '스킵금지', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo048@demo.arirang.invalid', '!demo-account-cannot-login', '반복재생중', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo049@demo.arirang.invalid', '!demo-account-cannot-login', '볼륨은항상최대', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo050@demo.arirang.invalid', '!demo-account-cannot-login', '소리낮춰듣기', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo051@demo.arirang.invalid', '!demo-account-cannot-login', '새벽에만듣는곡', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo052@demo.arirang.invalid', '!demo-account-cannot-login', '퇴근후재즈', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo053@demo.arirang.invalid', '!demo-account-cannot-login', '월요일모닝콜', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo054@demo.arirang.invalid', '!demo-account-cannot-login', '금요일신스팝', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo055@demo.arirang.invalid', '!demo-account-cannot-login', '일요일피아노', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo056@demo.arirang.invalid', '!demo-account-cannot-login', '비오는토요일', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo057@demo.arirang.invalid', '!demo-account-cannot-login', '한강러닝곡', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo058@demo.arirang.invalid', '!demo-account-cannot-login', '지하철2호선', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo059@demo.arirang.invalid', '!demo-account-cannot-login', '막차플레이어', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo060@demo.arirang.invalid', '!demo-account-cannot-login', '카페사운드', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo061@demo.arirang.invalid', '!demo-account-cannot-login', '독서용잔잔', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo062@demo.arirang.invalid', '!demo-account-cannot-login', '집중용로우파이', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo063@demo.arirang.invalid', '!demo-account-cannot-login', '설거지재즈', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo064@demo.arirang.invalid', '!demo-account-cannot-login', '요리중발라드', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo065@demo.arirang.invalid', '!demo-account-cannot-login', '밤샘작업곡', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo066@demo.arirang.invalid', '!demo-account-cannot-login', '낮잠인디', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo067@demo.arirang.invalid', '!demo-account-cannot-login', '오후세시록', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo068@demo.arirang.invalid', '!demo-account-cannot-login', '해질녘보컬', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo069@demo.arirang.invalid', '!demo-account-cannot-login', '가로등아래', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo070@demo.arirang.invalid', '!demo-account-cannot-login', '골목끝재즈바', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo071@demo.arirang.invalid', '!demo-account-cannot-login', '단골디제이', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo072@demo.arirang.invalid', '!demo-account-cannot-login', '신청곡단골', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo073@demo.arirang.invalid', '!demo-account-cannot-login', '앵콜요청러', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo074@demo.arirang.invalid', '!demo-account-cannot-login', '스탠딩앞열', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo075@demo.arirang.invalid', '!demo-account-cannot-login', '페스티벌먼지', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo076@demo.arirang.invalid', '!demo-account-cannot-login', '우산속이어폰', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo077@demo.arirang.invalid', '!demo-account-cannot-login', '창틈바람소리', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo078@demo.arirang.invalid', '!demo-account-cannot-login', '담요속헤드폰', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo079@demo.arirang.invalid', '!demo-account-cannot-login', '이불킥드럼', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo080@demo.arirang.invalid', '!demo-account-cannot-login', '베개옆스피커', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo081@demo.arirang.invalid', '!demo-account-cannot-login', '책상위턴테이블', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo082@demo.arirang.invalid', '!demo-account-cannot-login', '벽걸이포스터', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo083@demo.arirang.invalid', '!demo-account-cannot-login', '티켓스텁수집', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo084@demo.arirang.invalid', '!demo-account-cannot-login', '세트리스트광', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo085@demo.arirang.invalid', '!demo-account-cannot-login', '앙코르두번', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo086@demo.arirang.invalid', '!demo-account-cannot-login', '사운드체크파', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo087@demo.arirang.invalid', '!demo-account-cannot-login', '리허설선호', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo088@demo.arirang.invalid', '!demo-account-cannot-login', '원테이크예찬', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo089@demo.arirang.invalid', '!demo-account-cannot-login', '라이브음원파', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo090@demo.arirang.invalid', '!demo-account-cannot-login', '스튜디오버전', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo091@demo.arirang.invalid', '!demo-account-cannot-login', '어쿠스틱선호', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo092@demo.arirang.invalid', '!demo-account-cannot-login', '일렉기타톤', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo093@demo.arirang.invalid', '!demo-account-cannot-login', '나일론기타', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo094@demo.arirang.invalid', '!demo-account-cannot-login', '그랜드피아노', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo095@demo.arirang.invalid', '!demo-account-cannot-login', '로데스사랑', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo096@demo.arirang.invalid', '!demo-account-cannot-login', '웜패드중독', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo097@demo.arirang.invalid', '!demo-account-cannot-login', '아날로그잔향', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo098@demo.arirang.invalid', '!demo-account-cannot-login', '테이프히스', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo099@demo.arirang.invalid', '!demo-account-cannot-login', '바이닐잡음', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo100@demo.arirang.invalid', '!demo-account-cannot-login', '크레딧정독', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo101@demo.arirang.invalid', '!demo-account-cannot-login', '작곡가이름기억', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo102@demo.arirang.invalid', '!demo-account-cannot-login', '편곡자팬', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo103@demo.arirang.invalid', '!demo-account-cannot-login', '세션이야기', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo104@demo.arirang.invalid', '!demo-account-cannot-login', '믹싱노트', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo105@demo.arirang.invalid', '!demo-account-cannot-login', '마스터링귀', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo106@demo.arirang.invalid', '!demo-account-cannot-login', '모노로듣기', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo107@demo.arirang.invalid', '!demo-account-cannot-login', '스테레오집착', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo108@demo.arirang.invalid', '!demo-account-cannot-login', '좌우팬관찰', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo109@demo.arirang.invalid', '!demo-account-cannot-login', '공간계예민', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo110@demo.arirang.invalid', '!demo-account-cannot-login', '리버브취향', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo111@demo.arirang.invalid', '!demo-account-cannot-login', '딜레이적당히', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo112@demo.arirang.invalid', '!demo-account-cannot-login', '컴프는살짝', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo113@demo.arirang.invalid', '!demo-account-cannot-login', '보컬앞배치', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo114@demo.arirang.invalid', '!demo-account-cannot-login', '악기사이공기', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo115@demo.arirang.invalid', '!demo-account-cannot-login', '여백있는믹스', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo116@demo.arirang.invalid', '!demo-account-cannot-login', '과한튜닝싫음', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo117@demo.arirang.invalid', '!demo-account-cannot-login', '날것의보컬', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo118@demo.arirang.invalid', '!demo-account-cannot-login', '허스키톤선호', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo119@demo.arirang.invalid', '!demo-account-cannot-login', '맑은고음러', TRUE, CURRENT_TIMESTAMP(3)),
  ('demo120@demo.arirang.invalid', '!demo-account-cannot-login', '야간작업곡', TRUE, CURRENT_TIMESTAMP(3))
AS new_user
ON DUPLICATE KEY UPDATE
  is_demo = TRUE,
  password_hash = new_user.password_hash,
  nickname = new_user.nickname,
  email_verified_at = COALESCE(users.email_verified_at, CURRENT_TIMESTAMP(3));

DROP TEMPORARY TABLE IF EXISTS tmp_demo_users;
CREATE TEMPORARY TABLE tmp_demo_users AS
SELECT user_id,
       CAST(SUBSTRING(email, 5, 3) AS UNSIGNED) - 1 AS uix
  FROM users
 WHERE is_demo = TRUE
   AND email REGEXP '^demo[0-9]{3}@demo\\.arirang\\.invalid$'
   AND CAST(SUBSTRING(email, 5, 3) AS UNSIGNED) BETWEEN 1 AND 120;
ALTER TABLE tmp_demo_users ADD PRIMARY KEY (uix), ADD UNIQUE KEY uq_tmp_demo_user (user_id);

INSERT INTO tmp_seed_guard (n)
SELECT 1 FROM DUAL WHERE (SELECT COUNT(*) FROM tmp_demo_users) <> 120;

DROP TEMPORARY TABLE IF EXISTS tmp_slots;
CREATE TEMPORARY TABLE tmp_slots (n SMALLINT NOT NULL PRIMARY KEY);
INSERT INTO tmp_slots (n)
SELECT a.n + b.n * 10
  FROM (
    SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
    UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9
  ) a
  CROSS JOIN (
    SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
  ) b;

-- 커버·미리듣기가 있는 최신곡을 우선하고, 주 아티스트당 11곡으로 자른 뒤 500곡만 남긴다.
-- 4858, 2 는 pinned 로 항상 포함하고 티어 1(seq 1~45)에 들어간다.
DROP TEMPORARY TABLE IF EXISTS tmp_demo_track_pool;
CREATE TEMPORARY TABLE tmp_demo_track_pool AS
SELECT t.track_id,
       COALESCE(
         a.primary_artist_id,
         (SELECT ta.artist_id
            FROM track_artists ta
           WHERE ta.track_id = t.track_id
           ORDER BY (ta.role = 'main') DESC, ta.position ASC
           LIMIT 1),
         0
       ) AS artist_id,
       (a.cover_url IS NOT NULL AND t.preview_url IS NOT NULL) AS both_media,
       COALESCE(t.release_date, a.release_date) AS rel,
       (t.track_id IN (4858, 2)) AS pinned
  FROM tracks t
  LEFT JOIN albums a ON a.album_id = t.album_id;

DROP TEMPORARY TABLE IF EXISTS tmp_demo_tracks;
CREATE TEMPORARY TABLE tmp_demo_tracks AS
SELECT track_id,
       artist_id,
       seq,
       CASE WHEN seq <= 45 THEN 1 WHEN seq <= 175 THEN 2 ELSE 3 END AS tier,
       CASE
         WHEN seq <= 45 THEN 26 + MOD(CRC32(track_id), 9)
         WHEN seq <= 175 THEN 12 + MOD(CRC32(track_id), 7)
         ELSE 4 + MOD(CRC32(track_id), 4)
       END AS target_n,
       CASE WHEN seq <= 120 THEN MOD(seq, 4) ELSE 4 END AS momentum,
       CASE
         WHEN track_id = 4858 THEN 4
         WHEN track_id = 2 THEN 5
         ELSE MOD(CRC32(track_id), 4)
       END AS profile
  FROM (
    SELECT track_id, artist_id,
           ROW_NUMBER() OVER (
             ORDER BY pinned DESC, both_media DESC, rel DESC, track_id ASC
           ) AS seq
      FROM (
        SELECT track_id, artist_id, both_media, rel, pinned,
               ROW_NUMBER() OVER (
                 PARTITION BY artist_id
                 ORDER BY pinned DESC, both_media DESC, rel DESC, track_id ASC
               ) AS artist_rn
          FROM tmp_demo_track_pool
      ) capped
     WHERE pinned = 1 OR artist_rn <= 11
  ) picked
 WHERE seq <= 500;
ALTER TABLE tmp_demo_tracks ADD PRIMARY KEY (track_id);
DROP TEMPORARY TABLE IF EXISTS tmp_demo_track_pool;

SET @picked = (SELECT COUNT(*) FROM tmp_demo_tracks);
SET @pinned_tier1 = (
  SELECT COUNT(*) FROM tmp_demo_tracks WHERE track_id IN (4858, 2) AND tier = 1
);
INSERT INTO tmp_seed_guard (n)
SELECT 1 FROM DUAL WHERE @picked <> 500 OR @pinned_tier1 <> 2;

DROP TEMPORARY TABLE IF EXISTS tmp_demo_bodies;
CREATE TEMPORARY TABLE tmp_demo_bodies (
  band CHAR(1) NOT NULL,
  bix SMALLINT NOT NULL,
  band_cnt SMALLINT NOT NULL,
  body VARCHAR(500) NOT NULL,
  PRIMARY KEY (band, bix)
);
INSERT INTO tmp_demo_bodies (band, bix, band_cnt, body) VALUES
  ('h', 0, 28, '보컬 톤이 밤공기랑 너무 잘 붙어요. 후렴만 세 번은 반복했습니다.'),
  ('h', 1, 28, '베이스가 은근히 공간을 채워서 이어폰으로 들으면 더 좋아요.'),
  ('h', 2, 28, '멜로디가 단순한데 계속 남아요. 출근길에 딱입니다.'),
  ('h', 3, 28, '편곡이 과하지 않아서 목소리가 앞으로 나와요. 이런 균형이 좋습니다.'),
  ('h', 4, 28, '신스 질감이 차갑지 않고 따뜻해서 새벽에 잘 어울려요.'),
  ('h', 5, 28, '가사가 과장되지 않은데 장면이 그려져요. 한 구절이 오래 남습니다.'),
  ('h', 6, 28, '후렴 들어올 때 드럼이 한 박자 밀리는 맛이 중독이에요.'),
  ('h', 7, 28, '하이햇이 건조해서 전체 공기가 맑게 들려요. 믹스가 단정합니다.'),
  ('h', 8, 28, '브릿지에서 보컬이 살짝 갈라지는 느낌이 오히려 좋아요.'),
  ('h', 9, 28, '코드 진행이 익숙한데 마지막 턴어라운드가 신선합니다.'),
  ('h', 10, 28, '저음이 과하게 부스팅되지 않아서 차 안에서도 편해요.'),
  ('h', 11, 28, '코러스가 본가수를 가리지 않아요. 레이어가 정갈합니다.'),
  ('h', 12, 28, '첫 소절부터 음색이 예뻐서 스킵을 못 했습니다.'),
  ('h', 13, 28, '리듬이 앞당겨져 있는데도 숨이 안 차요. 드라이브용으로 좋습니다.'),
  ('h', 14, 28, '스트링이 얇게 깔려서 발라드인데 답답하지 않아요.'),
  ('h', 15, 28, '훅이 짧고 강해서 한 번 들으면 흥얼거리게 됩니다.'),
  ('h', 16, 28, '공간계 리버브가 과하지 않아요. 보컬이 가깝게 들려서 좋습니다.'),
  ('h', 17, 28, '간주 기타 톤이 건조하고 예뻐요. 솔로가 곡을 방해하지 않습니다.'),
  ('h', 18, 28, '박자 사이에 숨 고르는 타이밍이 좋아서 라이브로도 듣고 싶어졌어요.'),
  ('h', 19, 28, '도입부 피아노가 단정해서 뒤쪽 빌드업이 더 크게 느껴집니다.'),
  ('h', 20, 28, '랩 플로우가 비트에 기대지 않고 자기 박자로 가요. 듣기가 편합니다.'),
  ('h', 21, 28, '후렴 화음이 두텁지 않은데 울림은 커요. 이런 편곡 좋아합니다.'),
  ('h', 22, 28, '새벽에 볼륨 낮춰 들으면 속삭이는 구간이 특히 좋아요.'),
  ('h', 23, 28, '킥이 둥글어서 헤드폰으로 오래 들어도 귀가 안 아픕니다.'),
  ('h', 24, 28, '가사 한 줄이 상황 설명을 다 해버려요. 과한 비유 없이 좋습니다.'),
  ('h', 25, 28, '프리코러스에서 템포감이 살짝 조여지는 게 재미있어요.'),
  ('h', 26, 28, '보컬 더블링이 얇아서 주선율이 또렷합니다. 믹스 취향에 맞아요.'),
  ('h', 27, 28, '끝부분으로 갈수록 악기 빠지면서 목소리만 남는 구성이 좋아요.'),
  ('m', 0, 28, '나쁘지 않은데 후렴이 한 박자 일찍 끝나면 더 좋았을 것 같아요.'),
  ('m', 1, 28, '보컬은 좋은데 신스가 조금만 뒤로 갔으면 합니다.'),
  ('m', 2, 28, '멜로디는 무난하고, 두 번째 벌스에서 조금 살아나요.'),
  ('m', 3, 28, '처음엔 평범하다 싶었는데 브릿지가 곡을 구해 줍니다.'),
  ('m', 4, 28, '편곡이 깔끔한 대신 기억에 남는 포인트가 약해요.'),
  ('m', 5, 28, '베이스라인은 좋은데 킥이 마른 편이라 그루브가 덜합니다.'),
  ('m', 6, 28, '가사는 괜찮은데 발음이 한두 군데 묻혀요.'),
  ('m', 7, 28, '후렴을 반복하는 구성은 익숙합니다. 나쁘진 않아요.'),
  ('m', 8, 28, '인트로가 길어서 하이라이트까지 가는 숨이 조금 깁니다.'),
  ('m', 9, 28, '코러스 화음이 예쁜데 본래 멜로디를 덮는 느낌이 있어요.'),
  ('m', 10, 28, '드럼 프로그래밍이 단정해서 완성도는 있습니다. 임팩트는 보통이에요.'),
  ('m', 11, 28, '새벽 감성으로 들으면 괜찮은데 낮에는 조금 심심합니다.'),
  ('m', 12, 28, '전주 기타 톤은 좋은데 벌스가 그 기대를 다 못 받아요.'),
  ('m', 13, 28, '보컬 음색은 매력 있는데 고음에서 힘이 빠져요.'),
  ('m', 14, 28, '후렴 가사가 직설적이라 호불호가 갈릴 것 같습니다. 저는 그냥 무난했어요.'),
  ('m', 15, 28, '믹스는 맑은데 다이내믹이 거의 없어서 한 템포로 흘러갑니다.'),
  ('m', 16, 28, '피처링 구간이 짧아서 존재감이 약해요. 본편은 들을 만합니다.'),
  ('m', 17, 28, '코드는 예쁜데 리듬이 예상 밖을 안 벗어나요.'),
  ('m', 18, 28, '사비 전에 브레이크가 있으면 더 살아날 곡 같아요.'),
  ('m', 19, 28, '전체적으로 정돈돼 있습니다. 플레이리스트 중간에 두기 좋아요.'),
  ('m', 20, 28, '랩 톤은 좋은데 벌스 길이에 비해 할 말이 조금 모자라요.'),
  ('m', 21, 28, '신스 패드로 분위기는 나는데 훅이 약합니다.'),
  ('m', 22, 28, '두 번째 들을 때 기타 리프가 귀에 들어왔어요. 첫인상은 평범했습니다.'),
  ('m', 23, 28, '발라드로 듣기엔 템포가 살짝 빨라서 감정이 덜 쌓여요.'),
  ('m', 24, 28, '코러스 멜로디는 좋은데 편곡이 한 겹 더 있었으면 합니다.'),
  ('m', 25, 28, '보컬 디렉션이 안정적이라 흠은 없는데 놀라움도 없습니다.'),
  ('m', 26, 28, '아웃트로가 급하게 끊겨서 여운이 짧아요. 곡 자체는 무난합니다.'),
  ('m', 27, 28, '저역이 정돈돼 있어서 카페 배경으로는 좋아요. 집중해서 듣기엔 보통입니다.'),
  ('l', 0, 24, '후렴이 앞에서 이미 다 나와 버려서 뒤로 갈수록 힘이 빠집니다.'),
  ('l', 1, 24, '보컬 튜닝이 과해서 음색이 플라스틱처럼 들려요.'),
  ('l', 2, 24, '베이스가 킥이랑 계속 부딪혀서 저음이 지저분합니다.'),
  ('l', 3, 24, '가사가 상황을 설명만 하고 지나가요. 여운이 없습니다.'),
  ('l', 4, 24, '신스가 너무 앞으로 나와서 목소리가 뒤로 밀려요.'),
  ('l', 5, 24, '멜로디가 익숙한 곡들의 조합처럼 들려서 새로움이 적어요.'),
  ('l', 6, 24, '드롭 구간이 기대보다 비어 있습니다. 빌드업만 길고 보상이 약해요.'),
  ('l', 7, 24, '템포가 애매해서 드라이브로 듣기에도, 쉬어 가기에도 안 맞았습니다.'),
  ('l', 8, 24, '코러스가 메인 보컬이랑 음량이 비슷해서 초점이 없어요.'),
  ('l', 9, 24, '브릿지에서 갑자기 키가 바뀌는데 감정이 안 따라갑니다.'),
  ('l', 10, 24, '믹스가 전체적으로 탁해서 이어폰으로 들으면 더 피로해요.'),
  ('l', 11, 24, '훅을 반복하는 횟수가 많아서 3분 안에 지칩니다.'),
  ('l', 12, 24, '랩 플로우가 비트랑 어긋나서 들으며 박자를 다시 찾게 돼요.'),
  ('l', 13, 24, '스트링이 감정을 대신 밀어 올려서 보컬이 할 일이 없어 보입니다.'),
  ('l', 14, 24, '전작의 색깔을 따라가는데 그 곡보다 디테일이 덜해요.'),
  ('l', 15, 24, '하이라이트 가사가 너무 설명적이라 몰입이 깨졌습니다.'),
  ('l', 16, 24, '공간계가 과해서 악기 위치가 안 보여요. 전체가 한 덩어리입니다.'),
  ('l', 17, 24, '인트로 네 마디가 곡의 전부처럼 느껴지고, 그 뒤가 같은 말의 반복이에요.'),
  ('l', 18, 24, '보컬 음역이 곡의 키랑 안 맞아서 고음이 억지로 들립니다.'),
  ('l', 19, 24, '리듬 기타가 코드를 다 채워 버려서 그루브가 없어요.'),
  ('l', 20, 24, '피처링이 곡의 결을 바꿔 놓아서 한 곡으로 안 들립니다.'),
  ('l', 21, 24, '페이드아웃이 아니라 그냥 악기만 줄어드는데 마무리가 허전해요.'),
  ('l', 22, 24, '기대했던 분위기랑 달라서 플레이리스트에는 안 넣을 것 같습니다.'),
  ('l', 23, 24, '사운드는 깨끗한 편인데 멜로디가 안 남아요. 한 번으로 충분했습니다.');

-- 슬롯마다 회원·평점·날짜를 결정적으로 고른다. 한 곡의 슬롯은 stride 7 이라 회원이 겹치지 않는다.
DROP TEMPORARY TABLE IF EXISTS tmp_demo_review_src;
CREATE TEMPORARY TABLE tmp_demo_review_src AS
SELECT user_id,
       track_id,
       tier,
       CASE profile
         WHEN 0 THEN ELT(1 + MOD(n, 10), 9,9,8,10,9,9,9,9,10,7)
         WHEN 1 THEN ELT(1 + MOD(n, 10), 10,7,5,8,8,7,9,6,8,10)
         WHEN 2 THEN ELT(1 + MOD(n, 10), 9,6,4,8,9,6,4,9,3,6)
         WHEN 3 THEN ELT(1 + MOD(n, 10), 4,6,5,7,6,5,2,7,3,6)
         WHEN 4 THEN ELT(1 + MOD(n, 20), 4,9,7,10,5,3,10,7,3,5,7,8,6,5,7,7,6,7,6,10)
         ELSE        ELT(1 + MOD(n, 20), 2,8,4,9,6,10,3,7,5,9,4,8,6,3,10,5,7,2,8,6)
       END AS rating,
       CASE
         WHEN momentum = 0 THEN
           CASE
             WHEN p < 28 THEN 0
             WHEN p < 50 THEN 1
             WHEN p < 58 THEN 2 + MOD(h, 5)
             WHEN p < 82 THEN 7 + MOD(h, 15)
             ELSE 22 + MOD(h, 24)
           END
         WHEN momentum = 1 THEN
           CASE
             WHEN p < 48 THEN 0
             WHEN p < 58 THEN 1
             WHEN p < 64 THEN 2 + MOD(h, 5)
             WHEN p < 80 THEN 7 + MOD(h, 15)
             ELSE 22 + MOD(h, 24)
           END
         WHEN momentum = 2 THEN
           CASE
             WHEN p < 16 THEN 0
             WHEN p < 42 THEN 1
             WHEN p < 52 THEN 2 + MOD(h, 5)
             WHEN p < 80 THEN 7 + MOD(h, 15)
             ELSE 22 + MOD(h, 24)
           END
         WHEN momentum = 3 THEN
           CASE
             WHEN p < 64 THEN 0
             WHEN p < 67 THEN 1
             WHEN p < 72 THEN 2 + MOD(h, 5)
             WHEN p < 80 THEN 7 + MOD(h, 15)
             ELSE 22 + MOD(h, 24)
           END
         ELSE
           CASE
             WHEN p < 12 THEN 0
             WHEN p < 20 THEN 1
             WHEN p < 38 THEN 2 + MOD(h, 5)
             WHEN p < 78 THEN 7 + MOD(h, 15)
             ELSE 22 + MOD(h, 24)
           END
       END AS day_offset,
       has_body
  FROM (
    SELECT u.user_id,
           t.track_id,
           t.tier,
           t.profile,
           t.momentum,
           s.n,
           MOD((s.n * 100 DIV t.target_n) + MOD(CRC32(t.track_id), 100), 100) AS p,
           CRC32(CONCAT('d', t.track_id, ':', s.n)) AS h,
           (MOD(CRC32(CONCAT('b', t.track_id, ':', u.user_id)), 100) < 65) AS has_body
      FROM tmp_demo_tracks t
      JOIN tmp_slots s ON s.n < t.target_n
      JOIN tmp_demo_users u
        ON u.uix = MOD(CRC32(t.track_id) + s.n * 7, 120)
  ) slot;

-- 같은 임시 테이블을 한 문장에서 두 번 열지 않으려고 날짜·본문은 다음 문장에서 붙인다.
DROP TEMPORARY TABLE IF EXISTS tmp_demo_review_rows;
CREATE TEMPORARY TABLE tmp_demo_review_rows AS
SELECT r.user_id,
       r.track_id,
       r.tier,
       r.rating,
       CASE WHEN r.has_body = 1 THEN b.body ELSE NULL END AS body,
       CASE
         WHEN r.day_offset = 0 THEN
           LEAST(
             TIMESTAMPADD(SECOND, MOD(CRC32(CONCAT('h', r.user_id, ':', r.track_id)), @day0_hi + 1), @today_start),
             @now_cap
           )
         ELSE
           TIMESTAMPADD(
             SECOND,
             MOD(CRC32(CONCAT('h', r.user_id, ':', r.track_id)), 86400),
             @today_start - INTERVAL r.day_offset DAY
           )
       END AS written_at
  FROM tmp_demo_review_src r
  LEFT JOIN tmp_demo_bodies b
    ON r.has_body = 1
   AND b.band = CASE WHEN r.rating >= 8 THEN 'h' WHEN r.rating >= 5 THEN 'm' ELSE 'l' END
   AND b.bix = MOD(CRC32(CONCAT('c', r.user_id, ':', r.track_id)), b.band_cnt);

ALTER TABLE tmp_demo_review_rows ADD UNIQUE KEY uq_tmp_demo_review (user_id, track_id);

INSERT INTO reviews (user_id, track_id, rating, body, created_at, updated_at)
SELECT user_id, track_id, rating, body, written_at, written_at
  FROM tmp_demo_review_rows;

-- 좋아요 후보는 reviews 를 읽는 문장과 분리해 담아 둔 뒤 INSERT 한다.
DROP TEMPORARY TABLE IF EXISTS tmp_demo_like_plan;
CREATE TEMPORARY TABLE tmp_demo_like_plan AS
SELECT r.review_id,
       r.user_id AS author_id,
       u.uix AS author_uix,
       r.created_at,
       CASE
         WHEN t.tier = 1 AND r.body IS NOT NULL THEN 2 + MOD(CRC32(r.review_id), 2)
         WHEN t.tier = 1 THEN IF(MOD(CRC32(r.review_id), 3) = 0, 1, 0)
         WHEN t.tier = 2 AND r.body IS NOT NULL THEN 1 + IF(MOD(CRC32(r.review_id), 3) = 0, 1, 0)
         WHEN t.tier = 2 THEN IF(MOD(CRC32(r.review_id), 7) = 0, 1, 0)
         WHEN r.body IS NOT NULL THEN IF(MOD(CRC32(r.review_id), 6) = 0, 1, 0)
         ELSE 0
       END AS like_n
  FROM reviews r
  JOIN tmp_demo_users u ON u.user_id = r.user_id
  JOIN tmp_demo_tracks t ON t.track_id = r.track_id;

DROP TEMPORARY TABLE IF EXISTS tmp_demo_likes;
CREATE TEMPORARY TABLE tmp_demo_likes AS
SELECT lu.user_id,
       p.review_id,
       CASE
         WHEN p.created_at >= @now_cap THEN p.created_at
         ELSE LEAST(
           p.created_at + INTERVAL (60 + MOD(CRC32(CONCAT(p.review_id, ':', s.n)), 43200)) SECOND,
           @now_cap
         )
       END AS liked_at
  FROM tmp_demo_like_plan p
  JOIN tmp_slots s ON s.n < p.like_n
  JOIN tmp_demo_users lu
    ON lu.uix = MOD(p.author_uix + 1 + s.n * 5 + MOD(CRC32(p.review_id), 17), 120)
   AND lu.user_id <> p.author_id;

INSERT INTO review_likes (user_id, review_id, created_at)
SELECT user_id, review_id, liked_at FROM tmp_demo_likes;

SET @demo_users = (SELECT COUNT(*) FROM users WHERE is_demo = TRUE);
SET @demo_unverified = (SELECT COUNT(*) FROM users WHERE is_demo = TRUE AND email_verified_at IS NULL);
SET @nick_dups = (
  SELECT COUNT(*) FROM (
    SELECT nickname FROM users GROUP BY nickname HAVING COUNT(*) > 1
  ) d
);
SET @real_users_after = (SELECT COUNT(*) FROM users WHERE is_demo = FALSE);
SET @real_reviews_after = (
  SELECT COUNT(*) FROM reviews r JOIN users u ON u.user_id = r.user_id WHERE u.is_demo = FALSE
);
SET @real_rating_sum_after = (
  SELECT COALESCE(SUM(r.rating), 0) FROM reviews r JOIN users u ON u.user_id = r.user_id WHERE u.is_demo = FALSE
);
SET @demo_reviews = (
  SELECT COUNT(*) FROM reviews r JOIN users u ON u.user_id = r.user_id WHERE u.is_demo = TRUE
);
SET @body_pct = (
  SELECT ROUND(100 * SUM(r.body IS NOT NULL) / COUNT(*), 1)
    FROM reviews r JOIN users u ON u.user_id = r.user_id WHERE u.is_demo = TRUE
);
SET @likes = (SELECT COUNT(*) FROM review_likes rl JOIN users u ON u.user_id = rl.user_id WHERE u.is_demo = TRUE);
SET @self_likes = (
  SELECT COUNT(*) FROM review_likes rl JOIN reviews r ON r.review_id = rl.review_id WHERE rl.user_id = r.user_id
);
SET @future = (SELECT COUNT(*) FROM reviews WHERE created_at > NOW());
SET @too_old = (
  SELECT COUNT(*) FROM reviews r JOIN users u ON u.user_id = r.user_id
   WHERE u.is_demo = TRUE AND r.created_at < @today_start - INTERVAL 45 DAY
);
SET @tier_bad = (
  SELECT COUNT(*) FROM (
    SELECT t.tier, COUNT(*) AS c
      FROM reviews r
      JOIN users u ON u.user_id = r.user_id AND u.is_demo = TRUE
      JOIN tmp_demo_tracks t ON t.track_id = r.track_id
     GROUP BY r.track_id, t.tier
    HAVING (t.tier = 1 AND (c < 22 OR c > 38))
        OR (t.tier = 2 AND (c < 10 OR c > 20))
        OR (t.tier = 3 AND (c < 3 OR c > 9))
  ) bad
);
SET @rating_bad = (
  SELECT COUNT(*) FROM reviews r JOIN users u ON u.user_id = r.user_id
   WHERE u.is_demo = TRUE AND (r.rating < 1 OR r.rating > 10)
);

SELECT @demo_users AS demo_users,
       @demo_unverified AS demo_unverified,
       @nick_dups AS nick_dups,
       @real_users_after AS real_users,
       @real_reviews_after AS real_reviews,
       @real_rating_sum_after AS real_rating_sum,
       @demo_reviews AS demo_reviews,
       @body_pct AS body_pct,
       @likes AS demo_likes,
       @self_likes AS self_likes,
       @future AS future_reviews,
       @too_old AS older_than_45d,
       @tier_bad AS tier_bad,
       @rating_bad AS rating_bad,
       @asof AS asof_kst,
       NOW() AS now_kst;

SELECT SUM(r.created_at >= @today_start) AS d0,
       SUM(r.created_at < @today_start AND r.created_at >= @today_start - INTERVAL 6 DAY) AS d1_6,
       SUM(r.created_at < @today_start - INTERVAL 6 DAY AND r.created_at >= @today_start - INTERVAL 21 DAY) AS d7_21,
       SUM(r.created_at < @today_start - INTERVAL 21 DAY AND r.created_at >= @today_start - INTERVAL 45 DAY) AS d22_45,
       COUNT(DISTINCT IF(r.created_at >= @today_start, r.track_id, NULL)) AS tracks_today
  FROM reviews r
  JOIN users u ON u.user_id = r.user_id
 WHERE u.is_demo = TRUE;

SELECT r.track_id, COUNT(*) AS demo_reviews, ROUND(AVG(r.rating), 2) AS demo_avg,
       COUNT(DISTINCT r.rating) AS distinct_ratings,
       SUM(r.body IS NOT NULL) AS with_body
  FROM reviews r
  JOIN users u ON u.user_id = r.user_id AND u.is_demo = TRUE
 WHERE r.track_id IN (4858, 2)
 GROUP BY r.track_id
 ORDER BY r.track_id;

-- 범위 밖이면 PK 중복으로 차트 집계 전에 멈춘다.
INSERT INTO tmp_seed_guard (n)
SELECT 1 FROM DUAL
 WHERE NOT (
       @demo_users = 120
   AND @demo_unverified = 0
   AND @nick_dups = 0
   AND @real_users_after = @real_users_before
   AND @real_reviews_after = @real_reviews_before
   AND @real_rating_sum_after = @real_rating_sum_before
   AND @demo_reviews BETWEEN 4500 AND 5800
   AND @body_pct BETWEEN 60 AND 70
   AND @likes BETWEEN 3000 AND 5500
   AND @self_likes = 0
   AND @future = 0
   AND @too_old = 0
   AND @tier_bad = 0
   AND @rating_bad = 0
 );

DROP TEMPORARY TABLE IF EXISTS tmp_demo_likes;
DROP TEMPORARY TABLE IF EXISTS tmp_demo_like_plan;
DROP TEMPORARY TABLE IF EXISTS tmp_demo_review_rows;
DROP TEMPORARY TABLE IF EXISTS tmp_demo_review_src;
DROP TEMPORARY TABLE IF EXISTS tmp_demo_bodies;
DROP TEMPORARY TABLE IF EXISTS tmp_demo_tracks;
DROP TEMPORARY TABLE IF EXISTS tmp_demo_users;
DROP TEMPORARY TABLE IF EXISTS tmp_slots;
DROP TEMPORARY TABLE IF EXISTS tmp_seed_guard;
