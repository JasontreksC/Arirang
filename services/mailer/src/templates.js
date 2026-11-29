// 템플릿은 이 파일에만 있다. 호출자가 HTML 을 넘기면 라우트에서 거절한다.
// 메일 클라이언트용이라 표·인라인 스타일만 쓴다. 화면 톤(어두운 바탕, 굵은 글자, 짧은 문장)을 따른다.

const SHELL_HEAD = `<!DOCTYPE html><html lang="ko"><body style="margin:0;padding:0;background:#09080d;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#09080d;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#14131c;border:1px solid rgba(255,255,255,0.12);border-radius:22px;">
<tr><td style="padding:28px 24px 24px;font-family:Arial,sans-serif;color:#f6f3ee;">
<p style="margin:0 0 18px;font-size:13px;font-weight:800;letter-spacing:0.14em;color:#ff9aab;">ARIRANG</p>`;

const SHELL_TAIL = `</td></tr></table></td></tr></table></body></html>`;

function codeBlock(code) {
  return `<p style="margin:18px 0;font-size:36px;font-weight:800;letter-spacing:0.28em;color:#f6f3ee;">${code}</p>
<p style="margin:0;font-size:14px;line-height:1.5;color:#c4becc;">10분 안에 입력해 주세요.</p>`;
}

const TEMPLATES = {
  signup_verify: {
    subject: 'Arirang 인증 코드',
    text: (code) => `Arirang\n인증 코드 ${code}\n10분 안에 입력해 주세요.`,
    html: (code) => `${SHELL_HEAD}
<h1 style="margin:0;font-size:28px;line-height:1.2;font-weight:800;">이메일 인증</h1>
${codeBlock(code)}
${SHELL_TAIL}`,
  },
  password_reset: {
    subject: 'Arirang 비밀번호 재설정',
    text: (code) => `Arirang\n비밀번호 재설정 코드 ${code}\n10분 안에 입력해 주세요.`,
    html: (code) => `${SHELL_HEAD}
<h1 style="margin:0;font-size:28px;line-height:1.2;font-weight:800;">비밀번호 재설정</h1>
${codeBlock(code)}
${SHELL_TAIL}`,
  },
};

export function renderTemplate(id, code) {
  const template = TEMPLATES[id];
  if (!template) return null;
  return {
    subject: template.subject,
    text: template.text(code),
    html: template.html(code),
  };
}
