-- =====================================================================
-- 05_auth.sql — 이메일 인증·비밀번호 재설정
-- 코드 평문은 저장하지 않는다. api 는 이 프로시저를 CALL 만 한다.
--   발급: 같은 사용자·목적의 이전 코드를 무효화하고, 60초 쿨다운·시간당 상한을 건다.
--   소비: 행을 잠근 뒤 만료·시도 횟수·HMAC 을 확인하고 성공 시 consumed_at 을 찍는다.
-- HMAC 비교는 64자를 모두 비트 XOR(^) 해서 앞에서 끊지 않는다. XOR 키워드는 논리 연산이라 쓸 수 없다.
-- 비밀번호 변경 시각은 트리거가 올리므로, 앱이 빼먹어도 이전 JWT 는 거절된다.
-- 프로시저를 다시 만들면 EXECUTE 가 사라지므로 이 파일 끝에서 다시 준다.
-- =====================================================================
USE arirang;

DELIMITER $$

DROP TRIGGER IF EXISTS trg_users_bu_password_changed $$
CREATE TRIGGER trg_users_bu_password_changed
BEFORE UPDATE ON users
FOR EACH ROW
BEGIN
  -- 해시가 바뀔 때만 세션 기준 시각을 올린다. 닉네임·인증 시각 변경으로는 로그아웃되지 않는다.
  IF NOT (NEW.password_hash <=> OLD.password_hash) THEN
    SET NEW.password_changed_at = CURRENT_TIMESTAMP(3);
  END IF;
END $$

-- sp_issue_email_code(사용자, 목적, HMAC hex, 요청 IP)
--   결과 행: status(issued|cooldown|rate_limited|not_found), retry_after_sec, email_code_id
--   상한은 이 프로시저가 지킨다. 목적별 이메일 5통/시간, IP 20통/시간, 재발송 60초, 유효 10분.
DROP PROCEDURE IF EXISTS sp_issue_email_code $$
CREATE PROCEDURE sp_issue_email_code(
  IN p_user_id    BIGINT UNSIGNED,
  IN p_purpose    VARCHAR(32),
  IN p_code_hash  CHAR(64),
  IN p_request_ip VARCHAR(45)
)
MODIFIES SQL DATA
SQL SECURITY DEFINER
COMMENT '이메일 코드를 발급하고 같은 목적의 이전 코드를 무효화한다'
proc: BEGIN
  DECLARE v_user_id BIGINT UNSIGNED DEFAULT NULL;
  DECLARE v_missing TINYINT DEFAULT 0;
  DECLARE v_last    DATETIME(3) DEFAULT NULL;
  DECLARE v_recent  INT DEFAULT 0;
  DECLARE v_ip_recent INT DEFAULT 0;
  DECLARE v_wait    INT DEFAULT 0;

  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_missing = 1;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  IF p_purpose NOT IN ('signup', 'password_reset') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'purpose 가 올바르지 않습니다';
  END IF;
  IF p_code_hash IS NULL OR CHAR_LENGTH(p_code_hash) <> 64 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'code_hash 형식이 올바르지 않습니다';
  END IF;

  START TRANSACTION;

  -- 같은 사용자의 동시 발급을 한 줄로 세운다.
  SET v_missing = 0;
  SELECT user_id INTO v_user_id
    FROM users
   WHERE user_id = p_user_id
     FOR UPDATE;

  IF v_missing = 1 OR v_user_id IS NULL THEN
    ROLLBACK;
    SELECT 'not_found' AS status, 0 AS retry_after_sec, NULL AS email_code_id;
    LEAVE proc;
  END IF;

  SELECT MAX(created_at) INTO v_last
    FROM email_codes
   WHERE user_id = p_user_id AND purpose = p_purpose;

  SELECT COUNT(*) INTO v_recent
    FROM email_codes
   WHERE user_id = p_user_id
     AND purpose = p_purpose
     AND created_at > NOW(3) - INTERVAL 1 HOUR;

  IF v_last IS NOT NULL AND v_last > NOW(3) - INTERVAL 60 SECOND THEN
    SET v_wait = GREATEST(1, 60 - TIMESTAMPDIFF(SECOND, v_last, NOW(3)));
    COMMIT;
    SELECT 'cooldown' AS status, v_wait AS retry_after_sec, NULL AS email_code_id;
    LEAVE proc;
  END IF;

  IF v_recent >= 5 THEN
    COMMIT;
    SELECT 'rate_limited' AS status, 3600 AS retry_after_sec, NULL AS email_code_id;
    LEAVE proc;
  END IF;

  IF p_request_ip IS NOT NULL AND p_request_ip <> '' THEN
    SELECT COUNT(*) INTO v_ip_recent
      FROM email_codes
     WHERE request_ip = p_request_ip
       AND created_at > NOW(3) - INTERVAL 1 HOUR;
    IF v_ip_recent >= 20 THEN
      COMMIT;
      SELECT 'rate_limited' AS status, 3600 AS retry_after_sec, NULL AS email_code_id;
      LEAVE proc;
    END IF;
  END IF;

  UPDATE email_codes
     SET consumed_at = NOW(3)
   WHERE user_id = p_user_id
     AND purpose = p_purpose
     AND consumed_at IS NULL;

  INSERT INTO email_codes (user_id, purpose, code_hash, expires_at, request_ip)
  VALUES (
    p_user_id,
    p_purpose,
    p_code_hash,
    NOW(3) + INTERVAL 600 SECOND,
    NULLIF(p_request_ip, '')
  );

  COMMIT;
  SELECT 'issued' AS status, 60 AS retry_after_sec, LAST_INSERT_ID() AS email_code_id;
END $$

-- sp_consume_email_code(사용자, 목적, HMAC hex)
--   결과 행: status(ok|mismatch|expired|too_many_attempts|not_found), attempts_left
--   틀린 시도는 한 트랜잭션에서 1 씩 올리고 5 가 되면 그 코드는 더 받지 않는다.
DROP PROCEDURE IF EXISTS sp_consume_email_code $$
CREATE PROCEDURE sp_consume_email_code(
  IN p_user_id   BIGINT UNSIGNED,
  IN p_purpose   VARCHAR(32),
  IN p_code_hash CHAR(64)
)
MODIFIES SQL DATA
SQL SECURITY DEFINER
COMMENT '이메일 코드를 잠그고 만료·횟수·HMAC 을 확인한 뒤 소비한다'
proc: BEGIN
  DECLARE v_id       BIGINT UNSIGNED DEFAULT NULL;
  DECLARE v_hash     CHAR(64) DEFAULT NULL;
  DECLARE v_attempts TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_expires  DATETIME(3) DEFAULT NULL;
  DECLARE v_diff     INT DEFAULT 0;
  DECLARE v_i        INT DEFAULT 1;
  DECLARE v_left     TINYINT DEFAULT 0;

  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_id = NULL;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  IF p_purpose NOT IN ('signup', 'password_reset') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'purpose 가 올바르지 않습니다';
  END IF;

  START TRANSACTION;

  SELECT email_code_id, code_hash, attempts, expires_at
    INTO v_id, v_hash, v_attempts, v_expires
    FROM email_codes
   WHERE user_id = p_user_id
     AND purpose = p_purpose
     AND consumed_at IS NULL
   ORDER BY email_code_id DESC
   LIMIT 1
     FOR UPDATE;

  IF v_id IS NULL THEN
    ROLLBACK;
    SELECT 'not_found' AS status, 0 AS attempts_left;
    LEAVE proc;
  END IF;

  IF v_expires <= NOW(3) THEN
    UPDATE email_codes SET consumed_at = NOW(3) WHERE email_code_id = v_id;
    COMMIT;
    SELECT 'expired' AS status, 0 AS attempts_left;
    LEAVE proc;
  END IF;

  IF v_attempts >= 5 THEN
    COMMIT;
    SELECT 'too_many_attempts' AS status, 0 AS attempts_left;
    LEAVE proc;
  END IF;

  -- 길이가 달라도 64번을 돈다. XOR 키워드는 0이 아닌 값끼리 항상 0이라 비트 XOR(^)을 쓴다.
  SET v_diff = 0;
  SET v_i = 1;
  IF v_hash IS NULL OR CHAR_LENGTH(v_hash) <> 64 OR p_code_hash IS NULL OR CHAR_LENGTH(p_code_hash) <> 64 THEN
    SET v_diff = 1;
  END IF;
  WHILE v_i <= 64 DO
    SET v_diff = v_diff + (
      ASCII(SUBSTRING(LPAD(IFNULL(v_hash, ''), 64, '0'), v_i, 1))
      ^
      ASCII(SUBSTRING(LPAD(IFNULL(p_code_hash, ''), 64, '0'), v_i, 1))
    );
    SET v_i = v_i + 1;
  END WHILE;

  IF v_diff <> 0 THEN
    UPDATE email_codes
       SET attempts = attempts + 1
     WHERE email_code_id = v_id;
    SET v_left = 5 - (v_attempts + 1);
    COMMIT;
    IF v_left <= 0 THEN
      SELECT 'too_many_attempts' AS status, 0 AS attempts_left;
    ELSE
      SELECT 'mismatch' AS status, v_left AS attempts_left;
    END IF;
    LEAVE proc;
  END IF;

  UPDATE email_codes SET consumed_at = NOW(3) WHERE email_code_id = v_id;
  COMMIT;
  SELECT 'ok' AS status, 0 AS attempts_left;
END $$

DELIMITER ;

-- 프로시저 DROP 으로 사라진 EXECUTE 를 되돌린다. 코드 테이블 DML 은 주지 않는다.
GRANT EXECUTE ON PROCEDURE arirang.sp_issue_email_code   TO 'arirang_api'@'%';
GRANT EXECUTE ON PROCEDURE arirang.sp_consume_email_code TO 'arirang_api'@'%';
