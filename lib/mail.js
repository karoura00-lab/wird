// إرسال إيميلات التطبيق (استرجاع الباسورد). مزوّد واحد شغال، والباقي بديل.
// مفيش مزوّد مظبوط → مفيش إرسال، واللينك بيتسلم من صفحة الأدمن بدل الإيميل.
const FROM = process.env.MAIL_FROM || 'وِرد <onboarding@resend.dev>';

export function mailProvider() {
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.BREVO_API_KEY) return 'brevo';
  return null;
}

export const mailReady = () => !!mailProvider();

export async function sendMail({ to, subject, text, html }) {
  const provider = mailProvider();
  if (!provider) return { ok: false, reason: 'no-provider' };
  try {
    if (provider === 'resend') {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: FROM, to: [to], subject, text, html }),
      });
      if (!r.ok) return { ok: false, reason: `resend-${r.status}` };
      return { ok: true, provider };
    }
    // Brevo: المرسل لازم يكون إيميل متأكد عندهم
    const senderEmail = process.env.MAIL_FROM_EMAIL || 'no-reply@wird.app';
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: 'وِرد' },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    });
    if (!r.ok) return { ok: false, reason: `brevo-${r.status}` };
    return { ok: true, provider };
  } catch (e) {
    return { ok: false, reason: 'network' };
  }
}
