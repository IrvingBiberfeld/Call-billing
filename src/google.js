import crypto from 'node:crypto';
import { config } from './config.js';

// Google Calendar over plain HTTPS (no SDK). The coach signs in once; we keep a refresh token, encrypted.
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.freebusy'];
const API = 'https://www.googleapis.com/calendar/v3';
export const redirectUri = () => `${config.publicUrl}/admin/google/callback`;

const key = () => crypto.createHash('sha256').update(`${config.sessionSecret}:google`).digest();
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
function decrypt(blob) {
  const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export function authUrl(state) {
  const p = new URLSearchParams({
    client_id: config.google.clientId, redirect_uri: redirectUri(), response_type: 'code', scope: SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

const http = (ctx) => ctx.http || fetch;

async function tokenRequest(ctx, params) {
  const res = await http(ctx)('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.google.clientId, client_secret: config.google.clientSecret, ...params }).toString(),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google sign-in error: ${json.error_description || json.error || res.status}`);
  return json;
}

export async function connect(ctx, code) {
  const t = await tokenRequest(ctx, { code, redirect_uri: redirectUri(), grant_type: 'authorization_code' });
  if (!t.refresh_token) throw new Error('Google did not return a long-lived token. Remove the app at myaccount.google.com/permissions and connect again.');
  let email = null;
  try { email = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString()).email; } catch { /* optional */ }
  ctx.db.prepare(`INSERT INTO google_accounts (coach_id, email, refresh_token_enc, access_token, access_expires_at) VALUES (?,?,?,?,?)
    ON CONFLICT (coach_id) DO UPDATE SET email=excluded.email, refresh_token_enc=excluded.refresh_token_enc, access_token=excluded.access_token,
    access_expires_at=excluded.access_expires_at, connected_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
    .run(ctx.coach.id, email, encrypt(t.refresh_token), t.access_token, Date.now() + (t.expires_in - 60) * 1000);
  return email;
}

export function account(ctx) {
  return ctx.db.prepare('SELECT * FROM google_accounts WHERE coach_id=?').get(ctx.coach.id) || null;
}

export function disconnect(ctx) {
  ctx.db.prepare('DELETE FROM google_accounts WHERE coach_id=?').run(ctx.coach.id);
}

async function accessToken(ctx) {
  const acc = account(ctx);
  if (!acc) return null;
  if (acc.access_token && acc.access_expires_at > Date.now()) return acc.access_token;
  const t = await tokenRequest(ctx, { refresh_token: decrypt(acc.refresh_token_enc), grant_type: 'refresh_token' });
  ctx.db.prepare('UPDATE google_accounts SET access_token=?, access_expires_at=? WHERE coach_id=?').run(t.access_token, Date.now() + (t.expires_in - 60) * 1000, ctx.coach.id);
  return t.access_token;
}

async function api(ctx, method, path, body) {
  const token = await accessToken(ctx);
  if (!token) return null;
  const res = await http(ctx)(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return {};
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Calendar error ${res.status}: ${json.error?.message || ''}`);
  return json;
}

// Busy times on her calendar between two moments: [{start, end}] (ISO). Cached briefly.
const cache = new Map();
export async function busyTimes(ctx, timeMin, timeMax) {
  const acc = account(ctx);
  if (!acc) return [];
  const k = `${ctx.coach.id}|${timeMin}|${timeMax}`;
  const hit = cache.get(k);
  if (hit && hit.at > Date.now() - 60_000) return hit.busy;
  const out = await api(ctx, 'POST', '/freeBusy', { timeMin, timeMax, items: [{ id: acc.calendar_id }] });
  const busy = out?.calendars?.[acc.calendar_id]?.busy || [];
  cache.set(k, { at: Date.now(), busy });
  return busy;
}
export const clearBusyCache = () => cache.clear();

export async function addEvent(ctx, { summary, description, start, end, eventId }) {
  const acc = account(ctx);
  if (!acc) return null;
  clearBusyCache();
  const ev = await api(ctx, 'POST', `/calendars/${encodeURIComponent(acc.calendar_id)}/events`, {
    id: eventId, summary, description, start: { dateTime: start }, end: { dateTime: end },
    reminders: { useDefault: true },
  });
  return ev?.id || null;
}

export async function removeEvent(ctx, eventId) {
  const acc = account(ctx);
  if (!acc || !eventId) return;
  clearBusyCache();
  await api(ctx, 'DELETE', `/calendars/${encodeURIComponent(acc.calendar_id)}/events/${encodeURIComponent(eventId)}`);
}
