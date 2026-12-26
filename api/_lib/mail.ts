import { env } from './env.js';
import { log } from './log.js';
import { HttpError } from './http.js';
export async function sendMail(to: string, subject: string, html: string) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to, subject, html }),
  });
  if (!r.ok) { log('error', 'mail_failed', { status: r.status, reason: (await r.text()).slice(0, 300) }); throw new HttpError(502, 'mail_failed'); } // never swallow a failed send
}
const shell = (body: string) => `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">${body}<p style="color:#6a6f75;font-size:13px">If this wasn’t you, reset your password right away.</p></div>`;
export const otpMail = (code: string, why: string) => shell(`<h2>Your Zenvora code</h2><p>${why}</p><p style="font-size:32px;letter-spacing:6px;font-weight:700">${code}</p><p>It expires in 10 minutes. Never share it with anyone.</p>`);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const alertMail = (title: string, text: string) => shell(`<h2>${esc(title)}</h2><p>${esc(text)}</p>`);
