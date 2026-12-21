const { HttpError } = require("./core");

const RESEND_API_URL = "https://api.resend.com/emails";
const EMAIL_BASE_URL = "https://integrations.emergentagent.com";

const esc = (s) =>
  String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

async function sendEmail({ to, subject, html }) {
  const fromName = (process.env.EMAIL_FROM_NAME || "TAQVION HMS").trim();
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  const emailFrom = (process.env.EMAIL_FROM || "").trim();

  if (resendKey && emailFrom) {
    const resp = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: `${fromName} <${emailFrom}>`,
        to: [to],
        subject,
        html,
      }),
    });
    if (resp.status === 429) {
      throw new HttpError(503, "Email is temporarily unavailable");
    }
    if (!resp.ok) {
      throw new HttpError(502, "Failed to send email");
    }
    const data = await resp.json();
    return data.id;
  }

  const emergentKey = (process.env.EMERGENT_EMAIL_KEY || "").trim();
  if (emergentKey) {
    const resp = await fetch(`${EMAIL_BASE_URL}/api/v1/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Email-Key": emergentKey },
      body: JSON.stringify({ to: [to], subject, html, from_name: fromName }),
    });
    if (!resp.ok) {
      throw new HttpError(502, "Failed to send email");
    }
    const data = await resp.json();
    return data.id;
  }

  throw new HttpError(503, "Email delivery is not configured");
}

function otpHtml(name, code) {
  const fromName = (process.env.EMAIL_FROM_NAME || "TAQVION HMS").trim();
  return (
    `<table role="presentation" width="100%"><tr><td style="padding:24px;font-family:Arial,sans-serif;color:#0B1B3A">` +
    `<h2 style="margin:0 0 12px">TAQVION HMS sign-in code</h2>` +
    `<p>Hi ${esc(name)}, use this one-time code to finish signing in:</p>` +
    `<p style="font-size:28px;letter-spacing:6px;font-weight:bold">${esc(code)}</p>` +
    `<p>The code expires in 10 minutes. If you did not try to sign in, inform your hospital administrator.</p>` +
    `<p style="font-size:12px;color:#888">Sent by ${esc(fromName)}. Never share this code with anyone.</p>` +
    `</td></tr></table>`
  );
}

module.exports = { sendEmail, otpHtml };
