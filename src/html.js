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

const FONTS = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap';

const CSS = `
/* VOICE: friendly, bright work software; calm enough for a therapist's clients
   IDEA: a team-chat style workspace (dark sectioned sidebar, search bar on top) holding clean recruiting-software cards
   PICTURE: the dashboard lists themselves; on client pages, a hero with a "how it works" card beside the headline
   COLOUR and TYPE: midnight #1c1830 sidebar, ink navy #1f2440 text, berry #d6336c primary, cool grey #f4f5fa canvas; Plus Jakarta Sans throughout
   LAYOUT: dark sidebar + white top bar for the dashboard; white top nav, tinted hero and centred cards for clients */
:root{--ink:#1f2440;--ink2:#3b4166;--mute:#6b7086;--line:#e6e8f0;--canvas:#f4f5fa;--card:#fff;
--berry:#d6336c;--berry-d:#b82457;--berry-l:#fde8ef;
--green:#00a86b;--green-l:#e3f7ee;--orange:#f59f00;--orange-l:#fff3da;--red:#e5484d;--red-l:#fde7e8;--blue:#3b6cf6;--blue-l:#e8eefe;--violet:#7c5cff;--violet-l:#efebff;--grey:#a3a8bd;
--r:12px;--sans:'Plus Jakarta Sans',-apple-system,'Segoe UI',Roboto,sans-serif;--serif:var(--sans);
--plum:var(--ink);--plum2:var(--ink2);--rose:var(--berry);--rose-d:var(--berry-d);--blush:var(--canvas);--blush2:#eef0f6;
--ok:var(--green);--ok-bg:var(--green-l);--warn:#a86b00;--warn-bg:var(--orange-l);--bad:var(--red);--bad-bg:var(--red-l)}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--canvas);color:var(--ink);font:15.5px/1.55 var(--sans);overflow-x:clip}
a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
h1,h2,h3{font-family:var(--sans);font-weight:800;line-height:1.15;letter-spacing:-.01em;text-wrap:balance;margin:0}
h1{font-size:clamp(26px,3.2vw,32px)}h2{font-size:19px;margin:34px 0 12px}h3{font-size:16.5px;font-weight:700}
.ic{flex:none;vertical-align:-3px}
.muted{color:var(--mute)}.small{font-size:13.5px}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.nowrap{white-space:nowrap}
code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:#eef0f6;padding:2px 7px;border-radius:6px;overflow-wrap:anywhere}

/* cards, board tables */
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:20px 22px;margin-bottom:16px;box-shadow:0 1px 3px rgba(31,36,64,.05)}
.tablewrap{background:var(--card);border:1px solid var(--line);border-radius:var(--r);overflow-x:auto;box-shadow:0 1px 3px rgba(31,36,64,.05)}
table{width:100%;border-collapse:collapse}
th,td{padding:10px 14px;text-align:left;vertical-align:middle;font-size:14.5px;border-bottom:1px solid var(--line)}
tr:last-child>td{border-bottom:0}
tr:not(:first-child):hover>td{background:#fafbff}
th{font-size:12px;font-weight:700;color:var(--mute);background:#fafbfd;white-space:nowrap;text-transform:none}
th.num,td.num{text-align:right}
tr.sub td{padding-top:0;color:var(--mute);font-size:13px;border-bottom:1px solid var(--line);border-left:0}
tr.has-sub td{border-bottom:0}
h2.g{display:flex;align-items:center;gap:10px;color:var(--g,var(--blue))}
h2.g .count{font-size:13px;font-weight:600;color:var(--mute)}
.g-red{--g:var(--red)}.g-orange{--g:var(--orange)}.g-green{--g:var(--green)}.g-blue{--g:var(--blue)}.g-violet{--g:var(--violet)}.g-berry{--g:var(--berry)}

/* status: solid colour cells inside tables, soft pills elsewhere */
.pill{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:12.5px;font-weight:700;background:#eef0f6;color:var(--ink2);white-space:nowrap}
.pill.paid,.pill.completed,.pill.paid_outside{background:var(--green-l);color:#007a4e}
.pill.failed,.pill.no_card,.pill.unknown{background:var(--red-l);color:#c22a30}
.pill.pending,.pill.processing,.pill.missed,.pill.voicemail,.pill.ringing,.pill.in-progress{background:var(--orange-l);color:#9a6200}
.pill.void{background:#eee;color:#666}
td>.pill:only-child,td>.pill:first-child:not(:only-child){}
td.status{padding:0;text-align:center;vertical-align:stretch}
td.status .pill{display:flex;border-radius:0;min-height:44px;height:100%;width:100%;font-size:13px;color:#fff;background:var(--grey)}
td.status .pill.paid,td.status .pill.completed,td.status .pill.paid_outside{background:var(--green);color:#fff}
td.status .pill.failed,td.status .pill.no_card,td.status .pill.unknown{background:var(--red);color:#fff}
td.status .pill.pending,td.status .pill.processing,td.status .pill.missed,td.status .pill.voicemail,td.status .pill.ringing,td.status .pill.in-progress{background:var(--orange);color:#fff}
td.status .note{display:block;font-size:12px;color:var(--mute);padding:4px 8px}
.tag{display:inline-flex;align-items:center;padding:3px 10px;border-radius:6px;font-size:12.5px;font-weight:700;color:#fff;background:var(--blue);white-space:nowrap}
.tag.zoom{background:var(--violet)}.tag.in_person{background:var(--berry)}.tag.phone{background:var(--blue)}

/* forms */
label{display:block;margin:14px 0 6px;font-weight:700;font-size:13.5px;color:var(--ink2)}
input,select,textarea{font:inherit;font-size:16px;padding:10px 12px;border:1px solid #d5d8e5;border-radius:8px;width:100%;background:#fff;color:var(--ink);min-height:44px}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 3px rgba(59,108,246,.18)}
input[type=checkbox]{width:20px;height:20px;min-height:0;accent-color:var(--berry);flex:none;margin:2px 0 0}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:500;font-size:15px;color:var(--ink)}
button,.btn{font:inherit;font-weight:700;font-size:14.5px;background:var(--berry);color:#fff;border:0;border-radius:8px;padding:10px 18px;cursor:pointer;text-decoration:none;display:inline-flex;gap:8px;align-items:center;justify-content:center;min-height:44px;transition:background .15s,box-shadow .15s}
button:hover,.btn:hover{background:var(--berry-d);color:#fff;text-decoration:none}
button:focus-visible,.btn:focus-visible,a:focus-visible{outline:3px solid rgba(59,108,246,.35);outline-offset:2px}
button.ghost,.btn.ghost{background:#fff;color:var(--ink);border:1px solid #d5d8e5}button.ghost:hover,.btn.ghost:hover{background:#f1f3f9;color:var(--ink)}
button.danger{background:#fff;color:var(--red);border:1px solid #f5c2c4}button.danger:hover{background:var(--red-l)}
button.small,.btn.small{padding:5px 12px;font-size:13px;min-height:32px;border-radius:7px}
button.block{width:100%;padding:14px;font-size:16px}
form.inline{display:inline}
.actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:0 14px;align-items:end}
.flash{background:#fff;border:1px solid var(--line);border-left:5px solid var(--blue);padding:12px 16px;border-radius:10px;margin-bottom:18px}
.flash.err{border-left-color:var(--red);background:#fff}
.flash.okay{border-left-color:var(--green)}
details>summary{cursor:pointer;font-weight:700}

/* ---------- client pages ---------- */
.topnav{background:#fff;border-bottom:1px solid var(--line)}
.topnav .in{max-width:1080px;margin:0 auto;padding:12px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.logo{display:flex;align-items:center;gap:10px;font-weight:800;color:var(--ink);font-size:16px}
.logo .mark{width:34px;height:34px;border-radius:9px;background:var(--berry);color:#fff;display:grid;place-items:center;font-size:14px;font-weight:800}
.topnav .safe{display:flex;align-items:center;gap:6px;color:var(--mute);font-size:13px}
.cover{background:linear-gradient(180deg,#eef0ff 0%,#f7f3ff 60%,var(--canvas) 100%);padding:clamp(30px,5vw,56px) 20px clamp(26px,4vw,40px)}
.cover .in{max-width:1080px;margin:0 auto;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:clamp(20px,4vw,48px);align-items:center}
.cover .kicker{display:inline-flex;gap:6px;align-items:center;font-size:13px;font-weight:700;color:var(--berry);background:#fff;border:1px solid #f3cbd9;border-radius:999px;padding:4px 12px;margin:0 0 14px}
.cover h1{font-size:clamp(32px,5vw,50px);line-height:1.05;color:var(--ink)}
.cover p.lede{color:var(--ink2);max-width:46ch;margin:14px 0 0;font-size:17px}
.hero-card{background:#fff;border:1px solid var(--line);border-radius:16px;box-shadow:0 18px 40px rgba(31,36,64,.10);padding:18px;display:grid;gap:10px}
.hero-card .hc-row{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:10px;background:var(--canvas)}
.hero-card .hc-ic{width:36px;height:36px;border-radius:10px;display:grid;place-items:center;color:#fff;flex:none}
.hero-card b{display:block;font-size:14.5px}.hero-card span{font-size:13px;color:var(--mute)}
.ribbon{display:none}
.page{max-width:720px;margin:0 auto;padding:8px 16px 48px;position:relative}
.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:16px}
.step{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:16px;font-size:14px;color:var(--mute);box-shadow:0 1px 3px rgba(31,36,64,.05)}
.step b{display:block;color:var(--ink);font-size:15px;margin:10px 0 2px}
.step .ic{color:#fff;background:var(--blue);border-radius:9px;padding:7px;width:36px;height:36px}
.step:nth-child(2) .ic{background:var(--violet)}.step:nth-child(3) .ic{background:var(--green)}
.rates{display:grid;gap:0}
.rate{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)}
.rate:last-child{border-bottom:0}
.rate .price{font-size:24px;font-weight:800;color:var(--ink)}
.rate .per{font-size:13px;color:var(--mute)}
.rate .soon{display:inline-block;margin-top:3px;font-size:12px;color:#fff;background:var(--orange);border-radius:5px;padding:1px 8px;font-weight:700}
.secure{display:flex;gap:8px;align-items:center;justify-content:center;color:var(--mute);font-size:13.5px;margin-top:14px;text-align:center}
.cardline{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.cardchip{display:flex;align-items:center;gap:14px}
.chip{width:52px;height:36px;border-radius:8px;background:linear-gradient(135deg,var(--ink2),var(--blue));display:grid;place-items:center;color:#fff;font-size:11px;font-weight:800}
.receipt-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.receipt-head .amt{font-size:20px;font-weight:800}
.receipt table td,.receipt table th{padding:9px 8px;border-left:0}
.receipt table th{text-align:left}
footer.foot{text-align:center;color:var(--mute);font-size:13px;padding:0 16px 40px}

/* ---------- dashboard ---------- */
.shell{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh}
.side{background:#1c1830;color:#cfcae0;padding:14px 10px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:1px;overflow-y:auto}
.brand{display:flex;align-items:center;gap:10px;padding:4px 8px 14px;margin-bottom:6px;border-bottom:1px solid rgba(255,255,255,.1)}
.brand .mark{width:36px;height:36px;border-radius:9px;background:var(--berry);color:#fff;display:grid;place-items:center;font-weight:800;font-size:14px;flex:none}
.brand b{display:block;font-size:15.5px;font-weight:800;color:#fff}
.brand span{font-size:12.5px;color:#a9a3c0}
.side .sec{font-size:12px;font-weight:700;color:#8e88a8;padding:14px 10px 4px}
.side a{display:flex;gap:10px;align-items:center;color:#d8d3ea;text-decoration:none;padding:6px 10px;border-radius:7px;font-size:14.5px;font-weight:500}
.side a .ic{opacity:.8}
.side a:hover{background:rgba(255,255,255,.07);text-decoration:none;color:#fff}
.side a.on{background:var(--berry);color:#fff;font-weight:700}.side a.on .ic{opacity:1}
.side form{margin-top:auto;padding-top:12px}
.side button{background:transparent;color:#a9a3c0;border:1px solid rgba(255,255,255,.14);width:100%;justify-content:flex-start;font-weight:600}
.side button:hover{background:rgba(255,255,255,.07);color:#fff}
.bar{background:#fff;border-bottom:1px solid var(--line);padding:9px clamp(16px,3vw,32px);display:flex;justify-content:space-between;align-items:center;gap:12px;position:sticky;top:0;z-index:4}
.bar form{flex:1;max-width:520px}
.bar input{min-height:38px;padding:7px 12px 7px 36px;background:#f4f5fa url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%236b7086' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M21 21l-4.3-4.3'/%3E%3C/svg%3E") no-repeat 12px center;border-color:transparent;font-size:14.5px}
.bar input:focus{background-color:#fff}
.bar .me{display:flex;align-items:center;gap:8px;font-size:13.5px;color:var(--mute)}
.main{padding:24px clamp(16px,3vw,32px) 60px;max-width:1280px;width:100%}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:20px}
.top p{margin:6px 0 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin-bottom:18px}
.tile{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:16px 18px;box-shadow:0 1px 3px rgba(31,36,64,.05);position:relative;overflow:hidden}
.tile .lbl::before{content:"";display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--t,var(--blue));margin-right:7px}
.tile:nth-child(2){--t:var(--green)}.tile:nth-child(3){--t:var(--orange)}.tile.alert{--t:var(--red)}
.tile .lbl{font-size:13px;color:var(--mute);font-weight:700}
.tile .big{display:block;font-size:clamp(24px,2.6vw,30px);font-weight:800;margin:4px 0 2px;color:var(--ink);font-variant-numeric:tabular-nums}
.tile.alert .big{color:var(--red)}
.tile .sub{font-size:13px;color:var(--mute)}
.linkbox{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:#fff;border:1px solid var(--line);color:var(--ink2);border-radius:var(--r);padding:12px 16px;margin-bottom:8px;font-weight:600}
.linkbox code{background:var(--blue-l);color:var(--blue);font-size:13.5px}
.who{display:flex;align-items:center;gap:10px}
.who a{color:var(--ink);font-weight:700}.who a:hover{color:var(--blue)}
.avatar{width:30px;height:30px;border-radius:50%;background:var(--violet-l);color:var(--violet);display:grid;place-items:center;font-size:12px;font-weight:800;flex:none}
.minutes{display:inline-flex;gap:4px;align-items:center}.minutes input{width:64px;min-height:32px;padding:4px 8px;font-size:14px;text-align:right}
td select{min-height:32px;padding:4px 8px;font-size:14px;width:auto}
.empty{background:#fff;border:1px dashed #d5d8e5;border-radius:var(--r);padding:18px;color:var(--mute);text-align:center}
/* booking */
.kinds{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.kind input,.slot input{position:absolute;opacity:0;width:1px;height:1px}
.kind span{display:inline-flex;align-items:center;min-height:44px;padding:8px 16px;border:1px solid #d5d8e5;border-radius:8px;cursor:pointer;font-weight:700;background:#fff}
.kind input:checked+span{background:var(--ink);border-color:var(--ink);color:#fff}
.day{padding:14px 0;border-bottom:1px solid var(--line)}.day:last-of-type{border-bottom:0}
.dayname{font-weight:800;margin-bottom:8px}
.slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}
.slot span{display:flex;align-items:center;justify-content:center;min-height:44px;border:1px solid #d5d8e5;border-radius:8px;cursor:pointer;font-weight:700;font-variant-numeric:tabular-nums;background:#fff;white-space:nowrap;color:var(--blue)}
.slot span:hover{border-color:var(--blue);background:var(--blue-l)}
.slot input:checked+span{background:var(--blue);border-color:var(--blue);color:#fff}
.kind input:focus-visible+span,.slot input:focus-visible+span{outline:3px solid rgba(59,108,246,.35);outline-offset:2px}
.bookline{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.bookline:first-child{padding-top:0}.bookline:last-child{border-bottom:0;padding-bottom:0}
.sched{display:grid;gap:8px}
.sday{background:#fff;border:1px solid var(--line);border-left:6px solid var(--blue);border-radius:var(--r);padding:12px 14px;display:grid;grid-template-columns:150px minmax(0,1fr);gap:10px;align-items:start}
.sday:has(.tchip.booked){border-left-color:var(--violet)}
.sday .dn b{display:block}.sday .dn form{margin-top:6px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.tchip{font:inherit;font-size:13px;font-weight:700;min-height:34px;padding:5px 10px;border-radius:7px;border:0;background:var(--green);color:#fff;display:inline-flex;align-items:center;gap:6px;text-decoration:none;cursor:pointer;font-variant-numeric:tabular-nums}
.tchip:hover{background:#008a58;color:#fff;text-decoration:none}
.tchip.closed{background:#e3e5ee;color:var(--mute);text-decoration:line-through}.tchip.closed:hover{background:#d6d9e6;color:var(--ink)}
.tchip.booked{background:var(--violet)}.tchip.booked:hover{background:#6846f0}
.tchip.busy{background:#c4c7d4;cursor:default}
.tchip.past{opacity:.4;cursor:default}
.tchip.extra{background:#14b8a6}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;color:var(--mute);margin:0 0 12px}
.legend .tchip{min-height:24px;padding:1px 8px;font-size:12px;cursor:default}

@media(max-width:860px){
  .shell{grid-template-columns:1fr}
  .side{position:sticky;height:auto;min-height:0;flex-direction:row;flex-wrap:wrap;align-items:center;align-content:flex-start;padding:8px 10px;gap:2px;z-index:5;overflow:visible}
  .side .sec{display:none}
  .brand{border:0;margin:0;padding:2px 6px 6px 2px;width:100%}.brand span{display:none}
  .side a{padding:6px 8px;font-size:13.5px}.side a .ic{display:none}
  .side form{margin:0 0 0 auto}.side button{width:auto;min-height:34px;padding:5px 10px}
  .bar{position:static}.bar .me{display:none}.bar form{max-width:none}
  .cover .in{grid-template-columns:1fr}
}
@media(max-width:600px){
  .steps{grid-template-columns:1fr}
  .sday{grid-template-columns:1fr}
  td+td,th+th{border-left:0}
  .stack thead,.stack tr:first-child{display:none}
  .stack tr{display:grid;padding:10px 14px;border-bottom:1px solid var(--line)}
  .stack td{border:0;padding:3px 0;display:flex;justify-content:space-between;gap:10px;text-align:right}
  .stack td::before{content:attr(data-l);color:var(--mute);font-size:13px;text-align:left}
  .stack td:empty{display:none}.stack td.num{white-space:normal}
  .stack td.status .pill{width:auto;border-radius:6px;min-height:28px;padding:3px 10px}
  .stack tr.sub{padding-top:0}.stack tr.sub td{display:block;text-align:left}.stack tr.sub td::before{display:none}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const STACK_JS = `new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;const h=c.closest('table').rows[0].cells[i];c.dataset.l=h?h.textContent:''}}).observe(document,{childList:true,subtree:true})`;

const NAV = [
  ['Workspace', [['', 'Overview', 'home'], ['schedule', 'Schedule', 'calendar'], ['calls', 'Calls', 'phone'], ['clients', 'Clients', 'users']]],
  ['Billing', [['sessions', 'In-person & Zoom', 'check'], ['charges', 'Charges', 'card'], ['rates', 'Rates', 'tag']]],
  ['Settings', [['setup', 'Setup', 'gear']]],
];

function head(title) {
  return html`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}"><style>${raw(CSS)}</style><script>${raw(STACK_JS)}</script></head>`;
}

const notices = (flash, error) => html`${flash ? html`<div class="flash okay">${flash}</div>` : ''}${error ? html`<div class="flash err">${error}</div>` : ''}`;

// Dashboard page: white sidebar with coloured icons, slim top bar, board-style content.
export function adminPage({ title, body, active = '', coachName = '', flash, error }) {
  return html`${head(title)}<body><div class="shell">
<nav class="side" aria-label="Dashboard">
<div class="brand"><span class="mark">${initials(coachName) || 'CB'}</span><div><b>Call billing</b><span>${coachName}</span></div></div>
${NAV.map(([sec, items]) => html`<div class="sec">${sec}</div>${items.map(([path, label, ic]) => html`<a href="/admin${path ? `/${path}` : ''}" class="${active === path ? 'on' : ''}">${icon(ic, 17)}${label}</a>`)}`)}
<form method="post" action="/admin/logout"><button>${icon('out', 16)} Log out</button></form>
</nav>
<div><div class="bar"><form method="get" action="/admin/clients" role="search"><input type="search" name="q" placeholder="Search clients by name, phone or email" aria-label="Search clients"></form>
<div class="me"><span class="avatar">${initials(coachName)}</span>${coachName}</div></div>
<main class="main">${notices(flash, error)}${body}</main></div></div></body></html>`.toString();
}

// Client-facing page: white top nav, tinted hero (with an optional card beside the headline), centred content.
export function clientPage({ title, kicker, heading, lede, body, flash, error, aside, brand }) {
  return html`${head(title)}<body>
<header class="topnav"><div class="in"><div class="logo"><span class="mark">${initials(brand || '')}</span>${brand || ''}</div>
<div class="safe">${icon('lock', 14)} Secure</div></div></header>
<section class="cover"><div class="in"><div>${kicker ? html`<p class="kicker">${kicker}</p>` : ''}<h1>${heading}</h1>${lede ? html`<p class="lede">${lede}</p>` : ''}</div>
${aside ? html`<div>${aside}</div>` : ''}</div></section>
<main class="page">${notices(flash, error)}${body}</main>
<footer class="foot">${icon('lock', 14)} Card details are handled by Stripe and never stored on this site.<br><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></footer>
</body></html>`.toString();
}

// Plain centred page (login).
export function page({ title, body, flash, error }) {
  return html`${head(title)}<body>
<section class="cover"><div class="in" style="grid-template-columns:1fr;max-width:440px"><div><p class="kicker">Private dashboard</p><h1>Call billing</h1></div></div></section>
<main class="page" style="max-width:440px">${notices(flash, error)}${body}</main></body></html>`.toString();
}

export const initials = (name) => String(name || '?').replace(/^(dr|mr|mrs|ms)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
