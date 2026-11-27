-- =====================================================================
-- 02_triggers.sql — 통계·이력 유지 트리거
-- track_stats 와 review_audit, reviews.like_count 는 앱이 아니라 이 트리거들이 갱신한다.
-- 규칙(AGENTS 5-4): 한 UPDATE의 SET 안에서 방금 갱신한 컬럼을 참조하지 않는다.
--   MySQL은 SET을 왼쪽부터 평가해 앞에서 바뀐 값을 뒤에서 보게 되므로, 평균은 별도 UPDATE로 계산한다.
-- RDS 주의: 바이너리 로그가 켜져 있으면 파라미터 그룹에서 log_bin_trust_function_creators=1 이 필요하다.
-- =====================================================================
USE arirang;

DELIMITER $$

-- 곡이 생기면 0건짜리 통계 행을 만든다(곡 상세 조회가 항상 통계 행을 찾도록)
DROP TRIGGER IF EXISTS trg_tracks_after_insert $$
CREATE TRIGGER trg_tracks_after_insert
AFTER INSERT ON tracks
FOR EACH ROW
BEGIN
  INSERT INTO track_stats (track_id) VALUES (NEW.track_id);
END $$

-- 리뷰 등록: 건수·합계 증가 후 평균 재계산
DROP TRIGGER IF EXISTS trg_reviews_after_insert $$
CREATE TRIGGER trg_reviews_after_insert
AFTER INSERT ON reviews
FOR EACH ROW
BEGIN
  -- 통계 행이 없더라도(트리거 생성 전 곡) 안전하게 만든다
  INSERT INTO track_stats (track_id, review_count, rating_sum)
  VALUES (NEW.track_id, 1, NEW.rating)
  ON DUPLICATE KEY UPDATE
    review_count = review_count + 1,
    rating_sum   = rating_sum + NEW.rating;

  UPDATE track_stats
     SET avg_rating = ROUND(rating_sum / review_count, 2)
   WHERE track_id = NEW.track_id;
END $$

-- 리뷰 수정 전: 작성자·대상 곡 변경 금지, 실제 내용이 바뀐 경우에만 updated_at 갱신
DROP TRIGGER IF EXISTS trg_reviews_before_update $$
CREATE TRIGGER trg_reviews_before_update
BEFORE UPDATE ON reviews
FOR EACH ROW
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.track_id <> OLD.track_id THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'reviews.user_id, track_id 는 변경할 수 없습니다';
  END IF;

  -- 좋아요 수만 바뀐 UPDATE는 '수정'이 아니다.
  -- 본문 비교는 utf8mb4_bin 으로 해서 대소문자만 고친 수정도 변경으로 본다(기본 콜레이션은 대소문자 무시).
  IF NOT (NEW.rating <=> OLD.rating
          AND NEW.body COLLATE utf8mb4_bin <=> OLD.body COLLATE utf8mb4_bin) THEN
    SET NEW.updated_at = CURRENT_TIMESTAMP;
  END IF;
END $$

-- 리뷰 수정 후: 평점이 바뀌면 통계 보정, 평점/본문이 바뀌면 이력 기록
DROP TRIGGER IF EXISTS trg_reviews_after_update $$
CREATE TRIGGER trg_reviews_after_update
AFTER UPDATE ON reviews
FOR EACH ROW
BEGIN
  IF NEW.rating <> OLD.rating THEN
    UPDATE track_stats
       SET rating_sum = rating_sum - OLD.rating + NEW.rating
     WHERE track_id = NEW.track_id;

    UPDATE track_stats
       SET avg_rating = IF(review_count = 0, NULL, ROUND(rating_sum / review_count, 2))
     WHERE track_id = NEW.track_id;
  END IF;

  IF NOT (NEW.rating <=> OLD.rating
          AND NEW.body COLLATE utf8mb4_bin <=> OLD.body COLLATE utf8mb4_bin) THEN
    INSERT INTO review_audit
      (review_id, user_id, track_id, action, old_rating, new_rating, old_body, new_body, db_user)
    VALUES
      (OLD.review_id, OLD.user_id, OLD.track_id, 'UPDATE', OLD.rating, NEW.rating, OLD.body, NEW.body, USER());
  END IF;
END $$

-- 리뷰 삭제 후: 건수·합계 감소, 평균 재계산(0건이면 NULL), 이력 기록
DROP TRIGGER IF EXISTS trg_reviews_after_delete $$
CREATE TRIGGER trg_reviews_after_delete
AFTER DELETE ON reviews
FOR EACH ROW
BEGIN
  UPDATE track_stats
     SET review_count = review_count - 1,
         rating_sum   = rating_sum - OLD.rating
   WHERE track_id = OLD.track_id;

  UPDATE track_stats
     SET avg_rating = IF(review_count = 0, NULL, ROUND(rating_sum / review_count, 2))
   WHERE track_id = OLD.track_id;

  INSERT INTO review_audit
    (review_id, user_id, track_id, action, old_rating, new_rating, old_body, new_body, db_user)
  VALUES
    (OLD.review_id, OLD.user_id, OLD.track_id, 'DELETE', OLD.rating, NULL, OLD.body, NULL, USER());
END $$

-- 좋아요 전: 본인 리뷰에는 좋아요 금지(CHECK는 다른 테이블을 볼 수 없어 트리거로 검사)
DROP TRIGGER IF EXISTS trg_review_likes_before_insert $$
CREATE TRIGGER trg_review_likes_before_insert
BEFORE INSERT ON review_likes
FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM reviews WHERE review_id = NEW.review_id AND user_id = NEW.user_id) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = '본인 리뷰에는 좋아요를 누를 수 없습니다';
  END IF;
END $$

-- 좋아요 추가/취소 시 reviews.like_count 유지(도움순 정렬용)
DROP TRIGGER IF EXISTS trg_review_likes_after_insert $$
CREATE TRIGGER trg_review_likes_after_insert
AFTER INSERT ON review_likes
FOR EACH ROW
BEGIN
  UPDATE reviews SET like_count = like_count + 1 WHERE review_id = NEW.review_id;
END $$

-- 리뷰 삭제로 FK CASCADE 된 좋아요에는 실행되지 않는다(리뷰가 이미 없으므로 문제없음)
DROP TRIGGER IF EXISTS trg_review_likes_after_delete $$
CREATE TRIGGER trg_review_likes_after_delete
AFTER DELETE ON review_likes
FOR EACH ROW
BEGIN
  UPDATE reviews SET like_count = like_count - 1 WHERE review_id = OLD.review_id;
END $$

DELIMITER ;
