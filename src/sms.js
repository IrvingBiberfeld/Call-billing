import { config } from './config.js';
import { findClientByPhone } from './db.js';
import { isNorthAmerican } from './phone.js';

// Signup link with the caller's phone already filled in.
export function signupLink(coach, phone) {
  return `${config.publicUrl}/join/${coach.slug}${phone ? `?phone=${encodeURIComponent(phone)}` : ''}`;
}

export function lastText(db, coachId, phone) {
  return db.prepare('SELECT * FROM messages WHERE coach_id=? AND to_phone=? ORDER BY id DESC LIMIT 1').get(coachId, phone) || null;
}

async function send(ctx, to, body, kind) {
  const { db, coach } = ctx;
  if (!config.sms.enabled) throw new Error('Texting is turned off (SMS_ENABLED).');
  if (!ctx.twilio) throw new Error('Twilio is not set up yet.');
  if (!isNorthAmerican(to)) throw new Error('Only US and Canada numbers can be texted.');
  const params = { to, body };
  if (config.sms.messagingServiceSid) params.messagingServiceSid = config.sms.messagingServiceSid;
  else params.from = coach.business_number;
  try {
    const msg = await ctx.twilio.messages.create(params);
    db.prepare(`INSERT INTO messages (coach_id, to_phone, kind, body, status, twilio_sid) VALUES (?,?,?,?, 'sent', ?)`).run(coach.id, to, kind, body, msg.sid);
    return msg;
  } catch (err) {
    db.prepare(`INSERT INTO messages (coach_id, to_phone, kind, body, status, error) VALUES (?,?,?,?, 'failed', ?)`).run(coach.id, to, kind, body, err.message);
    throw err;
  }
}

export function signupText(coach, phone) {
  return `Thanks for calling ${coach.name}. To set up billing for your sessions, please sign up here (takes a minute): ${signupLink(coach, phone)} Reply STOP to opt out.`;
}

export function portalText(coach, client) {
  return `Hi ${client.name.split(' ')[0]}, here is your personal link for sessions with ${coach.name}, to add or update your card and see receipts: ${config.publicUrl}/portal/${client.portal_token} Reply STOP to opt out.`;
}

// After a new caller hangs up: text the signup link once. Never throws, never delays the call.
export async function textNewCaller(ctx, phone) {
  try {
    if (!config.sms.enabled || !ctx.twilio || !phone || !isNorthAmerican(phone)) return null;
    if (findClientByPhone(ctx.db, ctx.coach.id, phone)) return null;
    const prior = lastText(ctx.db, ctx.coach.id, phone);
    if (prior && prior.status === 'sent') return null; // automatic text only once; the dashboard can resend
    return await send(ctx, phone, signupText(ctx.coach, phone), 'signup_link');
  } catch (err) {
    console.error('Signup text failed:', phone, err.message);
    return null;
  }
}

// Dashboard buttons.
export const resendSignupLink = (ctx, phone) => send(ctx, phone, signupText(ctx.coach, phone), 'manual');
export const sendPortalLink = (ctx, client) => send(ctx, client.phone, portalText(ctx.coach, client), 'manual');
