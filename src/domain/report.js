/**
 * KIBO KPI Studio — report engine (pure, no DOM, no Vue).
 *
 * Port of the "Rapport" module of the original single-file app (REP_* / rep* functions):
 *   reportPeriod / reportAnchors   period resolution ('2026-10' | '2026-Q3' | '2026')
 *   buildReportData                every number/series/table the slides need (JSON, = frozen snapshot)
 *   reportSlides                   ordered slide models (charts params + editable sections)
 *   reportSections                 flat list of editable text sections [{key, slide, title, defaultHtml}]
 *   reportDigest                   compact text + JSON summary for an LLM
 *
 * The French analysis texts are generated exactly as in the original (repGrowth, repImpr, repVisits,
 * repEngPost, repGroupEng, repReco, repDesign, repConclusion). The original paginated text columns by
 * measuring the DOM (REP_H = 436px); here pagination is estimated from text length so that page count —
 * and therefore section keys — are deterministic in the browser AND in Deno Edge Functions. The viewer
 * may further shrink the font of a slide if the real text overflows (visual only, keys unchanged).
 *
 * Section keys are the original ones (`growth:0:L`, `concl:S`, `des2:r`, …) so legacy edits still apply.
 */
import { isNum, uniq, fmt0, fmt1 } from './utils.js';
import { mLabel, mNow } from './fields.js';
import { deriveFields, entityList, comparePeriod } from './aggregate.js';

/* =====================================================================
   Template constants (KIBO report palette — kept from the original)
   ===================================================================== */
export const REP_NETS = ['LinkedIn', 'Facebook', 'Instagram', 'TikTok'];
export const REP_COL = ['#050b1f', '#cfc5a8', '#3a4a45', '#032b43', '#ff9800', '#4f3489', '#5a1424', '#0022cc', '#7d8f9c', '#b5651d', '#2e8b57', '#c2185b', '#00838f', '#8d6e63', '#6a1b9a', '#455a64', '#9e9d24', '#d84315'];
export const REP_NETCOL = { LinkedIn: '#003a7d', Facebook: '#0a66ff', Instagram: '#e936a7', TikTok: '#000000' };
/** Usable height (px) of a text column on a 1280×720 slide. */
export const REP_H = 436;
export const REPORT_KINDS = [['month', 'Mensuel'], ['quarter', 'Trimestriel'], ['year', 'Annuel']];
const DATA_VERSION = 1;

/* =====================================================================
   Small writing helpers (identical to the original)
   ===================================================================== */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Plain text of an HTML fragment (regex based, no DOM). */
export const htmlToText = (h) => String(h ?? '')
  .replace(/<\/(li|p|h\d|div)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();

const rsum = (a) => a.reduce((x, y) => x + y, 0);
const jf = (a, w = 'et') => (a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' ' + w + ' ' + a[a.length - 1]);
const deN = (n) => (/^[AEIOUYÉÈH]/i.test(n) ? 'd’' : 'de ') + n;
const capF = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pcF = (v) => fmt0(Math.round(v * 100)) + ' %';
const plu = (n, s, p) => (n > 1 ? p : s);
function dtxt(cur, prev, ref) {
  if (!isNum(prev) || prev <= 0 || !isNum(cur)) return '';
  const d = (cur - prev) / prev * 100;
  return ` (${d >= 0 ? '+' : '−'}${fmt1(Math.abs(d))} % vs ${ref})`;
}
const delta = (cur, prev) => (isNum(prev) && prev > 0 ? (cur - prev) / prev * 100 : null);

/* =====================================================================
   Period
   ===================================================================== */
const pad = (n) => String(n).padStart(2, '0');
/** Anchor month 'YYYY-MM' of a period key or month ('2026-Q3' → '2026-07', '2026' → '2026-01'). */
export function anchorOf(v) {
  const s = String(v ?? '');
  let m;
  if ((m = /^(\d{4})-(\d{2})$/.exec(s))) return s;
  if ((m = /^(\d{4})-Q([1-4])$/i.exec(s))) return `${m[1]}-${pad((+m[2] - 1) * 3 + 1)}`;
  if ((m = /^(\d{4})$/.exec(s))) return `${m[1]}-01`;
  return null;
}
/** Canonical period key for a kind + anchor month: '2026-10' | '2026-Q3' | '2026'. */
export function periodKeyOf(kind, anchor) {
  const a = anchorOf(anchor) || mNow(), [y, m] = a.split('-').map(Number);
  if (kind === 'quarter') return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
  if (kind === 'year') return String(y);
  return a;
}
/**
 * Report period (repPeriod in the original).
 * @param {'month'|'quarter'|'year'} kind
 * @param {string} anchor 'YYYY-MM' or a period key ('2026-Q3', '2026'); defaults to the current month.
 * @returns {{kind, anchor, months:string[], prev:string[], label, word, ref, periodKey, legacyKey}}
 */
export function reportPeriod(kind = 'month', anchor) {
  const k = ['month', 'quarter', 'year'].includes(kind) ? kind : 'month';
  const a = anchorOf(anchor) || mNow();
  const p = comparePeriod(a, k);
  return { kind: k, anchor: p.anchor, months: p.months, prev: p.prev, label: p.label, word: p.word, ref: p.ref, periodKey: periodKeyOf(k, a), legacyKey: k + ':' + p.months[0] };
}
/**
 * Options of the anchor selector (repAnchors). Months with data first-class; the current month and the
 * selected anchor are always present. Most recent first.
 * @param {string[]} months months that have data
 * @param {'month'|'quarter'|'year'} kind
 * @param {{anchor?:string, now?:string}} [o]
 * @returns {{value:string, periodKey:string, label:string, hasData:boolean}[]} value = anchor month
 */
export function reportAnchors(months = [], kind = 'month', o = {}) {
  const has = new Set(months);
  const ms = uniq([...months, ...(o.anchor ? [anchorOf(o.anchor)] : []), o.now || mNow()].filter(Boolean)).sort().reverse();
  if (kind === 'quarter') {
    const seen = new Map();
    for (const m of ms) {
      const [y, mm] = m.split('-'), q = Math.floor((+mm - 1) / 3), k = `${y}-Q${q + 1}`;
      if (!seen.has(k)) seen.set(k, { value: `${y}-${pad(q * 3 + 1)}`, periodKey: k, label: `T${q + 1} ${y}`, hasData: false });
      if (has.has(m)) seen.get(k).hasData = true;
    }
    return [...seen.values()];
  }
  if (kind === 'year') {
    const ys = uniq(ms.map((m) => m.slice(0, 4)));
    return ys.map((y) => ({ value: y + '-01', periodKey: y, label: 'Année ' + y, hasData: months.some((m) => m.startsWith(y)) }));
  }
  return ms.map((m) => ({ value: m, periodKey: m, label: mLabel(m) + (has.has(m) ? '' : ' (aucune donnée)'), hasData: has.has(m) }));
}

/* =====================================================================
   Data (repData) — JSON-serialisable, doubles as the frozen snapshot
   ===================================================================== */
/**
 * @param {{records:any[], members?:any[], entities?:string[], networks?:string[], targetCtx?:any, settings?:any, derive?:Function}} input
 * @param {'month'|'quarter'|'year'} kind
 * @param {string} periodKey '2026-10' | '2026-Q3' | '2026' (or an anchor month). Defaults to the latest month with data.
 */
export function buildReportData(input = {}, kind = 'month', periodKey) {
  const records = input.records || [], derive = input.derive || deriveFields;
  const networks = input.networks || [];
  const latest = records.reduce((m, r) => (r.month > m ? r.month : m), '');
  const P = reportPeriod(kind, periodKey || latest || mNow());
  const inM = (ms) => (r) => ms.includes(r.month);
  const social = records.filter((r) => r.type === 'social'), design = records.filter((r) => r.type === 'design');
  const soc = social.filter(inM(P.months)), des = design.filter(inM(P.months));
  const socP = social.filter(inM(P.prev)), desP = design.filter(inM(P.prev));
  const order = entityList(input.entities || [], records);
  const ents = order.filter((e) => soc.some((r) => r.entity === e) || des.some((r) => r.entity === e));
  const nets = [...REP_NETS.filter((n) => networks.includes(n)), ...networks.filter((n) => !REP_NETS.includes(n))];
  const mat = (rs, f) => {
    const M = {}; ents.forEach((e) => { M[e] = {}; nets.forEach((n) => { M[e][n] = 0; }); });
    for (const r of rs) { if (!M[r.entity] || M[r.entity][r.network] === undefined) continue; const v = f(derive(r)); if (isNum(v)) M[r.entity][r.network] += v; }
    return M;
  };
  const D = {
    v: DATA_VERSION, kind: P.kind, periodKey: P.periodKey, period: P,
    company: typeof input.settings?.company === 'string' && input.settings.company ? input.settings.company : 'KIBO',
    ents, nets, hasSoc: soc.length > 0, hasDes: des.length > 0, hasPrev: socP.length > 0, hasPrevDes: desP.length > 0,
    counts: { social: soc.length, design: des.length, socialPrev: socP.length, designPrev: desP.length },
  };
  D.colors = Object.fromEntries(ents.map((e) => [e, REP_COL[order.indexOf(e) % REP_COL.length]]));
  D.sents = ents.filter((e) => soc.some((r) => r.entity === e));
  D.G = mat(soc, (d) => d.newFollowers); D.I = mat(soc, (d) => d.impressions); D.V = mat(soc, (d) => d.pageVisits); D.IA = mat(soc, (d) => d.interactions);
  D.PO = mat(soc, (d) => (isNum(d.interactions) ? d.postsPublished : null));
  D.E = {}; ents.forEach((e) => { D.E[e] = {}; nets.forEach((n) => { D.E[e][n] = D.PO[e][n] > 0 ? D.IA[e][n] / D.PO[e][n] : 0; }); });
  D.Gp = mat(socP, (d) => d.newFollowers); D.Ip = mat(socP, (d) => d.impressions); D.Vp = mat(socP, (d) => d.pageVisits); D.IAp = mat(socP, (d) => d.interactions);
  D.dd = {}; ents.forEach((e) => { D.dd[e] = { total: 0, clean: 0 }; });
  for (const r of des) { const d = derive(r), x = D.dd[r.entity]; if (!x || !isNum(d.visualsTotal)) continue; x.total += d.visualsTotal; if (isNum(d.noMajorRetouch)) x.clean += d.noMajorRetouch; }
  D.dents = ents.filter((e) => D.dd[e].total > 0);
  D.desTotal = rsum(D.dents.map((e) => D.dd[e].total)); D.desClean = rsum(D.dents.map((e) => D.dd[e].clean));
  D.desPrev = { total: 0, clean: 0 };
  for (const r of desP) { const d = derive(r); if (isNum(d.visualsTotal)) { D.desPrev.total += d.visualsTotal; if (isNum(d.noMajorRetouch)) D.desPrev.clean += d.noMajorRetouch; } }
  return D;
}

/** Adds the helper functions of the original D object (not serialised). */
function ctxOf(data) {
  const D = { ...data, P: data.period };
  D.col = (e) => (data.colors && data.colors[e]) || REP_COL[0];
  D.rowT = (M, e) => rsum(D.nets.map((n) => (M[e] && M[e][n]) || 0));
  D.colT = (M, n, list = D.sents) => rsum(list.map((e) => (M[e] && M[e][n]) || 0));
  D.grand = (M, list = D.sents) => rsum(list.map((e) => D.rowT(M, e)));
  return D;
}

/* =====================================================================
   Analysis texts (verbatim port)
   ===================================================================== */
function repCh(D, M, o) {
  const ents = D.sents, nets = D.nets, colT = (n) => D.colT(M, n), grand = rsum(nets.map(colT));
  const items = [];
  for (const n of [...nets].sort((a, b) => colT(b) - colT(a))) {
    const rk = ents.filter((e) => M[e][n] > 0).sort((a, b) => M[b][n] - M[a][n]);
    if (!rk.length) { items.push({ t: n + ' :', sub: [o.unused(n)] }); continue; }
    const v1 = M[rk[0]][n], sub = [o.top(rk[0], n, v1, v1 / colT(n))];
    const mids = rk.slice(1).filter((e) => M[e][n] >= 0.25 * v1).slice(0, 3), weak = rk.slice(1).filter((e) => !mids.includes(e));
    const none = ents.filter((e) => M[e][n] === 0);
    if (mids.length) sub.push(o.mids(mids, n));
    if (weak.length) sub.push(o.weak(weak, n));
    if (none.length) sub.push(o.none(none, n));
    const note = o.note && o.note(n, colT(n) / (grand || 1), rk);
    if (note) sub.push(note);
    items.push({ t: n + ' :', sub });
  }
  return items;
}

function repGrowth(D) {
  const { sents: ents, nets, G, Gp, P } = D, rowT = (e) => D.rowT(G, e), colT = (n) => D.colT(G, n), grand = D.grand(G);
  if (!grand) return { left: ['Aucun nouvel abonné n’a été enregistré sur la période.'], right: [], concl: '' };
  const prevT = D.grand(Gp), netsDesc = [...nets].sort((a, b) => colT(b) - colT(a)), top = netsDesc[0];
  const bestOf = (e) => [...nets].sort((a, b) => G[e][b] - G[e][a]);
  const allTop = ents.filter((e) => rowT(e) > 0).every((e) => bestOf(e)[0] === top);
  const sorted = [...ents].sort((a, b) => rowT(b) - rowT(a));
  const desc = (e) => {
    const t = rowT(e); if (!t) return { k: 'none' };
    const sh = t / grand, best = bestOf(e).filter((n) => G[e][n] > 0);
    const rel = (n) => { const mx = Math.max(...ents.map((x) => G[x][n])); return mx ? G[e][n] / mx : 0; };
    if (sh >= 0.35 && t >= 1.5 * rowT(sorted[1] || e)) return { s: `${e} domine très largement, surtout sur ${jf(best.filter((n, i) => i === 0 || G[e][n] >= 0.3 * G[e][best[0]]).slice(0, 2))}.` };
    if (sh < 0.04 || t < 5) return { k: 'marginal' };
    const strong = nets.filter((n) => rel(n) >= 0.5 && G[e][n] > 0), mid = nets.filter((n) => rel(n) >= 0.2 && rel(n) < 0.5 && G[e][n] > 0);
    const weak = nets.filter((n) => rel(n) > 0 && rel(n) < 0.2), none = nets.filter((n) => G[e][n] === 0);
    if (strong.length) return { s: `${e} affiche une croissance ${sh >= 0.12 ? 'solide' : 'notable'} ${strong.length < nets.length ? 'mais ' : ''}concentrée principalement sur ${jf(strong)}.` };
    const parts = [];
    if (weak.length) parts.push(`une croissance ${weak.every((n) => rel(n) < 0.05) ? 'quasi nulle' : 'faible'} sur ${jf(weak)}`);
    if (mid.length) parts.push(`un léger progrès sur ${jf(mid)}`);
    if (none.length) parts.push(`aucune activité sur ${jf(none)}`);
    return { s: `${e} a ${jf(parts)}.` };
  };
  const left = [`Au total, ${fmt0(grand)} nouveaux abonnés sur la période${D.hasPrev ? dtxt(grand, prevT, P.ref) : ''}.`,
    `${top} est ${colT(top) / grand > 0.6 ? 'de loin ' : ''}le principal moteur de croissance${allTop ? ' pour toutes les entités' : ''}.`];
  const ds = sorted.map((e) => ({ e, d: desc(e) }));
  ds.filter((x) => x.d.s).forEach((x) => left.push(x.d.s));
  const marg = ds.filter((x) => x.d.k === 'marginal').map((x) => x.e), zero0 = ds.filter((x) => x.d.k === 'none').map((x) => x.e);
  if (marg.length) left.push(`${jf(marg)} ${plu(marg.length, 'reste marginal', 'restent marginaux')} sur l’ensemble des plateformes.`);
  if (zero0.length) left.push(`${jf(zero0)} ${plu(zero0.length, 'n’affiche', 'n’affichent')} aucune croissance de communauté.`);
  const right = repCh(D, G, {
    top: (e, n, v, sh) => (v >= 15 ? `${e} connaît une ${sh >= 0.5 ? 'très forte' : 'forte'} progression (${fmt0(v)} nouveaux abonnés)${n === 'LinkedIn' ? ', ce qui confirme un positionnement B2B efficace' : ''}.` : `${e} est en tête avec ${fmt0(v)} nouveau${v > 1 ? 'x' : ''} abonné${v > 1 ? 's' : ''}.`),
    mids: (l) => `${jf(l)} ${plu(l.length, 'suit', 'suivent')} avec une croissance notable mais inférieure.`,
    weak: (l) => `${jf(l)} ${plu(l.length, 'progresse', 'progressent')} faiblement.`,
    none: (l) => `Aucune croissance pour ${jf(l)}.`,
    note: (n, sh) => (sh < 0.1 ? 'Croissance faible et peu structurante pour l’instant.' : ''),
    unused: (n) => (n === 'TikTok' ? `${n} n’est pas utilisé : aucune activité sur la période.` : `Aucune croissance sur ${n} sur la période.`),
  });
  const second = netsDesc[1], best2 = second ? ents.filter((e) => G[e][second] > 0).sort((a, b) => G[b][second] - G[a][second])[0] : null;
  return { left, right, concl: `${top} est le canal prioritaire pour l’acquisition${second && colT(second) > 0 ? `, tandis que ${second} est une opportunité secondaire${best2 ? ', surtout pour ' + best2 : ''}` : ''}.` };
}

function repImpr(D) {
  const { sents: ents, nets, I, Ip, P } = D, rowT = (e) => D.rowT(I, e), grand = D.grand(I);
  if (!grand) return { left: ['Aucune impression n’a été enregistrée sur la période.'], right: [], concl: '' };
  const sorted = [...ents].sort((a, b) => rowT(b) - rowT(a)), e1 = sorted[0], sh1 = rowT(e1) / grand;
  const left = [`${fmt0(grand)} impressions au total${D.hasPrev ? dtxt(grand, D.grand(Ip), P.ref) : ''}.`,
    `${e1} génère ${sh1 >= 0.4 ? 'l’essentiel' : 'la plus grande part'} de la visibilité globale (${pcF(sh1)} du total), tous canaux confondus.`];
  let gapNet = null, gapR = 2;
  for (const n of nets) { const others = Math.max(0, ...ents.filter((x) => x !== e1).map((x) => I[x][n])); const r = others ? I[e1][n] / others : (I[e1][n] > 0 ? 99 : 0); if (r > gapR) { gapR = r; gapNet = n; } }
  if (gapNet && ents.length > 1) left.push(`L’écart entre ${e1} et les autres entités est particulièrement marqué sur ${gapNet}.`);
  for (const e of sorted.slice(1)) {
    const ns = [...nets].sort((a, b) => I[e][b] - I[e][a]), pos = ns.filter((n) => I[e][n] > 0), zero = ns.filter((n) => I[e][n] === 0);
    if (!pos.length) { left.push(`${e} : aucune impression enregistrée.`); continue; }
    left.push(`${e} : ${pos[0]} ${pos.length > 1 && I[e][pos[0]] >= 2 * I[e][pos[1]] ? 'domine largement' : 'est en tête'} avec ${fmt0(I[e][pos[0]])} impressions${pos.length > 1 ? ', suivi ' + jf(pos.slice(1).map(deN)) : ''}${zero.length ? ` (${jf(zero)}${plu(zero.length, ' absent', ' absents')})` : ''}.`);
  }
  const right = repCh(D, I, {
    top: (e, n, v, sh) => `${e} concentre le plus d’impressions sur ${n} (${fmt0(v)}${sh >= 0.4 ? ', soit ' + pcF(sh) + ' du canal' : ''}).`,
    mids: (l) => `Fort volume d’impressions aussi pour ${jf(l)}.`,
    weak: (l) => `Volume plus modéré pour ${jf(l)}.`,
    none: (l) => `Aucune impression pour ${jf(l)}.`,
    note: (n, sh) => (sh >= 0.45 ? `${n} est le principal générateur d’impressions du groupe.` : sh < 0.08 ? 'Présence encore très limitée.' : ''),
    unused: (n) => (n === 'TikTok' ? `${n} n’est pas utilisé et représente une opportunité à explorer pour toucher de nouvelles audiences plus jeunes.` : `Aucune impression sur ${n} sur la période.`),
  });
  const bestNet = [...nets].sort((a, b) => I[e1][b] - I[e1][a])[0];
  return { left, right, concl: `La visibilité est largement portée par ${e1}, avec ${bestNet} comme levier de portée majeur.` };
}

function repVisits(D) {
  const { sents: ents, nets, V, I, Vp, P } = D, rowT = (e) => D.rowT(V, e), grand = D.grand(V);
  if (!grand) return { left: ['Aucune visite de page n’a été enregistrée sur la période.'], right: [], concl: '' };
  const sorted = [...ents].sort((a, b) => rowT(b) - rowT(a)), e1v = sorted[0];
  const e1i = [...ents].sort((a, b) => D.rowT(I, b) - D.rowT(I, a))[0];
  const left = [`${fmt0(grand)} visites de pages au total${D.hasPrev ? dtxt(grand, D.grand(Vp), P.ref) : ''}.`];
  left.push(e1v !== e1i ? `${e1v} génère plus de trafic que ${e1i}, malgré une audience plus réduite en termes d’impressions.` : `${e1v} génère à la fois le plus d’impressions et le plus de visites.`);
  const lag = ents.filter((e) => rowT(e) / grand < 0.03 && e !== e1v);
  if (lag.length) left.push(`${jf(lag)} ${plu(lag.length, 'reste', 'restent')} très en retrait en termes de visites.`);
  const topNet = (e) => [...nets].sort((a, b) => V[e][b] - V[e][a])[0];
  const byNet = {}; ents.filter((e) => rowT(e) > 0).forEach((e) => { (byNet[topNet(e)] = byNet[topNet(e)] || []).push(e); });
  const lead = Object.keys(byNet).sort((a, b) => byNet[b].length - byNet[a].length);
  lead.slice(0, 2).forEach((n, i) => {
    const inact = ents.filter((e) => V[e][n] === 0);
    left.push(`${n} ${i === 0 ? 'reste le canal générant le plus de visites' : 'génère le plus de visites'} pour ${jf(byNet[n])}${inact.length && inact.length < ents.length ? `, tandis que ${jf(inact)} ${plu(inact.length, 'semble moins actif', 'semblent moins actifs')} sur ce canal` : ''}.`);
  });
  const others = nets.filter((n) => !lead.slice(0, 2).includes(n) && D.colT(V, n) > 0);
  if (others.length) left.push(`${jf(others)} ${plu(others.length, 'génère', 'génèrent')} des visites plus modestes mais stables.`);
  const right = repCh(D, V, {
    top: (e, n, v) => `${e} est leader sur ${n} avec ${fmt0(v)} visites${n === 'LinkedIn' ? ', ce qui indique une audience plus qualifiée' : ''}.`,
    mids: (l) => `Bon niveau de visites pour ${jf(l)}.`,
    weak: (l) => `Visites plus faibles pour ${jf(l)}.`,
    none: (l) => `Aucune visite pour ${jf(l)}.`,
    note: (n, sh) => (sh < 0.08 ? 'Canal encore peu générateur de trafic.' : ''),
    unused: (n) => `Aucune visite générée par ${n} sur la période.`,
  });
  const ratio = (e) => (D.rowT(I, e) > 0 ? rowT(e) / D.rowT(I, e) : 0);
  const rk = [...ents].filter((e) => D.rowT(I, e) > 0).sort((a, b) => ratio(b) - ratio(a));
  let concl = '';
  if (rk.length) {
    const rn = (e) => [...nets].filter((n) => I[e][n] > 0).sort((a, b) => V[e][b] / I[e][b] - V[e][a] / I[e][a]);
    const a = rk[0], b = rk[1];
    concl = `${a} transforme mieux sa visibilité en visites${rn(a).length ? ', surtout sur ' + jf(rn(a).slice(0, 2)) : ''}${b ? `, tandis que ${b} performe davantage sur ${rn(b)[0] || 'ses canaux principaux'}` : ''}.`;
  }
  return { left, right, concl };
}

function repEngPost(D) {
  const { sents: ents, nets, E } = D, tot = (e) => rsum(nets.map((n) => E[e][n]));
  const act = ents.filter((e) => tot(e) > 0).sort((a, b) => tot(b) - tot(a));
  if (!act.length) return { left: ['Aucun engagement n’a été enregistré sur la période.'], right: [] };
  const bestN = (e) => [...nets].sort((a, b) => E[e][b] - E[e][a]);
  const e1 = act[0], e2 = act[1], mid = act[Math.floor(act.length / 2)], last = act.at(-1);
  const left = [];
  left.push(`${e1} affiche un engagement moyen ${e2 && tot(e1) >= 2 * tot(e2) ? 'extrêmement élevé' : 'élevé'}, ${e2 && tot(e1) >= 1.3 * tot(e2) ? 'largement ' : ''}supérieur aux autres entités${bestN(e1)[0] ? ' sur ' + bestN(e1)[0] : ''}.`);
  if (act.length > 2 && mid !== e1 && mid !== last) left.push(`${mid} se situe à un niveau intermédiaire où l’engagement est important sur ${jf(bestN(mid).filter((n) => E[mid][n] > 0).slice(0, 2))}.`);
  if (act.length > 1) left.push(`${last} montre un engagement très faible${bestN(last).filter((n) => E[last][n] > 0).length ? ' sur ' + jf(bestN(last).filter((n) => E[last][n] > 0)) : ''}.`);
  const mean = (n) => { const v = act.filter((e) => E[e][n] > 0).map((e) => E[e][n]); return v.length ? rsum(v) / v.length : 0; };
  const nd = [...nets].sort((a, b) => mean(b) - mean(a)), act2 = nd.filter((n) => mean(n) > 0);
  if (act2.length >= 2) {
    const l = act.filter((e) => act2.slice(0, 2).includes(bestN(e)[0]));
    left.push(`${act2[0]} et ${act2[1]} sont globalement les canaux les plus engageants${l.length ? ' pour ' + jf(l) : ''}.`);
  }
  if (act2[2]) { const l = act.filter((e) => E[e][act2[2]] > 0); if (l.length) left.push(`${act2[2]} produit un engagement modéré mais stable pour ${jf(l)}.`); }
  const unused = nets.filter((n) => D.colT(E, n) === 0);
  if (unused.length) left.push(`${jf(unused)} ${plu(unused.length, 'est inexploité', 'sont inexploités')} : aucun engagement enregistré sur la période.`);
  const nA = act.length, topK = Math.max(1, Math.ceil(nA * 0.15)), highK = Math.max(topK, Math.ceil(nA * 0.45)), lowK = nA - Math.ceil(nA * 0.25);
  const right = ents.map((e) => {
    const i = act.indexOf(e); if (i < 0) return { t: e + ' :', sub: ['Aucun engagement enregistré sur la période.'] };
    const b = bestN(e).filter((n) => E[e][n] > 0);
    let p;
    if (i < topK) p = `Engagement très fort, principalement porté par ${b[0]}${b.length > 1 ? ', avec des compléments sur ' + jf(b.slice(1)) : ''}.`;
    else if (i >= lowK && nA > 3) p = 'Faible traction, suggérant un besoin de revoir le contenu ou la fréquence de publication.';
    else if (i < highK) p = b.length > 1 ? `${b[0]} est la force de la marque. ${capF(b[1])} peut être optimisé${b[2] ? ', ' + b[2] + ' reste faible' : ''}.` : `${b[0]} est la force de la marque.`;
    else p = 'Engagement réparti mais plus modéré.';
    return { t: e + ' :', sub: [p] };
  });
  return { left, right };
}

function repGroupEng(D) {
  const { sents: ents, nets, G, I, V, E, IA } = D, tot = (e) => D.rowT(IA, e), grand = D.grand(IA);
  if (!grand) return { items: ['Aucune interaction n’a été enregistrée sur la période.'] };
  const sorted = [...ents].sort((a, b) => tot(b) - tot(a)), e1 = sorted[0];
  const rank = (M, e, f = (x) => D.rowT(M, x)) => [...ents].sort((a, b) => f(b) - f(a)).indexOf(e) + 1;
  const eTot = (e) => rsum(nets.map((n) => E[e][n])), eBest = [...ents].sort((a, b) => eTot(b) - eTot(a))[0];
  const lead = (M, e) => [...nets].sort((a, b) => M[e][b] - M[e][a])[0];
  const items = [], used = new Set([e1]), sh1 = tot(e1) / grand;
  const s1 = [];
  if (rank(G, e1) === 1) s1.push(`Première source de croissance de communauté${lead(G, e1) ? ', très largement portée par ' + lead(G, e1) : ''}.`);
  if (rank(I, e1) === 1) s1.push(`Volumes d’impressions les plus élevés${lead(I, e1) ? ', en particulier sur ' + lead(I, e1) : ''}.`);
  if (rank(V, e1) <= 2) s1.push('Génère également un volume important de visites de pages, confirmant sa capacité à transformer la visibilité en trafic.');
  s1.push(`Sa part ${sh1 >= 0.5 ? 'majoritaire' : 'importante'} de l’engagement total (${pcF(sh1)}) s’explique par son volume${eBest !== e1 ? `, même si son engagement moyen par publication reste plus modéré que celui de ${eBest}` : ''}.`);
  items.push({ t: `${e1} s’impose comme le pilier central du dispositif social :`, sub: s1 });
  if (eBest !== e1 && tot(eBest) / grand >= 0.05) {
    used.add(eBest);
    items.push({ t: `${eBest} :`, sub: [`Engagement moyen par publication très élevé, le plus fort du groupe${lead(E, eBest) ? ', porté par ' + lead(E, eBest) : ''}.`, 'Volumes d’impressions et de visites inférieurs, mais une contribution significative à l’engagement global grâce à la qualité et à l’intensité des interactions, plus qu’au volume de diffusion.'] });
  }
  const rest = sorted.filter((e) => !used.has(e)), n = rest.length;
  if (n) {
    const lag = rest.filter((e) => tot(e) / grand < 0.02 || rest.indexOf(e) >= n - Math.max(1, Math.floor(n * 0.2)));
    const lagSet = new Set(n > 2 ? lag : []);
    const body = rest.filter((e) => !lagSet.has(e)), mid = body.slice(0, Math.ceil(body.length * 0.6)), weak = body.slice(mid.length);
    if (mid.length) items.push({ t: `${jf(mid)} ${plu(mid.length, 'présente', 'présentent')} des performances homogènes et modérées :`, sub: ['Croissance de communauté faible mais régulière.', `Impressions et visites concentrées principalement sur ${jf([...nets].sort((a, b) => D.colT(I, b, mid) - D.colT(I, a, mid)).filter((x) => D.colT(I, x, mid) > 0).slice(0, 2))}.`, 'Engagement moyen par publication relativement stable, sans pic marqué.'] });
    if (weak.length) items.push({ t: `${jf(weak)} :`, sub: ['Croissance de communauté limitée et engagement moyen faible, traduisant une difficulté à convertir la visibilité en interactions durables.', 'Potentiel d’optimisation fort sur les formats et la ligne éditoriale.'] });
    if (lagSet.size) items.push({ t: `${jf([...lagSet])} ${plu(lagSet.size, 'apparaît', 'apparaissent')} comme ${plu(lagSet.size, 'l’entité la plus', 'les entités les plus')} en retrait :`, sub: ['Faibles volumes sur l’ensemble des indicateurs (croissance, impressions, visites).', 'Engagement moyen bas, traduisant un manque d’attractivité ou d’adéquation des contenus.'] });
  }
  return { items };
}

/** Recommendations for one entity → {html, est(f)} (html block inserted in a column). */
function repReco(D, e) {
  const { sents, nets, G, I, V, IA, E } = D, li = (a) => a.map((x) => `<li>${esc(x)}</li>`).join('');
  const share = (M, n) => { const t = D.rowT(M, e); return t ? M[e][n] / t : 0; };
  const comp = (n) => (share(G, n) + share(I, n) + share(IA, n)) / 3;
  const ranked = [...nets].sort((a, b) => comp(b) - comp(a)), prio = ranked.filter((n) => comp(n) >= 0.12).slice(0, 3);
  if (!prio.length) return null;
  const maxOf = (M) => Math.max(...nets.map((n) => M[e][n]));
  const med = (n) => { const v = sents.map((x) => E[x][n]).filter((x) => x > 0).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  const b = [], n1 = prio[0], leads = [];
  if (G[e][n1] > 0 && G[e][n1] === maxOf(G)) leads.push('le premier levier de croissance de communauté');
  if (I[e][n1] > 0 && I[e][n1] === maxOf(I)) leads.push('un canal fort en impressions');
  if (E[e][n1] > 0 && E[e][n1] === maxOf(E)) leads.push('le canal le plus engageant');
  b.push(`${n1} est ${jf(leads) || 'le canal principal de la marque'}.`);
  if (prio[1]) b.push(share(I, prio[1]) >= 0.35 && share(V, prio[1]) < 0.25 ? `${prio[1]} génère un volume d’impressions très élevé et constitue un excellent levier de notoriété et de visibilité.` : `${prio[1]} est un canal secondaire pour la visibilité et l’engagement, utile pour diversifier la communication.`);
  if (prio[2]) b.push(`${prio[2]} : complément utile à entretenir sans en faire une priorité.`);
  const rest = nets.filter((n) => !prio.includes(n));
  if (rest.length) b.push(`${jf(rest)} : ${rest.every((n) => comp(n) === 0) ? 'pas prioritaire pour le moment' : 'faible impact actuellement, opportunité à plus long terme'}.`);
  const base = {
    LinkedIn: ['Publier des contenus à forte valeur ajoutée : études de cas clients, analyses sectorielles, articles d’experts.', 'Encourager la prise de parole des collaborateurs pour renforcer la crédibilité et élargir la portée.'],
    Instagram: ['Produire des contenus visuels simples et impactants : infographies, mini-vidéos explicatives, highlights.', 'Expérimenter des formats courts (Reels) et des stories interactives pour augmenter l’engagement.'],
    Facebook: ['Relayer les actualités et événements avec des visuels adaptés pour entretenir l’audience existante.'],
    TikTok: ['Tester quelques formats courts (coulisses, conseils rapides) avant tout investissement plus lourd.'],
  };
  const acts = {};
  for (const n of prio.slice(0, 2)) {
    const a = [...(base[n] || ['Maintenir une présence régulière avec des contenus adaptés au canal.'])];
    const m = med(n);
    if (m && E[e][n] > 0 && E[e][n] < 0.7 * m) a.push('Créer des posts interactifs (questions, sondages, carrousels pédagogiques) pour générer plus de commentaires et de partages.');
    else if (m && E[e][n] >= 1.5 * m) a.push('Maintenir la stratégie actuelle : l’engagement est nettement supérieur à la moyenne du groupe.');
    if (share(I, n) >= 0.3 && share(V, n) < 0.15 && I[e][n] > 0) a.push('Ajouter des appels à l’action (liens, highlights, CTA) pour transformer la visibilité en visites et en leads.');
    const gmax = Math.max(...sents.map((x) => G[x][n]));
    if (gmax && G[e][n] < 0.2 * gmax) a.push('Augmenter la fréquence de publication et animer la communauté pour accélérer la croissance d’abonnés.');
    acts[n] = a.slice(0, 2);
  }
  const prioTxt = `Priorités canaux : ${jf(prio)}.`;
  const html = `<h4>Pour ${esc(e)}</h4><p class="rp-p">${esc(prioTxt)}</p><ul>${li(b)}</ul><p class="rp-p">Actions recommandées</p>${Object.keys(acts).map((n) => `<p class="rp-p rp-net">${esc(n)}</p><ul>${li(acts[n])}</ul>`).join('')}`;
  const est = (side, f) => {
    const fs = 13.5 * f, lh = fs * 1.5, w = COL_W[side];
    let h = 14.5 * f * 1.5 + 6;                                             // h4
    h += 8 + estLines(prioTxt, w, fs) * lh;                                 // p.rp-p
    h += 4 + rsum(b.map((x) => estLines(x, w - 20, fs) * lh + 3));          // ul
    h += 8 + lh;                                                            // "Actions recommandées"
    for (const n of Object.keys(acts)) h += 6 + lh + 4 + rsum(acts[n].map((x) => estLines(x, w - 20, fs) * lh + 3));
    return h;
  };
  return { html, est, entity: e, prio };
}

function repDesign(D) {
  const { dents: ents, dd, desTotal: T, desClean: C, P } = D;
  const sorted = [...ents].sort((a, b) => dd[b].total - dd[a].total), top3 = sorted.slice(0, 3), s3 = rsum(top3.map((e) => dd[e].total)) / (T || 1);
  const rate = T ? C / T : 0, items = [];
  items.push('La charge de production n’est pas uniformément répartie. Certaines entités concentrent une part importante des livrables.');
  items.push(ents.length > 3 && s3 >= 0.5 ? `Plus de ${Math.floor(s3 * 20) * 5} % des livrables proviennent de ${top3.length} entités seulement (${jf(top3)}).` : `Les ${fmt0(T)} livrables se répartissent sur ${ents.length} entité${ents.length > 1 ? 's' : ''}, avec ${top3[0]} en tête (${pcF(dd[top3[0]].total / T)}).`);
  items.push(`Le taux de validation directe est ${rate >= 0.8 ? 'globalement très satisfaisant' : rate >= 0.6 ? 'correct' : 'insuffisant'} (${pcF(rate)}${D.hasPrevDes && D.desPrev.total ? (() => { const d = (rate - D.desPrev.clean / D.desPrev.total) * 100; return ` · ${d >= 0 ? '+' : '−'}${fmt1(Math.abs(d))} pt vs ${P.ref}`; })() : ''}), ce qui traduit ${rate >= 0.7 ? 'une bonne compréhension des briefs et une qualité de production correcte dès la première version' : 'des briefs à clarifier et des allers-retours encore trop fréquents'}.`);
  if (rate < 1) items.push(`Cependant, 1 livrable sur ${Math.max(2, Math.round(1 / (1 - rate)))} nécessite encore des ajustements, ce qui représente un levier d’optimisation important en termes de temps et de ressources.`);
  const rt = (e) => dd[e].clean / dd[e].total, best = [...ents].filter((e) => dd[e].total >= 2).sort((a, b) => rt(b) - rt(a)).slice(0, 3);
  const reco = [];
  if (best.length) reco.push(`Identifier les bonnes pratiques de ${jf(best)}.`);
  reco.push('Après chaque livrable modifié, il faut identifier la cause racine, documenter le point d’amélioration et centraliser les erreurs récurrentes afin d’avoir moins de répétition des mêmes erreurs.');
  reco.push('Références visuelles recommandées dans les briefs.');
  return { items, reco, rate, top3 };
}

function repConclusion(D) {
  const { sents: ents, nets, G, I, IA, E, P } = D, b = [];
  let mainNet = null;
  if (D.hasSoc && ents.length) {
    const sh = (M, n) => { const g = D.grand(M); return g ? D.colT(M, n) / g : 0; };
    const nComp = (n) => (sh(G, n) + sh(I, n) + sh(IA, n)) / 3, nr = [...nets].sort((a, b2) => nComp(b2) - nComp(a));
    mainNet = nr[0];
    const topN = nr[0], tops = (e) => [...nets].sort((a, b2) => (G[e][b2] + I[e][b2] + IA[e][b2]) - (G[e][a] + I[e][a] + IA[e][a]))[0] === topN;
    b.push(`${topN} est clairement le moteur principal de croissance, de visibilité et d’engagement ${ents.every((e) => tops(e) || D.rowT(I, e) === 0) ? 'pour toutes les entités' : 'pour la majorité des entités'}${topN === 'LinkedIn' ? ', confirmant le positionnement B2B du groupe' : ''}.`);
    const eComp = (e) => ['G', 'I', 'V'].reduce((s, k) => s + (D.grand(D[k]) ? D.rowT(D[k], e) / D.grand(D[k]) : 0), 0) / 3;
    const eEng = (e) => rsum(nets.map((n) => E[e][n])), byVol = [...ents].sort((a, b2) => eComp(b2) - eComp(a)), eV = byVol[0], eE = [...ents].sort((a, b2) => eEng(b2) - eEng(a))[0];
    b.push(`${eV} domine en volume (croissance, impressions, visites)${eE !== eV && eEng(eE) > 0 ? `, tandis que ${eE} se distingue par un engagement très élevé et des interactions qualitatives` : ''}.`);
    const rest = byVol.filter((e) => e !== eV && e !== eE), k = rest.length;
    if (k >= 3) {
      const low = rest.slice(-Math.max(1, Math.floor(k * 0.3))), mid = rest.filter((e) => !low.includes(e));
      const mn = [...nets].sort((a, b2) => D.colT(I, b2, mid) - D.colT(I, a, mid)).filter((n) => D.colT(I, n, mid) > 0).slice(0, 2);
      b.push(`${jf(mid)} affichent des performances modérées et homogènes${mn.length ? ', surtout sur ' + jf(mn) : ''}.`);
      b.push(`${jf(low)} ${plu(low.length, 'reste', 'restent')} en retrait et ${plu(low.length, 'nécessite', 'nécessitent')} une optimisation éditoriale.`);
    } else if (k) b.push(`${jf(rest)} ${plu(k, 'affiche', 'affichent')} des performances plus modestes à consolider.`);
    const small = nr.slice(1).filter((n) => nComp(n) < 0.15), sub = small.filter((n) => n !== 'TikTok' && D.colT(I, n) > 0);
    if (sub.length) b.push(`${jf(sub)} ${plu(sub.length, 'présente', 'présentent')} un potentiel sous-exploité${small.includes('TikTok') ? ', et TikTok constitue une opportunité à explorer' : ''}.`);
    else if (small.includes('TikTok')) b.push('TikTok constitue une opportunité à explorer.');
    if (D.hasPrev) {
      const parts = [['audience', D.grand(G), D.grand(D.Gp)], ['impressions', D.grand(I), D.grand(D.Ip)], ['interactions', D.grand(IA), D.grand(D.IAp)]].map(([k2, c, p]) => { const d = delta(c, p); return d === null ? '' : `${k2} ${d >= 0 ? '+' : '−'}${fmt1(Math.abs(d))} %`; }).filter(Boolean);
      if (parts.length) b.push(`Par rapport à ${P.ref} : ${jf(parts)}.`);
    }
  }
  if (D.hasDes && D.desTotal) { const rate = D.desClean / D.desTotal; b.push(`La production est concentrée sur ${D.dents.length > 3 ? 'quelques entités' : 'peu d’entités'}, avec un taux de validation ${rate >= 0.75 ? 'globalement bon' : 'à améliorer'} (${pcF(rate)}).`); }
  let sum2 = '';
  if (D.hasSoc && ents.length) sum2 = `En résumé, le dispositif social est ${D.grand(IA) > 0 ? 'solide' : 'en construction'} et centré sur ${mainNet}, mais gagnerait à diversifier les formats et canaux pour équilibrer visibilité et engagement.`;
  return { items: b, summary: sum2 };
}

/* =====================================================================
   Column HTML + pagination (estimated instead of DOM-measured)
   ===================================================================== */
/** Column widths in px (CSS .rp-col.l / .r / .wide). */
const COL_W = { l: 560, r: 500, wide: 960 };
/** Average glyph advance in em for the slide body font (Aeonik measures ≈0.46 on French text; small safety margin). */
const GLYPH_EM = 0.49;
function estLines(text, widthPx, fontPx) {
  const cpl = Math.max(10, Math.floor(widthPx / (fontPx * GLYPH_EM)));
  let lines = 1, cur = 0;
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    const l = w.length;
    if (cur && cur + 1 + l > cpl) { lines++; cur = l; } else cur += (cur ? 1 : 0) + l;
  }
  return lines;
}
function estItem(it, side, f) {
  if (it && it.est) return it.est(side, f);
  const fs = 13.5 * f, lh = fs * 1.5, w = COL_W[side];
  if (typeof it === 'string') return estLines(it, w - 20, fs) * lh + 3;
  return estLines(it.t, w - 20, fs) * lh + 3 + 2 + 4 + rsum(it.sub.map((s) => estLines(s, w - 40, fs) * lh + 3));
}
function estCol(head, items, side, f) {
  let h = head ? 14 * f * 1.5 + 6 : 0, inList = false;
  for (const it of items) {
    if (it && it.html) { if (inList) h += 4; inList = false; } else if (!inList) inList = true;
    h += estItem(it, side, f);
  }
  if (inList) h += 4;
  return h;
}
/** Column HTML (repColHtml). */
export function colHtml(head, items) {
  let out = head ? `<h5>${esc(head)}</h5>` : '', buf = [];
  const flush = () => { if (buf.length) { out += `<ul>${buf.join('')}</ul>`; buf = []; } };
  for (const it of items) {
    if (it && it.html) { flush(); out += it.html; }
    else buf.push(typeof it === 'string' ? `<li>${esc(it)}</li>` : `<li>${esc(it.t)}<ul>${it.sub.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></li>`);
  }
  flush(); return out;
}
function makeFitter() {
  const st = { ovf: 0 };
  const fits = (side, head, items, f) => estCol(head, items, side, f) <= REP_H + 1;
  const fit1 = (items, head, side, f) => {
    const pages = []; let cur = [];
    for (const it of items) {
      if (!cur.length && !fits(side, head, [it], f)) st.ovf++;
      if (cur.length && !fits(side, head, [...cur, it], f)) { pages.push(cur); cur = [it]; } else cur.push(it);
    }
    if (cur.length || !pages.length) pages.push(cur);
    return pages;
  };
  const fit2 = (items, head, f) => {
    const pages = [{ L: [], R: [] }]; let side = 'L';
    for (const it of items) {
      const pg = pages.at(-1);
      const h0 = () => (side === 'L' && pages.length === 1 ? head : '');
      const tryAdd = () => fits(side === 'L' ? 'l' : 'r', h0(), [...pg[side], it], f);
      if (!pg[side].length) { if (!fits(side === 'L' ? 'l' : 'r', h0(), [it], f)) st.ovf++; pg[side].push(it); continue; }
      if (tryAdd()) { pg[side].push(it); continue; }
      if (side === 'L') { side = 'R'; if (!pg.R.length) { if (!fits('r', '', [it], f)) st.ovf++; pg.R.push(it); continue; } if (tryAdd()) { pg.R.push(it); continue; } }
      pages.push({ L: [], R: [] }); side = 'L'; pages.at(-1).L.push(it);
    }
    return pages;
  };
  /** Slightly shrinks the font when it avoids an almost empty page (repPick). */
  const pick = (run) => {
    let best = null;
    for (const f of [1, 0.94, 0.88, 0.83]) {
      st.ovf = 0; const pg = run(f), n = Array.isArray(pg) ? pg.length : Math.max(pg.l.length, pg.r.length), sc = st.ovf * 100 + n;
      if (!best || sc < best.sc) best = { f, pg, n, sc }; if (sc === 1) break;
    }
    return best;
  };
  return { fit1, fit2, pick };
}

/* =====================================================================
   Slides (repBuild) — data-only slide models
   ===================================================================== */
/**
 * @typedef {Object} ReportSection
 * @property {string} key          stable key, e.g. 'growth:0:L'
 * @property {string} title        human label (French)
 * @property {string} defaultHtml  generated text (HTML)
 * @property {string} cls          CSS classes of the block on the slide
 * @property {string} tag          'div' | 'span' | 'b'
 * @property {string} topic        growth|impr|visits|engp|grp|reco|design|concl|intro|cover|toc
 * @property {boolean} ai          shows the "IA" button
 */
/**
 * Ordered slide models. Charts are described as data ({type:'grouped'|'stacked'|'pie'|'donut', …}).
 * @param {object} data   buildReportData() output (live or frozen snapshot)
 * @param {{posts?:object[], hiddenSlides?:string[]}} [options] report_docs.options
 * @returns {object[]} [] when the period has no data
 */
export function reportSlides(data, options = {}) {
  if (!data || !data.period) return [];
  const D = ctxOf(data), P = D.P;
  if (!D.hasSoc && !D.hasDes) return [];
  const out = [], { fit1, fit2, pick } = makeFitter();
  const add = (s) => { out.push(s); return s; };
  const sec = (key, title, defaultHtml, o = {}) => ({ key, title, defaultHtml, cls: o.cls || '', tag: o.tag || 'div', topic: o.topic || key.split(':')[0], ai: o.ai !== false });
  const company = esc(D.company || 'KIBO');

  add({ id: 'cover', kind: 'cover', cls: 'rp-dark rp-cover', word: P.word, label: P.label, sections: [sec('cover:dept', 'Couverture — département', 'Département Marketing', { cls: 'rp-c1', topic: 'cover', ai: false })] });
  const tocSlide = add({ id: 'toc', kind: 'toc', cls: 'rp-toc', title: 'Sommaire', entries: [], sections: [] });
  add({ id: 'intro', kind: 'intro', cls: 'rp-intro', title: 'Introduction', toc: 'Introduction', sections: [sec('intro:t', 'Introduction', `Ce rapport vise à analyser les indicateurs clés de performance liés à la production de contenus et à la gestion créative pour ${company} Communication. L’analyse permet d’évaluer le niveau de performance par rapport aux objectifs fixés, d’identifier les points forts, les axes d’amélioration et de formuler des recommandations concrètes pour les périodes à venir.`, { cls: 'rp-intro-t', topic: 'intro' })] });

  const analysis = (key, title, A, heads, concl) => {
    const bp = pick((f) => ({ l: fit1(A.left, heads[0], 'l', f), r: fit1(A.right || [], heads[1], 'r', f) })), lp = bp.pg.l, rp = bp.pg.r, n = bp.n;
    for (let i = 0; i < n; i++) {
      const k = `${key}:${i}`, last = i === n - 1, part = n > 1 ? ` (${i + 1}/${n})` : '';
      const sections = [
        sec(k + ':L', `${title} — ${heads[0]}${part}`, colHtml(heads[0], lp[i] || []), { cls: 'rp-col l', topic: key }),
        sec(k + ':R', `${title} — ${heads[1]}${part}`, colHtml(heads[1], rp[i] || []), { cls: 'rp-col r', topic: key }),
      ];
      if (last && concl) sections.push(sec(k + ':C', `${title} — conclusion`, esc(concl), { cls: 'rp-concl', topic: key }));
      add({ id: `${key}-a${i}`, kind: 'analysis', cls: 'rp-analysis', title, subtitle: 'Analyse' + part, layout: 'two', fontScale: bp.f, sections });
    }
  };
  const chart = (id, title, subtitle, legend, spec, cls = 'rp-chartslide') => add({ id, kind: 'chart', cls, title, subtitle, legend, chart: spec, sections: [] });

  if (D.hasSoc && D.sents.length) {
    add({ id: 'div-social', kind: 'divider', cls: 'rp-dark rp-div', title: 'Analyse Social Media Interne', toc: 'Analyse Social Media Interne', sections: [] });
    const ents = D.sents, nets = D.nets, entLeg = ents.map((e) => ({ name: e, color: D.col(e) })), netLeg = nets.map((n) => ({ name: n, color: REP_NETCOL[n] || '#666' }));
    const grouped = (M) => ({ type: 'grouped', cats: nets, series: ents.map((e) => ({ name: e, color: D.col(e), values: nets.map((n) => M[e][n]) })) });
    if (D.grand(D.G) > 0) { chart('growth-c', 'Croissance de la communauté', 'Visualisation du nombre de nouveaux abonnés par entité et par canal', entLeg, grouped(D.G)); const A = repGrowth(D); analysis('growth', 'Croissance de la communauté', A, ['Lecture générale', 'Par canal'], A.concl); }
    if (D.grand(D.I) > 0) { chart('impr-c', 'Impressions', 'Visualisation du nombre d’impressions par entité et par canal', entLeg, grouped(D.I)); const A = repImpr(D); analysis('impr', 'Impressions', A, ['Lecture générale', 'Par canal'], A.concl); }
    if (D.grand(D.V) > 0) { chart('visits-c', 'Visites des pages', 'Visualisation du nombre des visites des pages par canal', entLeg, grouped(D.V)); const A = repVisits(D); analysis('visits', 'Visites des pages', A, ['Lecture générale', 'Par canal'], A.concl); }
    if (D.grand(D.IA) > 0) {
      chart('engp-c', 'Engagement moyen par publication', 'Visualisation de l’engagement moyen par canal', netLeg, { type: 'stacked', cats: ents, stacks: nets.map((n) => ({ name: n, color: REP_NETCOL[n] || '#666', values: ents.map((e) => D.E[e][n]) })) });
      const A = repEngPost(D); analysis('engp', 'Engagement moyen par publication', A, ['Lecture générale', 'Par Entité'], '');
      chart('grp-c', 'Engagement sur les comptes du groupe', 'Visualisation de la répartition de l’engagement sur toutes les entités du groupe', entLeg, { type: 'pie', slices: ents.map((e) => ({ name: e, color: D.col(e), value: D.rowT(D.IA, e) })), size: 440 }, 'rp-chartslide rp-piewrap');
      const g = repGroupEng(D), bg = pick((f) => fit2(g.items, 'Lecture générale', f)), pgs = bg.pg;
      pgs.forEach((pg, i) => {
        const part = pgs.length > 1 ? ` (${i + 1}/${pgs.length})` : '', t = 'Engagement sur les comptes du groupe';
        add({ id: `grp-a${i}`, kind: 'analysis', cls: 'rp-analysis', title: t, subtitle: 'Analyse' + part, layout: 'two', fontScale: bg.f, sections: [
          sec(`grp:${i}:L`, `${t} — colonne gauche${part}`, colHtml(i === 0 ? 'Lecture générale' : '', pg.L), { cls: 'rp-col l', topic: 'grp' }),
          sec(`grp:${i}:R`, `${t} — colonne droite${part}`, colHtml('', pg.R), { cls: 'rp-col r', topic: 'grp' }),
        ] });
      });
    }
    // Best posts: grouped by platform (Meta, LinkedIn, then any other network), in the user's order,
    // POSTS_PER_SLIDE per slide. Legacy docs (no options.postsOrdered) keep the old ranking: top 7 by interactions.
    const ordered = !!options.postsOrdered;
    const groups = new Map([['meta', []], ['linkedin', []]]);
    migratePosts(options.posts, ordered).forEach((p, index) => {
      if (!ordered && !p.img) return;
      if (!groups.has(p.platform)) groups.set(p.platform, []);
      groups.get(p.platform).push({ ...p, index, score: postScore(p) });
    });
    const missing = [];
    for (const [pf, all] of groups) {
      const ps = ordered ? all : all.slice(0, POSTS_PER_SLIDE), name = postPlatformName(pf, all[0]?.network);
      if (!ps.length) { if (POST_PLATFORM_NAMES[pf]) missing.push({ platform: pf, name }); continue; }
      const pages = Math.ceil(ps.length / POSTS_PER_SLIDE);
      for (let pg = 0; pg < pages; pg++) {
        const chunk = ps.slice(pg * POSTS_PER_SLIDE, (pg + 1) * POSTS_PER_SLIDE);
        add({ id: pg ? `posts-${pf}-${pg + 1}` : `posts-${pf}`, kind: 'posts', cls: 'rp-posts-s',
          title: `Meilleurs posts sur le niveau d’engagement sur ${name}${pages > 1 ? ` (${pg + 1}/${pages})` : ''}`,
          subtitle: 'En prenant en considération : Likes, Commentaires, Partages, Clics, et Sauvegardes.',
          platform: pf, platformName: name, page: pg, pages, full: chunk.length >= POSTS_PER_SLIDE, posts: chunk, sections: [] });
      }
    }
    // Where an editor can start the posts of a platform that has none yet (the deck shows an "add" strip there).
    if (missing.length) out[out.length - 1].postsAdd = missing;
    const recs = ents.map((e) => repReco(D, e)).filter(Boolean);
    if (recs.length) {
      const br = pick((f) => fit2(recs, '', f)), pgs = br.pg;
      pgs.forEach((pg, i) => {
        const part = pgs.length > 1 ? ` (${i + 1}/${pgs.length})` : '';
        add({ id: `reco-a${i}`, kind: 'analysis', cls: 'rp-analysis rp-reco', title: 'Recommandations', subtitle: 'Réparties par entité.', layout: 'two', fontScale: br.f, sections: [
          sec(`reco:${i}:L`, `Recommandations — colonne gauche${part}`, colHtml('', pg.L), { cls: 'rp-col l', topic: 'reco' }),
          sec(`reco:${i}:R`, `Recommandations — colonne droite${part}`, colHtml('', pg.R), { cls: 'rp-col r', topic: 'reco' }),
        ] });
      });
    }
  }

  if (D.hasDes && D.desTotal > 0) {
    add({ id: 'div-design', kind: 'divider', cls: 'rp-dark rp-div rp-line', title: 'Analyse graphique', toc: 'Analyse Graphique', sections: [] });
    const ents = D.dents, T = D.desTotal, C = D.desClean, A = repDesign(D);
    const desLeg = [{ name: 'Nombre de visuels', color: '#050b1f' }, { name: 'Nombre de livrables validés sans retouche majeure', color: '#5a1424' }];
    add({ id: 'des-c', kind: 'design-chart', cls: 'rp-chartslide rp-des', legend: desLeg, caption: 'Nombre de visuels et nombre de livrables validés sans retouche majeure',
      chart: { type: 'grouped', cats: ents, series: [{ name: 'Nombre de visuels', color: '#050b1f', values: ents.map((e) => D.dd[e].total) }, { name: 'Livrables validés sans retouche majeure', color: '#5a1424', values: ents.map((e) => D.dd[e].clean) }], radius: 14, labels: true, barMax: 46, h: 330 },
      sections: [sec('des1:t', 'Analyse graphique — lecture du graphique', `<span class="rp-ar">→</span> Ce graphique compare, pour chaque entité, le nombre de visuels réalisés et le nombre de livrables validés sans retouche majeure. Il permet de visualiser rapidement la proportion entre les deux sur un total de <b>${fmt0(T)}</b> visuels réalisés${D.hasPrevDes && D.desPrev.total ? esc(dtxt(T, D.desPrev.total, P.ref)) : ''}.`, { cls: 'rp-arrowp', topic: 'design' })] });
    add({ id: 'des-p', kind: 'design-pies', cls: 'rp-pies',
      left: { legend: ents.map((e) => ({ name: e, color: D.col(e) })), chart: { type: 'pie', slices: ents.map((e) => ({ name: e, color: D.col(e), value: D.dd[e].total })), size: 380 }, caption: 'Taux de visuels produits par rapport au nombre total de visuels' },
      right: { legend: [{ name: 'Avec modification', color: '#050b1f' }, { name: 'Sans modification', color: '#5a1424' }], title: 'Taux de livrables validés', chart: { type: 'pie', donut: true, showName: false, slices: [{ name: 'Avec modification', color: '#050b1f', value: T - C }, { name: 'Sans modification', color: '#5a1424', value: C }], size: 380 }, caption: 'Nombre de visuels et nombre de livrables validés sans retouche majeure' },
      sections: [
        sec('des2:l', 'Analyse graphique — répartition par entité', 'Ce graphique en camembert illustre la répartition des livrables par entité.', { cls: 'rp-pp', topic: 'design' }),
        sec('des2:r', 'Analyse graphique — taux de validation', `Ce graphique en anneaux montre la répartition des livrables validés selon leur statut de modification. Sur un total de ${fmt0(T)} livrables, ${fmt0(C)} visuels, soit ${pcF(C / T)}, ont été validés sans modification, tandis que ${fmt0(T - C)} visuels, représentant ${pcF((T - C) / T)}, ont nécessité une modification avant validation.`, { cls: 'rp-pp', topic: 'design' }),
      ] });
    add({ id: 'des-a', kind: 'analysis', cls: 'rp-analysis', title: 'Nombre de visuels et nombre de livrables validés sans retouche majeure', subtitle: 'Analyse', layout: 'one', lt: true, sections: [sec('des3:L', 'Analyse graphique — analyse', colHtml('', A.items), { cls: 'rp-col l', topic: 'design' })] });
    add({ id: 'des-r', kind: 'analysis', cls: 'rp-analysis', title: 'Recommandations', subtitle: '', layout: 'one', sections: [sec('des4:L', 'Analyse graphique — recommandations', colHtml('', A.reco), { cls: 'rp-col l', topic: 'design' })] });
  }

  const cc = repConclusion(D);
  add({ id: 'div-concl', kind: 'divider', cls: 'rp-dark rp-div rp-line', title: 'Conclusion', toc: 'Conclusion', sections: [] });
  const cs = [sec('concl:L', 'Conclusion globale', colHtml('', cc.items.length ? cc.items : ['Aucune donnée disponible pour cette période.']), { cls: 'rp-col l wide', topic: 'concl' })];
  if (cc.summary) cs.push(sec('concl:S', 'Conclusion — en résumé', `<span class="rp-ar">→</span> ${esc(cc.summary)}`, { cls: 'rp-concl big', topic: 'concl' }));
  add({ id: 'concl', kind: 'analysis', cls: 'rp-analysis', title: 'Conclusion globale', subtitle: '', layout: 'one', sections: cs });

  // Table of contents: section dividers point at the first numbered page of their section (as in the template).
  const toc = out.map((s, i) => (s.toc ? { t: s.toc, n: /rp-div/.test(s.cls) ? i + 2 : i + 1 } : null)).filter(Boolean);
  tocSlide.entries = toc.map((x, j) => ({ t: x.t, n: x.n, tKey: `toc:${j}:t`, nKey: `toc:${j}:n` }));
  tocSlide.sections = toc.flatMap((x, j) => [
    sec(`toc:${j}:t`, `Sommaire — entrée ${j + 1}`, esc(x.t), { tag: 'span', topic: 'toc', ai: false }),
    sec(`toc:${j}:n`, `Sommaire — page ${j + 1}`, String(x.n).padStart(2, '0'), { tag: 'b', topic: 'toc', ai: false }),
  ]);
  const hidden = new Set(options.hiddenSlides || []);
  return out.map((s, i) => ({ ...s, index: i, number: i + 1, dark: /rp-dark/.test(s.cls), hidden: hidden.has(s.id) }));
}

/* =====================================================================
   Best posts (report_docs.options.posts)
   Post: {id, platform, network, entity, img, title, text, likes, comments, shares, saves, clicks, reach, updatedAt}
   ===================================================================== */
export const POSTS_PER_SLIDE = 7;
/** Editable metrics of a post [field, French label]; reach is shown but not counted as an interaction. */
export const POST_METRICS = [['likes', 'Likes'], ['comments', 'Commentaires'], ['shares', 'Partages'], ['saves', 'Sauvegardes'], ['clicks', 'Clics'], ['reach', 'Portée']];
const POST_PLATFORM_NAMES = { meta: 'Meta', linkedin: 'LinkedIn' };

/** Sum of interactions of a "best post" (likes, comments, shares, clicks, saves). */
export const postScore = (p) => rsum(['likes', 'comments', 'shares', 'clicks', 'saves'].map((k) => (isNum(p[k]) ? p[k] : 0)));

/** Slide group of a network: Facebook/Instagram → 'meta', LinkedIn → 'linkedin', others → slug ('tiktok'). */
export function postPlatformOf(network) {
  const n = String(network || '').trim().toLowerCase();
  if (!n) return null;
  if (/facebook|instagram|meta|threads|messenger/.test(n)) return 'meta';
  if (/linkedin/.test(n)) return 'linkedin';
  return n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || null;
}
/** Display name of a slide group ('Meta', 'LinkedIn', or the network itself). */
export const postPlatformName = (platform, network) => POST_PLATFORM_NAMES[platform] || network || platform || 'Réseaux sociaux';
/** Network shown for a post (falls back to its platform name for legacy posts without a network). */
export const postNetworkName = (p) => (p && (p.network || POST_PLATFORM_NAMES[p.platform] || p.platform)) || '';

const numOrNull = (v) => (v === '' || v == null || typeof v === 'boolean' || !isFinite(+v) ? null : Math.max(0, Math.round(+v)));
const strOr = (v) => (typeof v === 'string' ? v : '');
function hashStr(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }
/** Deterministic id for a legacy post without one (same post → same id in every browser and in Deno). */
export const legacyPostId = (p) => { const img = strOr(p.img); return 'p' + hashStr([p.platform, p.network, p.entity, p.updatedAt, img.length, img.slice(-96)].join('|')); };

const clampN = (v, lo, hi, d) => (isFinite(+v) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, +v)) : d);
/** Framing of a post photo inside its slot: x/y = focal point in % (object-position), z = zoom 1…3. null = default (top centre). */
export function cleanImgPos(v) {
  if (!v || typeof v !== 'object') return null;
  const o = { x: Math.round(clampN(v.x, 0, 100, 50) * 10) / 10, y: Math.round(clampN(v.y, 0, 100, 0) * 10) / 10, z: Math.round(clampN(v.z, 1, 3, 1) * 100) / 100 };
  return o.x === 50 && o.y === 0 && o.z === 1 ? null : o;
}
/** Free layout of a post on its slide (1280×720 slide px): x/y = top-left corner, w = card width, h = photo height. null = automatic grid. */
export const POST_BOX = { W: 172, H: 146, minW: 110, maxW: 1100, minH: 60, maxH: 560 };
export function cleanPostBox(v) {
  if (!v || typeof v !== 'object' || !isFinite(+v.x) || !isFinite(+v.y)) return null;
  const w = Math.round(clampN(v.w, POST_BOX.minW, POST_BOX.maxW, POST_BOX.W)), h = Math.round(clampN(v.h, POST_BOX.minH, POST_BOX.maxH, POST_BOX.H));
  return { x: Math.round(clampN(v.x, 0, 1280 - w, 0)), y: Math.round(clampN(v.y, 0, 720 - 40, 0)), w, h };
}
/** Inline style of a post photo for its framing. */
export const imgPosStyle = (pos) => {
  const x = pos?.x ?? 50, y = pos?.y ?? 0, z = pos?.z ?? 1;
  return { objectPosition: `${x}% ${y}%`, transformOrigin: `${x}% ${y}%`, transform: z > 1 ? `scale(${z})` : undefined };
};

/** Canonical post object (no HTML sanitising here: the store sanitises title/text, the viewer re-sanitises). */
export function normalizePost(p = {}) {
  const network = typeof p.network === 'string' && p.network.trim() ? p.network.trim() : null;
  const o = {
    id: typeof p.id === 'string' && p.id ? p.id : null,
    platform: postPlatformOf(network) || (typeof p.platform === 'string' && p.platform ? p.platform : 'meta'),
    network,
    entity: strOr(p.entity),
    img: typeof p.img === 'string' && /^(data:image\/|https:\/\/)/.test(p.img) ? p.img : null,
    imgPos: cleanImgPos(p.imgPos),
    box: cleanPostBox(p.box),
    title: strOr(p.title),
    text: strOr(p.text),
  };
  if (!o.img) o.imgPos = null;
  for (const [k] of POST_METRICS) o[k] = numOrNull(p[k]);
  o.updatedAt = isNum(p.updatedAt) ? p.updatedAt : 0;
  return o;
}

/**
 * Posts in display order, normalised, every one with a unique stable id.
 * @param {object[]} posts   options.posts
 * @param {boolean} ordered  options.postsOrdered — false for legacy lists, ranked by interactions (old display order)
 */
export function migratePosts(posts, ordered = false) {
  let list = (Array.isArray(posts) ? posts : []).filter((p) => p && typeof p === 'object').map(normalizePost);
  if (!ordered) list = list.map((p, i) => ({ p, i })).sort((a, b) => postScore(b.p) - postScore(a.p) || b.p.updatedAt - a.p.updatedAt || a.i - b.i).map((x) => x.p);
  const seen = new Set();
  for (const p of list) {
    let id = p.id || legacyPostId(p);
    if (seen.has(id)) { let k = 2; while (seen.has(`${id}-${k}`)) k++; id = `${id}-${k}`; }
    p.id = id; seen.add(id);
  }
  return list;
}
/** True when options.posts still has the legacy shape (no explicit order, or posts without id). */
export const postsNeedMigration = (options = {}) => Array.isArray(options?.posts) && options.posts.length > 0 && (!options.postsOrdered || options.posts.some((p) => !p || typeof p.id !== 'string' || !p.id || !('title' in p)));

/**
 * Flat, ordered list of the editable text sections.
 * @returns {{key:string, slide:number, slideId:string, slideTitle:string, title:string, defaultHtml:string, topic:string, ai:boolean}[]}
 */
export function reportSections(data, options = {}) {
  return reportSlides(data, options).flatMap((s) => s.sections.map((x) => ({
    key: x.key, slide: s.index, slideId: s.id, slideTitle: s.title || s.label || '', title: x.title, defaultHtml: x.defaultHtml, topic: x.topic, ai: x.ai,
  })));
}

/* =====================================================================
   LLM digest
   ===================================================================== */
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
/**
 * Compact summary of the key numbers.
 * @returns {{text:string, json:object}} json.topics[topic] holds the numbers relevant to each section topic.
 */
export function reportDigest(data) {
  if (!data || !data.period) return { text: '', json: {} };
  const D = ctxOf(data), P = D.P, ents = D.sents, nets = D.nets;
  const metric = (M, Mp) => {
    const total = D.grand(M), prev = Mp ? D.grand(Mp) : null;
    return {
      total, prev: D.hasPrev && Mp ? prev : null, deltaPct: D.hasPrev && Mp ? r1(delta(total, prev)) : null,
      byEntity: Object.fromEntries(ents.map((e) => [e, D.rowT(M, e)])),
      byNetwork: Object.fromEntries(nets.map((n) => [n, D.colT(M, n)])),
    };
  };
  const social = D.hasSoc ? {
    entities: ents, networks: nets,
    newFollowers: metric(D.G, D.Gp), impressions: metric(D.I, D.Ip), pageVisits: metric(D.V, D.Vp), interactions: metric(D.IA, D.IAp),
    postsWithInteractions: metric(D.PO),
    engagementPerPost: Object.fromEntries(ents.map((e) => [e, Object.fromEntries(nets.map((n) => [n, r1(D.E[e][n])]))])),
  } : null;
  const design = D.hasDes ? {
    total: D.desTotal, clean: D.desClean, rate: D.desTotal ? r1(D.desClean / D.desTotal * 100) : null,
    prevRate: D.hasPrevDes && D.desPrev.total ? r1(D.desPrev.clean / D.desPrev.total * 100) : null,
    byEntity: Object.fromEntries(D.dents.map((e) => [e, { ...D.dd[e] }])),
  } : null;
  const period = { kind: P.kind, periodKey: P.periodKey, label: P.label, months: P.months, comparedTo: P.ref, company: D.company };
  const json = {
    period, social, design,
    topics: {
      cover: { period }, intro: { period }, toc: { period },
      growth: social && social.newFollowers, impr: social && social.impressions, visits: social && { ...social.pageVisits, impressionsByEntity: social.impressions.byEntity },
      engp: social && { engagementPerPost: social.engagementPerPost, interactions: social.interactions.byEntity },
      grp: social && { interactions: social.interactions, newFollowers: social.newFollowers.byEntity, impressions: social.impressions.byEntity, pageVisits: social.pageVisits.byEntity },
      reco: social && { newFollowers: social.newFollowers.byEntity, impressions: social.impressions.byEntity, interactions: social.interactions.byEntity, engagementPerPost: social.engagementPerPost },
      design, concl: { social: social && { newFollowers: social.newFollowers.total, impressions: social.impressions.total, pageVisits: social.pageVisits.total, interactions: social.interactions.total, deltas: { newFollowers: social.newFollowers.deltaPct, impressions: social.impressions.deltaPct, interactions: social.interactions.deltaPct } }, design: design && { total: design.total, rate: design.rate } },
    },
  };
  const L = [`Rapport ${P.word.toLowerCase()} — ${P.label} (comparaison : ${P.ref}) — ${D.company}`];
  const line = (name, m) => `${name} : ${fmt0(m.total)}${m.deltaPct != null ? ` (${m.deltaPct >= 0 ? '+' : ''}${fmt1(m.deltaPct)} % vs ${P.ref})` : ''} · par entité : ${ents.map((e) => `${e} ${fmt0(m.byEntity[e])}`).join(', ')} · par réseau : ${nets.map((n) => `${n} ${fmt0(m.byNetwork[n])}`).join(', ')}`;
  if (social) {
    L.push(`Social media — entités : ${ents.join(', ')} ; réseaux : ${nets.join(', ')}`);
    L.push(line('Nouveaux abonnés', social.newFollowers), line('Impressions', social.impressions), line('Visites de pages', social.pageVisits), line('Interactions', social.interactions));
    L.push('Engagement moyen par publication : ' + ents.map((e) => `${e} [${nets.filter((n) => D.E[e][n] > 0).map((n) => `${n} ${fmt1(D.E[e][n])}`).join(', ') || '—'}]`).join(' ; '));
  } else L.push('Social media : aucune donnée sur la période.');
  if (design) L.push(`Design — ${fmt0(design.total)} visuels, ${fmt0(design.clean)} validés sans retouche majeure (${fmt1(design.rate)} %${design.prevRate != null ? `, ${fmt1(design.prevRate)} % en ${P.ref}` : ''}) · par entité : ${D.dents.map((e) => `${e} ${fmt0(D.dd[e].total)}/${fmt0(D.dd[e].clean)}`).join(', ')}`);
  else L.push('Design : aucune donnée sur la période.');
  return { text: L.join('\n'), json };
}

/** Converts a legacy period key of the original app ('month:2026-10', 'quarter:2026-07', 'year:2026-01'). */
export function fromLegacyKey(k) {
  const m = /^(month|quarter|year):(\d{4}-\d{2})$/.exec(String(k || ''));
  return m ? { kind: m[1], periodKey: periodKeyOf(m[1], m[2]) } : null;
}
