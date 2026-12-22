/**
 * Outbound email notification service.
 * Uses Resend HTTP API when RESEND_API_KEY is configured; otherwise logs a
 * structured fallback message so local development works without SMTP setup.
 */

export interface ApprovalEmailInput {
  to: string;
  displayName: string;
}

export interface EmailSendResult {
  delivered: boolean;
  provider: 'resend' | 'console-fallback';
  messageId?: string;
}

export async function sendAccountApprovedEmail(input: ApprovalEmailInput): Promise<EmailSendResult> {
  const subject = 'บัญชี STOCKFLOW ของคุณได้รับการอนุมัติแล้ว';
  const text = `สวัสดีคุณ ${input.displayName}\n\nบัญชีได้รับการอนุมัติและสามารถเข้าใช้งานระบบได้แล้ว\n\nSTOCKFLOW`;
  const html = `<p>สวัสดีคุณ <strong>${escapeHtml(input.displayName)}</strong></p><p>บัญชีได้รับการอนุมัติและสามารถเข้าใช้งานระบบได้แล้ว</p><p>— STOCKFLOW</p>`;

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim() || 'STOCKFLOW <no-reply@stockflow.local>';

  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        JSON.stringify({
          event: 'email.account_approved.unconfigured',
          message: 'RESEND_API_KEY is not set; approval email was not sent',
          timestamp: new Date().toISOString(),
        }),
      );
      return { delivered: false, provider: 'console-fallback' };
    }
    console.info(
      JSON.stringify({
        event: 'email.account_approved.dev_fallback',
        to: input.to,
        from,
        subject,
        text,
        timestamp: new Date().toISOString(),
      }),
    );
    return { delivered: true, provider: 'console-fallback' };
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject,
      text,
      html,
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Email provider error (${res.status}): ${detail}`);
  }

  const data = (await res.json().catch(() => ({}))) as { id?: string };
  console.info(
    JSON.stringify({
      event: 'email.account_approved.sent',
      to: input.to,
      messageId: data.id,
      timestamp: new Date().toISOString(),
    }),
  );
  return { delivered: true, provider: 'resend', messageId: data.id };
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
