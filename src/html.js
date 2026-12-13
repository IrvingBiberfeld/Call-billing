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

// Small line icons (24px grid, stroke-based).
const ICONS = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2',
  card: 'M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20M6 15h4',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  check: 'M20 6L9 17l-5-5',
  out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};
export const icon = (name, size = 18) => raw(`<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`);

const FONTS = 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap';

const CSS = `
/* VOICE: warm, calm and private, like a good therapist's office; the dashboard is a tidy ledger
   IDEA: a personal appointment book with a plum cover and rose ribbon
   PICTURE: plum cover band carrying the coach's name; white "pages" sitting on blush paper
   COLOUR and TYPE: plum #3a1d3f cover, rose #b8325f accent, blush #faf4f5 paper; Fraunces titles, Plus Jakarta Sans text
   LAYOUT: clients get one calm centred column; the dashboard gets a plum sidebar and a wide ledger */
:root{--plum:#3a1d3f;--plum2:#55305b;--rose:#b8325f;--rose-d:#9a2550;--blush:#faf4f5;--blush2:#f3e6ea;--line:#ecdfe3;--ink:#241a26;--mute:#76697a;
--ok:#1f7a4d;--ok-bg:#e3f4ea;--warn:#8a5a00;--warn-bg:#fdf1d8;--bad:#a3243b;--bad-bg:#fbe4e8;--card:#fff;--r:14px;
--serif:'Fraunces',Georgia,'Times New Roman',serif;--sans:'Plus Jakarta Sans',-apple-system,'Segoe UI',Roboto,sans-serif}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--blush);color:var(--ink);font:16px/1.55 var(--sans);overflow-x:clip}
a{color:var(--rose)}a:hover{color:var(--rose-d)}
h1,h2,h3{font-family:var(--serif);font-weight:600;line-height:1.1;text-wrap:balance;margin:0}
h1{font-size:clamp(28px,4vw,38px)}h2{font-size:22px;margin:34px 0 12px}h3{font-size:18px}
.ic{flex:none;vertical-align:-3px}
.muted{color:var(--mute)}.small{font-size:14px}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.nowrap{white-space:nowrap}
code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--blush2);padding:2px 6px;border-radius:6px;overflow-wrap:anywhere}

/* cards, tables */
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:20px 22px;margin-bottom:16px;box-shadow:0 1px 2px rgba(58,29,63,.04)}
.tablewrap{background:var(--card);border:1px solid var(--line);border-radius:var(--r);overflow-x:auto;box-shadow:0 1px 2px rgba(58,29,63,.04)}
table{width:100%;border-collapse:collapse}
th,td{padding:11px 14px;text-align:left;vertical-align:middle;font-size:14.5px;border-bottom:1px solid var(--line)}
tr:last-child>td{border-bottom:0}
th{font-size:13px;font-weight:600;color:var(--mute);background:#fdf9fa;white-space:nowrap}
th.num,td.num{text-align:right}
tr.sub td{padding-top:0;color:var(--mute);font-size:13px;border-bottom:1px solid var(--line)}
tr.has-sub td{border-bottom:0}

/* pills */
.pill{display:inline-flex;align-items:center;gap:5px;padding:2px 10px;border-radius:999px;font-size:12.5px;font-weight:600;background:var(--blush2);color:var(--plum2);white-space:nowrap}
.pill::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.7}
.pill.paid,.pill.completed,.pill.paid_outside{background:var(--ok-bg);color:var(--ok)}
.pill.failed,.pill.no_card,.pill.unknown{background:var(--bad-bg);color:var(--bad)}
.pill.pending,.pill.processing,.pill.missed,.pill.voicemail,.pill.ringing,.pill.in-progress{background:var(--warn-bg);color:var(--warn)}
.pill.void{background:#eee;color:#666}

/* forms */
label{display:block;margin:14px 0 6px;font-weight:600;font-size:14px}
input,select,textarea{font:inherit;font-size:16px;padding:10px 12px;border:1px solid #dccbd1;border-radius:10px;width:100%;background:#fff;color:var(--ink);min-height:44px}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--rose);box-shadow:0 0 0 3px rgba(184,50,95,.15)}
input[type=checkbox]{width:20px;height:20px;min-height:0;accent-color:var(--rose);flex:none;margin:2px 0 0}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;font-size:15px}
button,.btn{font:inherit;font-weight:600;font-size:15px;background:var(--rose);color:#fff;border:0;border-radius:10px;padding:11px 18px;cursor:pointer;text-decoration:none;display:inline-flex;gap:8px;align-items:center;justify-content:center;min-height:44px;transition:background .15s}
button:hover,.btn:hover{background:var(--rose-d);color:#fff}
button:focus-visible,.btn:focus-visible,a:focus-visible{outline:3px solid rgba(184,50,95,.35);outline-offset:2px}
button.ghost,.btn.ghost{background:#fff;color:var(--plum);border:1px solid #dccbd1}button.ghost:hover,.btn.ghost:hover{background:var(--blush2);color:var(--plum)}
button.danger{background:#fff;color:var(--bad);border:1px solid #f0c4cd}button.danger:hover{background:var(--bad-bg)}
button.small,.btn.small{padding:5px 11px;font-size:13px;min-height:32px;border-radius:8px}
button.block{width:100%;padding:14px}
form.inline{display:inline}
.actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:0 14px;align-items:end}
.flash{background:#fff;border:1px solid var(--line);border-left:4px solid var(--plum2);padding:12px 16px;border-radius:10px;margin-bottom:18px}
.flash.err{border-left-color:var(--bad);background:#fff8f9}
.flash.okay{border-left-color:var(--ok)}
details>summary{cursor:pointer;font-weight:600}

/* ---------- client pages ---------- */
.cover{background:var(--plum);color:#fff;padding:clamp(34px,6vw,64px) 20px clamp(70px,9vw,96px);position:relative;overflow:hidden}
.cover::after{content:"";position:absolute;right:-80px;top:-120px;width:360px;height:360px;border-radius:50%;background:radial-gradient(circle at 35% 35%,rgba(255,255,255,.12),rgba(255,255,255,0) 60%);pointer-events:none}
.cover .in{max-width:620px;margin:0 auto;position:relative}
.cover .kicker{font-size:15px;color:#e8cfdb;margin:0 0 8px}
.cover h1{font-size:clamp(32px,6vw,48px);color:#fff}
.cover p.lede{color:#f1e3ea;max-width:52ch;margin:14px 0 0;font-size:17px}
.ribbon{position:absolute;left:0;right:0;bottom:0;height:6px;background:var(--rose)}
.page{max-width:620px;margin:-48px auto 0;padding:0 16px 48px;position:relative}
.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:16px}
.step{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:16px;font-size:14px;color:var(--mute);box-shadow:0 6px 18px rgba(58,29,63,.07)}
.step b{display:block;color:var(--ink);font-size:15px;margin:8px 0 2px}
.step .ic{color:var(--rose)}
.rates{display:grid;gap:10px}
.rate{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:12px 0;border-bottom:1px dashed var(--line)}
.rate:last-child{border-bottom:0}
.rate .price{font-family:var(--serif);font-size:24px;font-weight:600;color:var(--plum)}
.rate .per{font-size:13px;color:var(--mute)}
.rate .soon{display:block;font-size:13px;color:var(--rose);font-weight:600}
.secure{display:flex;gap:8px;align-items:center;justify-content:center;color:var(--mute);font-size:13.5px;margin-top:14px}
.cardline{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.cardchip{display:flex;align-items:center;gap:14px}
.chip{width:52px;height:36px;border-radius:7px;background:linear-gradient(135deg,var(--plum),var(--rose));display:grid;place-items:center;color:#fff;font-size:11px;font-weight:700}
.receipt-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:6px}
.receipt-head .amt{font-family:var(--serif);font-size:22px;font-weight:600}
.receipt table td,.receipt table th{padding:9px 0}
.receipt table td:first-child,.receipt table th:first-child{padding-right:12px}
/* booking */
.kinds{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.kind input,.slot input{position:absolute;opacity:0;width:1px;height:1px}
.kind span{display:inline-flex;align-items:center;min-height:44px;padding:8px 16px;border:1px solid #dccbd1;border-radius:999px;cursor:pointer;font-weight:600;background:#fff}
.kind input:checked+span{background:var(--plum);border-color:var(--plum);color:#fff}
.day{padding:14px 0;border-bottom:1px dashed var(--line)}.day:last-of-type{border-bottom:0}
.dayname{font-weight:700;margin-bottom:8px}
.slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}
.slot span{display:flex;align-items:center;justify-content:center;min-height:44px;border:1px solid #dccbd1;border-radius:10px;cursor:pointer;font-weight:600;font-variant-numeric:tabular-nums;background:#fff;white-space:nowrap}
.slot span:hover{border-color:var(--rose);color:var(--rose)}
.slot input:checked+span{background:var(--rose);border-color:var(--rose);color:#fff}
.kind input:focus-visible+span,.slot input:focus-visible+span{outline:3px solid rgba(184,50,95,.35);outline-offset:2px}
.bookline{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.bookline:first-child{padding-top:0}.bookline:last-child{border-bottom:0;padding-bottom:0}
footer.foot{text-align:center;color:var(--mute);font-size:13px;padding:0 16px 40px}

/* ---------- dashboard ---------- */
.shell{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}
.side{background:var(--plum);color:#e9d9e2;padding:22px 14px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:4px}
.brand{padding:4px 10px 18px;border-bottom:1px solid rgba(255,255,255,.12);margin-bottom:10px}
.brand b{display:block;font-family:var(--serif);font-size:21px;color:#fff;font-weight:600}
.brand span{font-size:13px;color:#cdb3c3}
.side a{display:flex;gap:11px;align-items:center;color:#e9d9e2;text-decoration:none;padding:10px 12px;border-radius:10px;font-size:15px;font-weight:500}
.side a:hover{background:rgba(255,255,255,.08);color:#fff}
.side a.on{background:#fff;color:var(--plum)}
.side a.on .ic{color:var(--rose)}
.side form{margin-top:auto}
.side button{background:transparent;color:#cdb3c3;border:1px solid rgba(255,255,255,.18);width:100%;justify-content:flex-start;font-weight:500}
.side button:hover{background:rgba(255,255,255,.08);color:#fff}
.main{padding:28px clamp(16px,3vw,40px) 60px;max-width:1240px;width:100%}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:22px}
.top p{margin:6px 0 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:18px}
.tile{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:16px 18px;box-shadow:0 1px 2px rgba(58,29,63,.04)}
.tile .lbl{font-size:13.5px;color:var(--mute);font-weight:600}
.tile .big{display:block;font-family:var(--serif);font-size:clamp(26px,3vw,32px);font-weight:600;margin:4px 0 2px;color:var(--plum);font-variant-numeric:tabular-nums}
.tile.alert .big{color:var(--bad)}
.tile .sub{font-size:13px;color:var(--mute)}
.linkbox{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:var(--plum);color:#f1e3ea;border-radius:var(--r);padding:14px 18px;margin-bottom:8px}
.linkbox code{background:rgba(255,255,255,.12);color:#fff;font-size:14px}
.who{display:flex;align-items:center;gap:10px}
.who a{color:var(--ink);font-weight:600;text-decoration:none}.who a:hover{color:var(--rose)}
.avatar{width:30px;height:30px;border-radius:50%;background:var(--blush2);color:var(--plum);display:grid;place-items:center;font-size:12px;font-weight:700;flex:none}
.minutes{display:inline-flex;gap:4px;align-items:center}.minutes input{width:64px;min-height:32px;padding:4px 8px;font-size:14px;text-align:right}
td select{min-height:32px;padding:4px 8px;font-size:14px;width:auto}
.sched{display:grid;gap:10px}
.sday{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:12px 14px;display:grid;grid-template-columns:150px minmax(0,1fr);gap:10px;align-items:start}
.sday .dn b{display:block}.sday .dn form{margin-top:6px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.tchip{font:inherit;font-size:13px;font-weight:600;min-height:34px;padding:5px 10px;border-radius:9px;border:1px solid #dccbd1;background:#fff;color:var(--ink);display:inline-flex;align-items:center;gap:6px;text-decoration:none;cursor:pointer;font-variant-numeric:tabular-nums}
.tchip:hover{border-color:var(--rose);background:#fff;color:var(--rose)}
.tchip.closed{background:repeating-linear-gradient(135deg,#f6eff1 0 6px,#fff 6px 12px);color:var(--mute);text-decoration:line-through}
.tchip.booked{background:var(--plum);border-color:var(--plum);color:#fff;text-decoration:none}.tchip.booked:hover{color:#fff;background:var(--plum2)}
.tchip.busy{background:#eeeaec;border-color:#eeeaec;color:var(--mute);cursor:default}
.tchip.past{opacity:.45;cursor:default}
.tchip.extra{border-style:dashed}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;color:var(--mute);margin:0 0 12px}
.legend .tchip{min-height:24px;padding:1px 8px;font-size:12px;cursor:default}
@media(max-width:600px){.sday{grid-template-columns:1fr}}
.empty{background:#fff;border:1px dashed #dccbd1;border-radius:var(--r);padding:18px;color:var(--mute);text-align:center}

@media(max-width:860px){
  .shell{grid-template-columns:1fr}
  .side{position:sticky;height:auto;min-height:0;flex-direction:row;flex-wrap:wrap;align-items:center;align-content:flex-start;padding:10px 12px;gap:2px;z-index:5}
  .brand{border:0;margin:0;padding:4px 10px 4px 4px;width:100%}.brand span{display:none}
  .side a{padding:7px 10px;font-size:14px}.side a .ic{display:none}
  .side form{margin:0 0 0 auto}.side button{width:auto;min-height:34px;padding:5px 10px}
}
@media(max-width:600px){
  .steps{grid-template-columns:1fr}
  .stack thead,.stack tr:first-child{display:none}
  .stack tr{display:grid;padding:10px 14px;border-bottom:1px solid var(--line)}
  .stack td{border:0;padding:3px 0;display:flex;justify-content:space-between;gap:10px;text-align:right}
  .stack td::before{content:attr(data-l);color:var(--mute);font-size:13px;text-align:left}
  .stack td:empty{display:none}.stack td.num{white-space:normal}
  .stack tr.sub{padding-top:0}.stack tr.sub td{display:block;text-align:left}.stack tr.sub td::before{display:none}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const STACK_JS = `new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;const h=c.closest('table').rows[0].cells[i];c.dataset.l=h?h.textContent:''}}).observe(document,{childList:true,subtree:true})`;

const NAV = [
  ['', 'Overview', 'home'], ['schedule', 'Schedule', 'calendar'], ['calls', 'Calls', 'phone'], ['clients', 'Clients', 'users'],
  ['sessions', 'In-person & Zoom', 'check'], ['charges', 'Charges', 'card'], ['rates', 'Rates', 'tag'], ['setup', 'Setup', 'gear'],
];

function head(title) {
  return html`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}"><style>${raw(CSS)}</style><script>${raw(STACK_JS)}</script></head>`;
}

const notices = (flash, error) => html`${flash ? html`<div class="flash okay">${flash}</div>` : ''}${error ? html`<div class="flash err">${error}</div>` : ''}`;

// Dashboard page with the plum sidebar.
export function adminPage({ title, body, active = '', coachName = '', flash, error }) {
  return html`${head(title)}<body><div class="shell">
<nav class="side" aria-label="Dashboard">
<div class="brand"><b>Call billing</b><span>${coachName}</span></div>
${NAV.map(([path, label, ic]) => html`<a href="/admin${path ? `/${path}` : ''}" class="${active === path ? 'on' : ''}">${icon(ic)}${label}</a>`)}
<form method="post" action="/admin/logout"><button>${icon('out', 16)} Log out</button></form>
</nav>
<main class="main">${notices(flash, error)}${body}</main></div></body></html>`.toString();
}

// Client-facing page: plum cover with the coach's name, then a calm centred column.
export function clientPage({ title, kicker, heading, lede, body, flash, error }) {
  return html`${head(title)}<body>
<header class="cover"><div class="in">${kicker ? html`<p class="kicker">${kicker}</p>` : ''}<h1>${heading}</h1>${lede ? html`<p class="lede">${lede}</p>` : ''}</div><div class="ribbon"></div></header>
<main class="page">${notices(flash, error)}${body}</main>
<footer class="foot">${icon('lock', 14)} Card details are handled by Stripe and never stored on this site.<br><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer>
</body></html>`.toString();
}

// Plain centred page (login).
export function page({ title, body, flash, error }) {
  return html`${head(title)}<body>
<header class="cover"><div class="in"><p class="kicker">Private dashboard</p><h1>Call billing</h1></div><div class="ribbon"></div></header>
<main class="page" style="max-width:440px">${notices(flash, error)}${body}</main></body></html>`.toString();
}

export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
