import nodemailer from 'nodemailer';
import { config } from './config.js';

// Sends email through Resend (if RESEND_API_KEY is set) or any SMTP server (e.g. Gmail).
// With neither set, emails are printed to the log instead (handy while testing).
let transport;
export const sentLog = []; // last emails, for tests and the Setup page

export async function sendEmail({ to, subject, text, html }) {
  const msg = { from: config.email.from, to, subject, text, html, replyTo: config.email.replyTo || undefined };
  sentLog.unshift({ to, subject, at: new Date().toISOString() });
  sentLog.length = Math.min(sentLog.length, 50);
  if (!to) return { skipped: 'no recipient' };

  if (config.email.resendApiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.email.resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: msg.from, to: [to], subject, text, html, reply_to: msg.replyTo }),
    });
    if (!res.ok) throw new Error(`Resend error ${res.status}: ${await res.text()}`);
    return res.json();
  }
  if (config.email.smtpHost) {
    transport ||= nodemailer.createTransport({
      host: config.email.smtpHost,
      port: config.email.smtpPort,
      secure: config.email.smtpPort === 465,
      auth: config.email.smtpUser ? { user: config.email.smtpUser, pass: config.email.smtpPass } : undefined,
    });
    return transport.sendMail(msg);
  }
  console.log(`[email not configured] To: ${to} | ${subject}\n${text}\n`);
  return { logged: true };
}

// Never let an email problem break billing or a phone call.
export async function trySendEmail(args) {
  try {
    return await sendEmail(args);
  } catch (err) {
    console.error('Email failed:', args.to, args.subject, err.message);
    return { error: err.message };
  }
}
