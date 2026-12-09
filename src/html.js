// Tiny HTML templating: values inside html`...` are escaped unless wrapped with raw().
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(String(s));

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return new Safe(out);
}

const CSS = `
*{box-sizing:border-box}body{font:15px/1.5 -apple-system,system-ui,Segoe UI,Roboto,sans-serif;margin:0;color:#1d2433;background:#f6f7f9}
a{color:#2457c5}header{background:#1d2433;color:#fff;padding:10px 20px;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
header a{color:#cfd8ea;text-decoration:none}header a:hover{color:#fff}header strong{margin-right:12px}
main{max-width:1100px;margin:0 auto;padding:20px}.narrow{max-width:520px}
h1{font-size:22px;margin:8px 0 16px}h2{font-size:17px;margin:26px 0 10px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e2e5ea;border-radius:6px;overflow:hidden}
th,td{padding:7px 10px;border-bottom:1px solid #eef0f3;text-align:left;vertical-align:top;font-size:14px}
th{background:#fafbfc;font-weight:600;color:#566}td.num,th.num{text-align:right}
.card{background:#fff;border:1px solid #e2e5ea;border-radius:6px;padding:16px;margin-bottom:16px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:12px}
.tile{background:#fff;border:1px solid #e2e5ea;border-radius:6px;padding:12px}.tile b{display:block;font-size:22px}
label{display:block;margin:10px 0 4px;font-weight:600;font-size:14px}
input,select,textarea{font:inherit;padding:7px 9px;border:1px solid #c9ced6;border-radius:5px;width:100%;background:#fff}
button,.btn{font:inherit;background:#2457c5;color:#fff;border:0;border-radius:5px;padding:8px 14px;cursor:pointer;text-decoration:none;display:inline-block}
button.small,.btn.small{padding:3px 9px;font-size:13px}button.grey{background:#6b7280}button.red{background:#b42318}
form.inline{display:inline}.row{display:flex;gap:10px;flex-wrap:wrap}.row>*{flex:1;min-width:140px}
.pill{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;background:#eef0f3}
.pill.paid,.pill.completed{background:#dcfce7;color:#166534}.pill.failed,.pill.no_card,.pill.unknown{background:#fee2e2;color:#991b1b}
.pill.pending,.pill.processing,.pill.missed,.pill.voicemail{background:#fef3c7;color:#92400e}
.muted{color:#6b7280}.flash{background:#e0ecff;border:1px solid #b6cdfa;padding:10px 14px;border-radius:6px;margin-bottom:14px}
.err{background:#fee2e2;border-color:#fca5a5}code{background:#eef0f3;padding:1px 5px;border-radius:4px;word-break:break-all}
`;

export function page({ title, body, nav = false, flash, error }) {
  return html`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>${raw(CSS)}</style></head><body>
${nav ? html`<header><strong>Call billing</strong>
<a href="/admin">Overview</a><a href="/admin/calls">Calls</a><a href="/admin/clients">Clients</a>
<a href="/admin/sessions">Sessions</a><a href="/admin/charges">Charges</a><a href="/admin/rates">Rates</a>
<a href="/admin/setup">Setup</a><form class="inline" method="post" action="/admin/logout" style="margin-left:auto"><button class="small grey">Log out</button></form></header>` : ''}
<main class="${nav ? '' : 'narrow'}">
${flash ? html`<div class="flash">${flash}</div>` : ''}${error ? html`<div class="flash err">${error}</div>` : ''}
${body}</main></body></html>`.toString();
}
