import { pool } from './pool.js';

// 수신 주소 평문은 남기지 않는다. 이력은 INSERT 만 한다.
export async function insertEmailDelivery({ userId, purpose, recipientMasked, providerMessageId, status, errorCode }) {
  await pool.query(
    `INSERT INTO email_deliveries
       (user_id, purpose, recipient_masked, provider_message_id, status, error_code)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, purpose, recipientMasked, providerMessageId ?? null, status, errorCode ?? null],
  );
}
