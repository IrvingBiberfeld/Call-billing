import { html, raw } from './html.js';
import { money } from './pricing.js';
import { fmtDateTime } from './time.js';
import { config } from './config.js';

const portalUrl = (client) => `${config.publicUrl}/portal/${client.portal_token}`;

function wrap(body) {
  return html`<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#1d2433;max-width:560px">${body}</div>`.toString();
}

function itemsTable(items, coach) {
  return html`<table style="border-collapse:collapse;width:100%;margin:12px 0">
<tr><th align="left" style="border-bottom:1px solid #ddd;padding:4px">Date</th><th align="left" style="border-bottom:1px solid #ddd;padding:4px">Session</th>
<th align="right" style="border-bottom:1px solid #ddd;padding:4px">Minutes</th><th align="right" style="border-bottom:1px solid #ddd;padding:4px">Amount</th></tr>
${items.map((i) => html`<tr><td style="padding:4px">${fmtDateTime(i.occurred_at, coach.timezone)}</td><td style="padding:4px">${i.description}</td>
<td align="right" style="padding:4px">${i.minutes}</td><td align="right" style="padding:4px">${money(i.amount_cents)}</td></tr>`)}
</table>`;
}

function itemsText(items, coach) {
  return items.map((i) => `  ${fmtDateTime(i.occurred_at, coach.timezone)}  ${i.description}  ${i.minutes} min  ${money(i.amount_cents)}`).join('\n');
}

export function welcomeEmail(coach, client) {
  const url = portalUrl(client);
  return {
    to: client.email,
    subject: `You're all set with ${coach.name}`,
    text: `Hi ${client.name},\n\nYour card is saved. Each Monday you'll be charged for the previous week's sessions with ${coach.name}, and you'll get an itemized receipt by email.\n\nTo update your card or see past receipts, use your personal link:\n${url}\n\nPlease keep this link private.`,
    html: wrap(html`<p>Hi ${client.name},</p><p>Your card is saved. Each Monday you'll be charged for the previous week's sessions with ${coach.name}, and you'll get an itemized receipt by email.</p>
<p>To update your card or see past receipts, use your personal link:<br><a href="${url}">${url}</a></p><p class="muted">Please keep this link private.</p>`),
  };
}

export function receiptEmail(coach, client, charge, items) {
  const url = portalUrl(client);
  const card = client.card_last4 ? ` to your ${(client.card_brand || 'card').replace(/^./, (c) => c.toUpperCase())} ending ${client.card_last4}` : '';
  return {
    to: client.email,
    subject: `Receipt from ${coach.name}: ${money(charge.amount_cents)}`,
    text: `Hi ${client.name},\n\nWe charged ${money(charge.amount_cents)}${card} for last week's sessions:\n\n${itemsText(items, coach)}\n\nTotal: ${money(charge.amount_cents)}\n\nReceipts and card settings: ${url}`,
    html: wrap(html`<p>Hi ${client.name},</p><p>We charged <b>${money(charge.amount_cents)}</b>${card} for last week's sessions:</p>
${itemsTable(items, coach)}<p><b>Total: ${money(charge.amount_cents)}</b></p><p><a href="${url}">See receipts or update your card</a></p>`),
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
    html: wrap(html`<p>Hi ${client.name},</p><p>${intro}</p>${itemsTable(items, coach)}
<p><a href="${url}" style="background:#2457c5;color:#fff;padding:9px 16px;border-radius:5px;text-decoration:none">Update my card</a></p>
<p>We'll charge it right away once it's updated.</p>`),
  };
}

export function adminSummaryEmail(coach, period, results) {
  const lines = results.map((r) => `  ${r.client}: ${money(r.amount)} – ${r.status}${r.message ? ` (${r.message})` : ''}`).join('\n');
  const total = results.filter((r) => r.status === 'paid').reduce((s, r) => s + r.amount, 0);
  return {
    to: config.email.adminEmail,
    subject: `Weekly billing ${period.label}: ${money(total)} collected`,
    text: `Billing for ${period.label}\n\n${lines || '  No billable sessions.'}\n\nCollected: ${money(total)}\nDashboard: ${config.publicUrl}/admin`,
    html: wrap(html`<p>Billing for ${period.label}</p><pre>${lines || 'No billable sessions.'}</pre><p>Collected: <b>${money(total)}</b></p>
<p><a href="${config.publicUrl}/admin">Open dashboard</a></p>`),
  };
}

export { raw };
