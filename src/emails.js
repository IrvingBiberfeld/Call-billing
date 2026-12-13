import { html, raw } from './html.js';
import { money } from './pricing.js';
import { fmtDateTime, fmtSlot } from './time.js';
import { formatPhone } from './phone.js';
import { config } from './config.js';

const portalUrl = (client) => `${config.publicUrl}/portal/${client.portal_token}`;

const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// Email-safe layout: tables and inline styles only. Plum header with the coach's name, white card on blush.
function wrap(coach, { title, body }) {
  return html`<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f5fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5fa"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e6e8f0;border-radius:14px;overflow:hidden">
<tr><td style="background:#1c1830;padding:26px 28px 22px;border-bottom:5px solid #d6336c">
<div style="font:14px ${raw(FONT)};color:#cfcae0">${coach.name}</div>
<div style="font:800 24px/1.25 ${raw(SERIF)};color:#ffffff;margin-top:6px">${title}</div></td></tr>
<tr><td style="padding:26px 28px;font:15px/1.6 ${raw(FONT)};color:#1f2440">${body}</td></tr>
<tr><td style="padding:16px 28px 22px;border-top:1px solid #e6e8f0;font:12px/1.5 ${raw(FONT)};color:#6b7086">
Questions about a charge? Just reply to this email.</td></tr>
</table></td></tr></table></body></html>`.toString();
}

const button = (url, label) => html`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 6px"><tr>
<td style="background:#d6336c;border-radius:10px"><a href="${url}" style="display:inline-block;padding:12px 22px;font:600 15px ${raw(FONT)};color:#ffffff;text-decoration:none">${label}</a></td></tr></table>`;

const cell = 'padding:10px 0;border-bottom:1px solid #eef0f6;font-size:14px;vertical-align:top';
const headCell = 'padding:0 0 8px;border-bottom:1px solid #e6e8f0;font-size:12px;color:#6b7086;font-weight:600';

function itemsTable(items, coach, total) {
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:18px 0 4px">
<tr><td style="${headCell}">Session</td><td align="right" style="${headCell}">Minutes</td><td align="right" style="${headCell}">Amount</td></tr>
${items.map((i) => html`<tr><td style="${cell}"><div style="font-weight:600">${i.description}</div><div style="color:#6b7086;font-size:13px">${fmtDateTime(i.occurred_at, coach.timezone)}</div></td>
<td align="right" style="${cell}">${i.minutes}</td><td align="right" style="${cell};white-space:nowrap">${money(i.amount_cents)}</td></tr>`)}
<tr><td style="padding:14px 0 0;font-weight:600">Total</td><td></td><td align="right" style="padding:14px 0 0;font:600 20px ${raw(SERIF)};color:#1c1830;white-space:nowrap">${money(total)}</td></tr>
</table>`;
}

function itemsText(items, coach) {
  return items.map((i) => `  ${fmtDateTime(i.occurred_at, coach.timezone)}  ${i.description}  ${i.minutes} min  ${money(i.amount_cents)}`).join('\n');
}

const cap = (x) => (x || 'card').replace(/^./, (c) => c.toUpperCase());

export function welcomeEmail(coach, client) {
  const url = portalUrl(client);
  return {
    to: client.email,
    subject: `You're all set with ${coach.name}`,
    text: `Hi ${client.name},\n\nYour card is saved. Each Monday you'll be charged for the previous week's sessions with ${coach.name}, and you'll get an itemized receipt by email.\n\nTo update your card or see past receipts, use your personal link:\n${url}\n\nPlease keep this link private.`,
    html: wrap(coach, { title: "You're all set", body: html`<p style="margin:0 0 12px">Hi ${client.name.split(' ')[0]},</p>
<p style="margin:0 0 12px">Your card is saved. Each Monday you'll be charged for the previous week's sessions, and you'll get an itemized receipt like this one by email.</p>
<p style="margin:0">Your personal page shows past receipts and lets you update your card any time.</p>${button(url, 'Open my page')}
<p style="margin:10px 0 0;font-size:13px;color:#6b7086">Please keep this link private.</p>` }),
  };
}

export function receiptEmail(coach, client, charge, items) {
  const url = portalUrl(client);
  const card = client.card_last4 ? ` to your ${cap(client.card_brand)} ending ${client.card_last4}` : '';
  return {
    to: client.email,
    subject: `Receipt from ${coach.name}: ${money(charge.amount_cents)}`,
    text: `Hi ${client.name},\n\nWe charged ${money(charge.amount_cents)}${card} for last week's sessions:\n\n${itemsText(items, coach)}\n\nTotal: ${money(charge.amount_cents)}\n\nReceipts and card settings: ${url}`,
    html: wrap(coach, { title: `Receipt · ${money(charge.amount_cents)}`, body: html`<p style="margin:0 0 6px">Hi ${client.name.split(' ')[0]},</p>
<p style="margin:0">Thank you. We charged <b>${money(charge.amount_cents)}</b>${card} for last week's sessions.</p>
${itemsTable(items, coach, charge.amount_cents)}
<p style="margin:18px 0 0;font-size:14px"><a href="${url}" style="color:#d6336c">See all receipts or update your card</a></p>` }),
  };
}

export function paymentProblemEmail(coach, client, charge, items, reason) {
  const url = portalUrl(client);
  const intro = reason === 'no_card'
    ? `We couldn't charge ${money(charge.amount_cents)} for last week's sessions because there's no card on file yet.`
    : `Your card was declined for last week's sessions (${money(charge.amount_cents)}).`;
  return {
    to: client.email,
    subject: `Action needed: payment for sessions with ${coach.name}`,
    text: `Hi ${client.name},\n\n${intro}\n\n${itemsText(items, coach)}\n\nPlease add or update your card here and we'll charge it right away:\n${url}`,
    html: wrap(coach, { title: reason === 'no_card' ? 'Please add a card' : 'Your card was declined', body: html`<p style="margin:0 0 6px">Hi ${client.name.split(' ')[0]},</p>
<p style="margin:0">${intro}</p>
${itemsTable(items, coach, charge.amount_cents)}
${button(url, reason === 'no_card' ? 'Add my card' : 'Update my card')}
<p style="margin:6px 0 0;font-size:14px;color:#6b7086">As soon as it's updated we'll charge it automatically. Nothing else to do.</p>` }),
  };
}

export function adminSummaryEmail(coach, period, results) {
  const lines = results.map((r) => `  ${r.client}: ${money(r.amount)} – ${r.status}${r.message ? ` (${r.message})` : ''}`).join('\n');
  const total = results.filter((r) => r.status === 'paid').reduce((s, r) => s + r.amount, 0);
  return {
    to: config.email.adminEmail,
    subject: `Weekly billing ${period.label}: ${money(total)} collected`,
    text: `Billing for ${period.label}\n\n${lines || '  No billable sessions.'}\n\nCollected: ${money(total)}\nDashboard: ${config.publicUrl}/admin`,
    html: wrap(coach, { title: `Weekly billing · ${money(total)}`, body: html`<p style="margin:0 0 12px">Billing for ${period.label}:</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${results.length ? results.map((r) => html`<tr><td style="${cell}">${r.client}</td>
<td style="${cell}">${r.status === 'paid' ? 'Paid' : r.status === 'no_card' ? 'No card' : 'Declined'}</td><td align="right" style="${cell}">${money(r.amount)}</td></tr>`) : html`<tr><td style="${cell}">No billable sessions.</td></tr>`}</table>
${button(`${config.publicUrl}/admin`, 'Open dashboard')}` }),
  };
}

export { raw };

// ---------- bookings ----------
const KIND = { phone: 'Phone session', zoom: 'Zoom session', in_person: 'In-person session' };

export function howToJoin(coach, booking, settings) {
  if (booking.kind === 'phone') return `At your session time, please call ${formatPhone(coach.business_number) || coach.name}.`;
  if (booking.kind === 'zoom') return settings.zoomLink ? `Join on Zoom: ${settings.zoomLink}` : "You'll get the Zoom link before your session.";
  return settings.address ? `Address: ${settings.address}` : "We'll confirm the address with you.";
}

export function bookingEmail(coach, client, booking, settings) {
  const url = portalUrl(client);
  const when = fmtSlot(booking.starts_at, coach.timezone);
  const how = howToJoin(coach, booking, settings);
  return {
    to: client.email,
    subject: `Booked: ${KIND[booking.kind]} with ${coach.name}, ${when}`,
    text: `Hi ${client.name.split(' ')[0]},\n\nYou're booked for a ${KIND[booking.kind].toLowerCase()} with ${coach.name}:\n${when} (${settings.slotMinutes} minutes)\n\n${how}\n\nTo see or cancel your booking: ${url}\n(Online cancellation closes ${settings.cancelHours} hours before.)`,
    html: wrap(coach, { title: "You're booked", body: html`<p style="margin:0 0 14px">Hi ${client.name.split(' ')[0]},</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5fa;border-radius:12px"><tr><td style="padding:16px 18px">
<div style="font-size:13px;color:#6b7086">${KIND[booking.kind]} · ${settings.slotMinutes} minutes</div>
<div style="font:600 21px/1.3 ${raw(SERIF)};color:#1c1830;margin-top:4px">${when}</div></td></tr></table>
<p style="margin:16px 0 0">${how}</p>${button(url, 'See or cancel my booking')}
<p style="margin:6px 0 0;font-size:13px;color:#6b7086">Online cancellation closes ${settings.cancelHours} hours before your session.</p>` }),
  };
}

export function bookingCancelledEmail(coach, client, booking, byCoach) {
  const url = portalUrl(client);
  const when = fmtSlot(booking.starts_at, coach.timezone);
  return {
    to: client.email,
    subject: `Cancelled: session with ${coach.name}, ${when}`,
    text: `Hi ${client.name.split(' ')[0]},\n\nYour session on ${when} has been cancelled${byCoach ? ` by ${coach.name}` : ''}.\n\nTo book another time: ${url}`,
    html: wrap(coach, { title: 'Session cancelled', body: html`<p style="margin:0 0 12px">Hi ${client.name.split(' ')[0]},</p>
<p style="margin:0">Your session on <b>${when}</b> has been cancelled${byCoach ? ` by ${coach.name}` : ''}.</p>${button(`${url}/book`, 'Book another time')}` }),
  };
}

export function newBookingAdminEmail(coach, client, booking) {
  const when = fmtSlot(booking.starts_at, coach.timezone);
  return {
    to: config.email.adminEmail,
    subject: `New booking: ${client.name}, ${when}`,
    text: `${client.name} booked a ${KIND[booking.kind].toLowerCase()} on ${when}.\n${config.publicUrl}/admin/schedule`,
    html: wrap(coach, { title: 'New booking', body: html`<p style="margin:0"><b>${client.name}</b> booked a ${KIND[booking.kind].toLowerCase()} on <b>${when}</b>.</p>${button(`${config.publicUrl}/admin/schedule`, 'Open schedule')}` }),
  };
}
