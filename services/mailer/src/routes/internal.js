import { Router } from 'express';
import { z } from 'zod';
import { requireInternalToken } from '../middleware/internalAuth.js';
import { renderTemplate } from '../templates.js';
import { sendWithResend } from '../resend.js';

// 템플릿 id 와 변수만 받는다. html·subject 가 오면 strictObject 가 거절한다.
const sendSchema = z.strictObject({
  template: z.enum(['signup_verify', 'password_reset']),
  to: z.email().max(255),
  variables: z.strictObject({
    code: z.string().regex(/^\d{6}$/),
  }),
});

export const internalRouter = Router();
internalRouter.use(requireInternalToken);

internalRouter.post('/send', async (req, res) => {
  const parsed = sendSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_failed', message: '요청 값이 올바르지 않습니다.' });
  }
  const { template, to, variables } = parsed.data;
  const rendered = renderTemplate(template, variables.code);
  if (!rendered) {
    return res.status(400).json({ error: 'validation_failed', message: '요청 값이 올바르지 않습니다.' });
  }
  const result = await sendWithResend({ to, ...rendered });
  if (result.ok) {
    return res.json({ status: result.status, messageId: result.messageId });
  }
  const status = result.error === 'rate_limited' ? 429 : result.error === 'rejected' ? 400 : 502;
  return res.status(status).json({ error: result.error });
});
