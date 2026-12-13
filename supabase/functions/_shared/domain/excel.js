/**
 * KIBO KPI Studio — Excel / CSV / JSON import & export (pure ports).
 *
 * SheetJS is dependency-injected: every function needing it takes `XLSX` (the SheetJS module,
 * e.g. `import * as XLSX from 'xlsx'` or the Deno/CDN build) as first argument. Nothing here touches
 * the DOM or the file system: callers read the file into an ArrayBuffer and write the workbook
 * themselves (XLSX.writeFile / XLSX.write).
 *
 * Two workbook formats are recognised:
 *  1. "kibo"  — the original KIBO monitoring workbook: one sheet per member, KPI rows recognised by
 *     ROW_RULES in one of the first 6 columns, month headers in the first rows, then entity and
 *     network header rows. Formulas like =(548-538)/538*100 are decomposed back into raw inputs.
 *  2. "app"   — the app's own export (sheets whose first header cell is "Mois" and that contain
 *     "Membre" + "Entité"; "Réseau" column ⇒ social sheet, otherwise design).
 */

import { isNum, sum, uniq, by, norm, keyOf, round2, r2, uid, evalExpr, Expr } from './utils.js';
import { FIELD, FIELDS_OF, fullFields, mLabel } from './fields.js';
import { KPIS, CATS, OP_TXT, calcCols, targetText as targetTextOf } from './kpis.js';
import { kpiValue, resolveTarget, allMonths, findRecord, createDeriveCache } from './aggregate.js';
import { migrate } from './seed.js';

/* =====================================================================
   Canonical names
   ===================================================================== */
export const ENTITY_CANON = {
  KIBO: 'KIBO', CFAC: 'CFAC Group', CFACGROUP: 'CFAC Group', TTP: 'TTP', HAYSERV: 'Hayserv', JURICLICK: 'Juriclick', EMBC: 'EMBC',
  RESTOEXPERT: 'Resto Expert', FRENCHINNOV: 'French Innov', ACCONSELIA: 'Acconselia', HUMANCECAPITAL: 'Humance Capital',
  STRATEGIQ: 'StrategIQ', ACCOUNTIQ: 'AccountIQ', VISIONCOMPTA: 'Vision Compta', MONETIQ: 'MonetIQ', CPAC: 'CPAC',
};
/** Canonical entity display order. */
export const ENTITY_ORDER = Object.values(ENTITY_CANON).filter((v, i, a) => a.indexOf(v) === i);
export const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
/** Known entity → canonical name, otherwise Title Case; null for empty. */
export const canonEntity = (s) => { const k = keyOf(s); return k ? ENTITY_CANON[k] || titleCase(String(s).trim()) : null; };
/** Network aliases (FB, IG, Insta…) → canonical network, or null. */
export const canonNetwork = (s) => ({ FACEBOOK: 'Facebook', FB: 'Facebook', INSTAGRAM: 'Instagram', INSTA: 'Instagram', IG: 'Instagram', LINKEDIN: 'LinkedIn', TIKTOK: 'TikTok' }[keyOf(s)] || null);
/** Sheet name → member name ("soumaya.kridene" → "Soumaya Kridene"). */
export const canonMember = (s) => String(s).replace(/[._]+/g, ' ').trim().split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
/** Sort comparator key placing canonical entities first, in ENTITY_ORDER. */
export const entityOrderKey = (e) => { const i = ENTITY_ORDER.indexOf(e); return i < 0 ? 99 + e : String(i).padStart(2, '0'); };

/* =====================================================================
   KIBO workbook parsing
   ===================================================================== */
/**
 * Row label (normalised) → row id. Row ids are NOT always KPI keys (watch, web, validation, errors).
 * The first matching rule wins; labels longer than 90 chars are ignored.
 */
export const ROW_RULES = [
  ['d_visuals', /visuels produits|nombre de visuels|conformite de visuels/], ['d_noRetouch', /retouche majeure/],
  ['d_onTime', /delais de livraison/], ['d_retouch', /nombre moyen de retouches/], ['d_charter', /conformite a la charte graphique/],
  ['d_hours', /temps moyen de production/], ['d_postCorr', /corrections post.?validation/], ['d_proposals', /force de proposition|initiative creative/],
  ['d_benchmarks', /veille creative/],
  ['growth', /croissance de la communaute/], ['acquisition', /acquisition organique/], ['churn', /desabonnement/], ['reach', /portee totale/],
  ['organicAvg', /portee organique/], ['uniqueVisitors', /visiteurs uniques/], ['visits', /^visites|visites de la page/], ['virality', /viralite/],
  ['impressions', /^impressions/], ['mentions', /mentions de la marque/], ['engPerPost', /engagement par publication/], ['engagement', /taux d.engagement/],
  ['ctr', /taux de clic|\bctr\b/], ['videoRate', /taux de visionnage/], ['watch', /duree moyenne de visionnage/], ['stories', /completion stories/],
  ['responseRate', /taux de reponse/], ['responseTime', /delai moyen de reponse/], ['quality', /qualite des echanges/], ['sentiment', /sentiment/],
  ['web', /trafic web/], ['conversion', /conversion social/], ['leads', /\bleads\b/], ['roi', /\broi\b/], ['pubRate', /taux de publication/],
  ['calendar', /calendrier editorial/], ['validation', /validation du contenu/], ['errors', /erreurs ou corrections/], ['deadlines', /deadlines internes/],
  ['brand', /alignement avec la charte/], ['creativity', /creativite/], ['veille', /pertinence de la veille/],
];
export const DESIGN_ROW = new Set(ROW_RULES.filter((r) => r[0].startsWith('d_')).map((r) => r[0]));
export function matchRow(t) { const s = norm(t); if (!s || s.length > 90) return null; for (const [k, re] of ROW_RULES) if (re.test(s)) return k; return null; }
/** Normalised French month prefix → 1-based month index. */
export const MONTH_IDX = { janv: 1, fev: 2, mars: 3, avr: 4, mai: 5, juin: 6, juil: 7, aout: 8, sept: 9, oct: 10, nov: 11, dec: 12 };

/**
 * Month key from a SheetJS cell ({v, t, z}): Date, date-formatted serial, "Août 2026", "août-26"… or "2026-08".
 * @returns {string|null} 'YYYY-MM'
 */
export function monthOf(XLSX, x) {
  if (!x || x.v == null) return null;
  if (x.v instanceof Date) { const d = new Date(x.v.getTime() + 12 * 3600e3); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  if (x.t === 'n' && x.v > 36000 && x.v < 60000 && x.z && /[ymd]/i.test(String(x.z))) { const p = XLSX.SSF.parse_date_code(x.v); return p ? p.y + '-' + String(p.m).padStart(2, '0') : null; }
  const s = norm(String(x.v));
  const m = /(janv|fevr?|mars|avr|mai|juin|juil|aout|sept|oct|nov|dec)[a-z]*\.?\s*(20\d\d)/.exec(s);
  if (m) { const k = Object.keys(MONTH_IDX).find((k2) => m[1].startsWith(k2)); return m[2] + '-' + String(MONTH_IDX[k]).padStart(2, '0'); }
  const iso = /^(20\d\d)-(\d\d)/.exec(s); if (iso) return iso[1] + '-' + iso[2];
  return null;
}
/**
 * Parse a cell into {ast} (formula / typed formula), {num}, {num, opaque}, {text} or null.
 * `refs(addr)` resolves A1 references inside formulas. "12%" typed as text → 0.12.
 */
export function parseCell(x, refs) {
  if (!x || x.v == null && !x.f) return null;
  const tryAst = (src) => { try { return { ast: Expr.parse(src, refs) }; } catch (e) { return null; } };
  if (x.f) { const p = tryAst(String(x.f).replace(/^=/, '')); return p || (isNum(x.v) ? { num: x.v, opaque: true } : null); }
  if (x.t === 'n') return { num: x.v };
  if (x.t === 'b') return { num: x.v ? 1 : 0 };
  if (x.v instanceof Date) return null;
  const s = String(x.v).trim();
  if (!s || /^(n\/?a|-|-?%|–|—|\.)$/i.test(s.replace(/\s/g, '')) || /^-+%?$/.test(s)) return null;
  if (s.startsWith('=')) { const p = tryAst(s.slice(1)); if (p) return p; }
  const n = s.replace(/\s/g, '').replace(',', '.').replace(/%$/, '');
  if (/^-?\d+(\.\d+)?$/.test(n)) return { num: parseFloat(n) / (s.endsWith('%') ? 100 : 1) };
  return { text: s };
}
/** Numeric value of a parsed cell. */
export const pv = (p) => (!p || p.text ? null : p.ast ? Expr.ev(p.ast) : isNum(p.num) ? p.num : null);
/** a/b or a/b*100 formula → { num:ast, den:ast, n, d }. */
export function ratioOf(p) {
  if (!p || !p.ast) return null;
  let a = p.ast;
  if (a.t === 'op' && a.op === '*' && a.r.t === 'num' && a.r.v === 100) a = a.l;
  if (a.t === 'op' && a.op === '/') return { num: a.l, den: a.r, n: Expr.ev(a.l), d: Expr.ev(a.r) };
  return null;
}
export const termsOf = (a) => (a.t === 'op' && a.op === '+' ? [...termsOf(a.l), ...termsOf(a.r)] : [a]);
export const diffOf = (a) => (a.t === 'op' && a.op === '-' ? [Expr.ev(a.l), Expr.ev(a.r)] : null);
/** Plain (non-ratio, non-text) numeric value. */
export const plain = (p) => (p && !p.text && !ratioOf(p) ? pv(p) : null);
/** Rates typed either as 0.85 or 85 → 0–1. */
export const asRate = (v) => (v > 1.5 ? v / 100 : v);

/** Decompose one social column (row id → parsed cell) into raw social fields. */
export function extractSocial(P) {
  const F = {}, D = {};
  const set = (k, v) => { if (isNum(v) && v >= 0 && F[k] == null) F[k] = round2(v); };
  let r;
  set('reach', plain(P.reach)); set('impressions', plain(P.impressions)); set('pageVisits', plain(P.visits));
  set('uniqueVisitors', plain(P.uniqueVisitors)); set('mentions', plain(P.mentions)); set('leads', plain(P.leads)); set('responseTime', plain(P.responseTime));
  if ((r = ratioOf(P.growth))) { const d = diffOf(r.num); if (d) { set('followersEnd', d[0]); set('followersStart', d[1]); } }
  if ((r = ratioOf(P.pubRate))) { set('postsPublished', r.n); set('postsPlanned', r.d); } else D.pubRate = plain(P.pubRate);
  if ((r = ratioOf(P.calendar))) { D.calR = r; D.plannedCal = r.d; } else D.calendar = plain(P.calendar);
  if ((r = ratioOf(P.organicAvg))) { D.posts1 = r.d; D.reach1 = r.n; }
  if ((r = ratioOf(P.engPerPost))) { D.posts2 = r.d; D.inter2 = r.n; }
  if ((r = ratioOf(P.engagement))) {
    const T = termsOf(r.num).map(Expr.ev);
    if (T.length === 4) { set('likes', T[0]); set('comments', T[1]); set('shares', T[2]); set('clicks', T[3]); } else D.inter = sum(T);
    D.followers = r.d;
  }
  if ((r = ratioOf(P.ctr))) { D.clicks = r.n; D.impr = r.d; } else if (plain(P.ctr) === 0) D.clicks = 0;
  if ((r = ratioOf(P.virality))) D.shares = r.n; else if (plain(P.virality) === 0) D.shares = 0;
  if ((r = ratioOf(P.acquisition))) { set('newOrganic', r.n); set('newFollowers', r.d); } else D.acq = plain(P.acquisition);
  if ((r = ratioOf(P.churn))) set('lost', r.n); else D.churn = plain(P.churn);
  if ((r = ratioOf(P.videoRate))) { set('videoViews', r.n); set('videoImpressions', r.d); }
  if ((r = ratioOf(P.watch))) D.watch = r;
  if ((r = ratioOf(P.stories))) { set('storyLast', r.n); set('storyFirst', r.d); }
  if ((r = ratioOf(P.responseRate))) { set('msgReplied', r.n); set('msgReceived', r.d); }
  if ((r = ratioOf(P.web))) { set('webSocial', r.n); set('webTotal', r.d); }
  if ((r = ratioOf(P.conversion))) set('qualifiedVisits', r.n);
  if ((r = ratioOf(P.validation))) D.valR = r; else D.validation = plain(P.validation);
  if ((r = ratioOf(P.errors))) D.errR = r; else D.errors = plain(P.errors);
  if ((r = ratioOf(P.deadlines))) { D.dlR = r; D.plannedDl = r.d; } else D.deadlines = plain(P.deadlines);
  if (P.brand) { const v = P.brand.text ? (/align|conform|oui|respect/i.test(P.brand.text) ? 100 : null) : pv(P.brand); if (isNum(v)) set('brandScore', v <= 1.5 ? v * 100 : v); }
  if (P.creativity && !P.creativity.text) { const v = pv(P.creativity); if (isNum(v) && v <= 5) set('creativityScore', v); }
  if (P.quality && !P.quality.text) { const v = pv(P.quality); if (isNum(v) && v <= 5) set('qualityScore', v); }
  // fall-backs from denominators of other ratios
  set('postsPublished', D.posts1); set('postsPublished', D.posts2); set('reach', D.reach1);
  set('followersEnd', D.followers); set('impressions', D.impr); set('postsPlanned', D.plannedCal); set('postsPlanned', D.plannedDl);
  if (isNum(D.pubRate) && isNum(F.postsPlanned)) set('postsPublished', Math.round(asRate(D.pubRate) * F.postsPlanned));
  set('postsPlanned', F.postsPublished);
  if (F.likes == null) {
    const T = isNum(D.inter) ? D.inter : isNum(D.inter2) ? D.inter2 : null;
    if (T != null) {
      const ck = isNum(D.clicks) && D.clicks <= T ? D.clicks : 0;
      const sh = isNum(D.shares) && D.shares <= T - ck ? D.shares : 0;
      set('clicks', ck); set('shares', sh); set('comments', 0); set('likes', T - ck - sh);
    } else { set('clicks', D.clicks); set('shares', D.shares); }
  }
  // ratios typed with their own denominator (e.g. 13/13 while 3 posts were published) keep their rate
  const scaled = (x, base) => (isNum(base) && x.d ? Math.round(x.n / x.d * base) : x.n);
  if (D.calR) set('postsOnTime', scaled(D.calR, F.postsPlanned));
  if (D.valR) set('firstPass', scaled(D.valR, F.postsPublished));
  if (D.errR) set('corrected', scaled(D.errR, F.postsPublished));
  if (D.dlR) set('deadlinesMet', scaled(D.dlR, F.postsPlanned));
  if (isNum(D.calendar) && isNum(F.postsPlanned)) set('postsOnTime', Math.round(asRate(D.calendar) * F.postsPlanned));
  if (isNum(D.validation) && isNum(F.postsPublished)) set('firstPass', Math.round(asRate(D.validation) * F.postsPublished));
  if (isNum(D.errors) && isNum(F.postsPublished)) set('corrected', Math.round(asRate(D.errors) * F.postsPublished));
  if (isNum(D.deadlines) && isNum(F.postsPlanned)) set('deadlinesMet', Math.round(asRate(D.deadlines) * F.postsPlanned));
  if (isNum(D.churn)) { if (D.churn === 0) set('lost', 0); else if (isNum(F.followersEnd)) set('lost', Math.round(asRate(D.churn) * F.followersEnd)); }
  if (isNum(D.acq) && isNum(F.followersStart) && isNum(F.followersEnd)) {
    const g = F.followersEnd - F.followersStart + (F.lost || 0);
    if (g > 0) { set('newFollowers', g); set('newOrganic', Math.round(asRate(D.acq) * g)); }
  }
  if (D.watch && isNum(D.watch.n) && isNum(D.watch.d)) {
    if (isNum(F.videoViews) && Math.abs(D.watch.d - F.videoViews) < 0.5) set('watchTime', D.watch.n);
    else { set('videoLength', D.watch.d); set('watchTime', D.watch.n * (F.videoViews || 1)); }
  }
  return F;
}

/**
 * Classify a free-text deliverables description ("3 posts + 1 reel, affiche") into type counters.
 * Each number is capped at 60; a part without number counts 1. Returns null if nothing recognised.
 * @returns {{tPosts:number,tVideos:number,tPrint:number,tBrand:number,tPres:number,tOther:number}|null}
 */
export function parseDeliverables(text) {
  const T = { tPosts: 0, tVideos: 0, tPrint: 0, tBrand: 0, tPres: 0, tOther: 0 }; let any = false;
  for (let part of String(text).split(/\+|,|;|\s-\s|\n/)) {
    part = norm(part).replace(/[()]/g, ' ').trim(); if (!part || part.length < 2) continue;
    const m = /^(\d+)\s*(.*)$/.exec(part); const n = m ? Math.min(+m[1], 60) : 1; const w = m ? m[2] : part;
    const k = /post/.test(w) ? 'tPosts' : /reel|vid|shooting|script|temoi/.test(w) ? 'tVideos'
      : /affiche|carte|banni|papier|flyer|kakemono|badge|roll/.test(w) ? 'tPrint' : /charte|logo|mascot|identit|slogan/.test(w) ? 'tBrand'
      : /present|catalogue|calendri|mail|modele|planif/.test(w) ? 'tPres' : 'tOther';
    T[k] += n; any = true;
  }
  return any ? T : null;
}

/** Decompose one design block into raw design fields. `stats.assumed` is incremented when volume = 1 is assumed. */
export function extractDesign(P, stats = { assumed: 0 }) {
  const F = {}, D = {}; let deliverables = '';
  const set = (k, v) => { if (isNum(v) && v >= 0 && F[k] == null) F[k] = round2(v); };
  const leadInt = (p) => (p ? (p.text ? (/^\s*(\d+)/.exec(p.text) || [])[1] * 1 || null : pv(p)) : null);
  let r; const RT = {};
  if (P.d_visuals) {
    if (P.d_visuals.text) deliverables = P.d_visuals.text;
    else if ((r = ratioOf(P.d_visuals))) RT.briefCompliant = r; else D.brief = plain(P.d_visuals);
  }
  const pairs = [['d_noRetouch', 'noMajorRetouch'], ['d_onTime', 'onTime'], ['d_retouch', 'retouchCycles'], ['d_charter', 'charterCompliant'], ['d_hours', 'hours'], ['d_postCorr', 'postCorrections']];
  for (const [k, f] of pairs) { if ((r = ratioOf(P[k]))) RT[f] = r; else D[f] = plain(P[k]); }
  // The workbook sometimes uses different denominators for the same month (15/16 vs 19/19):
  // keep the largest as the volume and rescale each ratio so its rate is preserved.
  const dens = Object.values(RT).map((x) => x.d).filter((d) => isNum(d) && d > 0);
  if (dens.length) set('visualsTotal', Math.max(...dens));
  set('proposals', leadInt(P.d_proposals)); set('benchmarks', leadInt(P.d_benchmarks));
  const types = deliverables ? parseDeliverables(deliverables) : null;
  if (types) for (const k in types) if (types[k]) set(k, types[k]);
  const hasRates = [D.brief, ...pairs.map((p) => D[p[1]])].some(isNum);
  if (!isNum(F.visualsTotal) && hasRates && !types) { F.visualsTotal = 1; stats.assumed++; }
  const total = isNum(F.visualsTotal) ? F.visualsTotal : types ? sum(Object.values(types)) : null;
  for (const f in RT) {
    const x = RT[f], val = isNum(total) && x.d ? x.n / x.d * total : x.n;
    set(f, f === 'retouchCycles' || f === 'hours' ? val : Math.round(val));
  }
  if (isNum(total)) {
    if (isNum(D.brief)) set('briefCompliant', Math.round(asRate(D.brief) * total));
    for (const f of ['noMajorRetouch', 'onTime', 'charterCompliant', 'postCorrections']) if (isNum(D[f])) set(f, Math.round(asRate(D[f]) * total));
    if (isNum(D.retouchCycles)) set('retouchCycles', D.retouchCycles * total);
    if (isNum(D.hours)) set('hours', D.hours * total);
  }
  return { f: F, deliverables };
}

/** A social column is kept only if at least one of these volume fields was recovered. */
export const HAS_VOLUME = ['followersEnd', 'reach', 'impressions', 'postsPublished', 'likes', 'pageVisits', 'videoViews'];

/**
 * @typedef {Object} ImportResult
 * @property {'kibo'|'app'|'json'} kind
 * @property {import('./fields.js').KpiRecord[]} social
 * @property {import('./fields.js').KpiRecord[]} design
 * @property {{id:string,name:string,role:string}[]} members  members found (role guessed from record types)
 * @property {string[]} entities  sorted by ENTITY_ORDER
 * @property {string[]} months    sorted
 * @property {{name:string, member:string, social:number, design:number, months:string[]}[]} sheets
 * @property {string[]} warnings  French messages
 * @property {object} [full]      json only: the migrated full state
 *
 * @typedef {{makeId?:()=>string, now?:Date}} ImportOpts
 */
const stampOf = (opts) => (opts.now || new Date()).toISOString();

/** Parse the original KIBO monitoring workbook. @returns {ImportResult} */
export function parseKiboWorkbook(XLSX, wb, opts = {}) {
  const makeId = opts.makeId || uid, ts = stampOf(opts);
  const res = { kind: 'kibo', social: [], design: [], members: [], entities: [], months: [], sheets: [], warnings: [] };
  const stats = { assumed: 0, skipped: 0 };
  for (const sn of wb.SheetNames) {
    const ws = wb.Sheets[sn]; if (!ws || !ws['!ref']) continue;
    const rg = XLSX.utils.decode_range(ws['!ref']);
    const maxR = Math.min(rg.e.r, 160), maxC = Math.min(rg.e.c, 300);
    const get = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
    const txt = (r, c) => { const x = get(r, c); return x && x.v != null && !(x.v instanceof Date) ? String(x.v).trim() : ''; };
    const refs = (addr) => { const x = ws[addr]; if (!x || x.v == null) return 0; if (isNum(x.v)) return x.v; const n = parseFloat(String(x.v).replace(',', '.')); return isFinite(n) ? n : NaN; };
    let best = { c: -1, n: 0, rows: {} };
    for (let c = 0; c <= Math.min(5, maxC); c++) {
      const rows = {}; let n = 0;
      for (let r = 0; r <= maxR; r++) { const k = matchRow(txt(r, c)); if (k && rows[k] == null) { rows[k] = r; n++; } }
      if (n > best.n) best = { c, n, rows };
    }
    if (best.n < 3) { res.warnings.push(`Feuille « ${sn} » ignorée : aucun indicateur reconnu.`); continue; }
    const kpiRows = best.rows, firstKpiRow = Math.min(...Object.values(kpiRows));
    const months = [];
    for (let r = 0; r < Math.min(firstKpiRow, 6); r++) for (let c = best.c + 1; c <= maxC; c++) { const m = monthOf(XLSX, get(r, c)); if (m) months.push({ r, c, m }); }
    if (!months.length) { res.warnings.push(`Feuille « ${sn} » : aucun mois trouvé dans l’en-tête.`); continue; }
    const headRow = months[0].r;
    const mcs = months.filter((x) => x.r === headRow).sort(by((x) => x.c));
    const blocks = mcs.map((x, i) => ({ m: x.m, c0: x.c, c1: i + 1 < mcs.length ? mcs[i + 1].c - 1 : maxC }));
    let netRow = -1;
    for (let r = headRow + 1; r < firstKpiRow; r++) { let n = 0; for (let c = blocks[0].c0; c <= maxC; c++) if (canonNetwork(txt(r, c))) n++; if (n >= 2) { netRow = r; break; } }
    let entRow = -1, entBest = 0;
    for (let r = headRow + 1; r < firstKpiRow; r++) {
      if (r === netRow) continue; let n = 0;
      for (let c = blocks[0].c0; c <= maxC; c++) { const t = txt(r, c); if (t && !canonNetwork(t) && !/^entit/i.test(t) && !matchRow(t)) n++; }
      if (n > entBest) { entBest = n; entRow = r; }
    }
    if (entRow < 0) { res.warnings.push(`Feuille « ${sn} » : ligne des entités introuvable.`); continue; }
    const member = canonMember(sn);
    const spans = [];
    for (const b of blocks) {
      const ents = [];
      for (let c = b.c0; c <= b.c1; c++) { const t = txt(entRow, c); if (t && !canonNetwork(t) && !/^entit/i.test(t)) ents.push({ c, name: canonEntity(t) }); }
      ents.forEach((e, i) => spans.push({ m: b.m, name: e.name, c0: e.c, c1: i + 1 < ents.length ? ents[i + 1].c - 1 : b.c1, cols: [] }));
    }
    let template = null;
    if (netRow >= 0) {
      for (const sp of spans) { for (let c = sp.c0; c <= sp.c1; c++) { const n = canonNetwork(txt(netRow, c)); if (n) sp.cols.push({ c, n }); } if (!template && sp.cols.length >= 2) template = sp.cols.map((x) => x.n); }
      for (const sp of spans) if (!sp.cols.length && template && sp.c1 - sp.c0 + 1 >= template.length) sp.cols = template.map((n, i) => ({ c: sp.c0 + i, n }));
    }
    const socialKeys = Object.keys(kpiRows).filter((k) => !DESIGN_ROW.has(k));
    const designKeys = Object.keys(kpiRows).filter((k) => DESIGN_ROW.has(k));
    let nS = 0, nD = 0;
    for (const sp of spans) {
      for (const col of sp.cols) {
        const P = {}; let any = false;
        for (const k of socialKeys) { const p = parseCell(get(kpiRows[k], col.c), refs); if (p) { P[k] = p; any = true; } }
        if (!any) continue;
        const f = extractSocial(P);
        if (!HAS_VOLUME.some((k) => isNum(f[k]))) { stats.skipped++; continue; }
        res.social.push({ id: makeId(), type: 'social', month: sp.m, member, entity: sp.name, network: col.n, f: fullFields('social', f), notes: '', updated_at: ts });
        nS++;
      }
      if (designKeys.length) {
        const P = {}; let any = false;
        for (const k of designKeys) for (let c = sp.c0; c <= sp.c1; c++) { const p = parseCell(get(kpiRows[k], c), refs); if (p) { P[k] = p; any = true; break; } }
        if (!any) continue;
        const { f, deliverables } = extractDesign(P, stats);
        if (!Object.values(f).some(isNum) && !deliverables) continue;
        res.design.push({ id: makeId(), type: 'design', month: sp.m, member, entity: sp.name, f: fullFields('design', f), deliverables, notes: '', updated_at: ts });
        nD++;
      }
    }
    res.sheets.push({ name: sn, member, social: nS, design: nD, months: uniq(blocks.map((b) => b.m)) });
  }
  finishImport(res, makeId);
  if (stats.assumed) res.warnings.push(`${stats.assumed} fiche(s) graphique(s) ne donnaient que des pourcentages : volume supposé = 1 visuel.`);
  if (stats.skipped) res.warnings.push(`${stats.skipped} colonne(s) sans volume exploitable (portée, abonnés, publications…) ont été ignorées.`);
  return res;
}
/** Fill months / entities / members of an ImportResult (in place). */
export function finishImport(res, makeId = uid) {
  const all = [...res.social, ...res.design];
  res.months = uniq(all.map((r) => r.month)).sort();
  res.entities = uniq(all.map((r) => r.entity)).sort(by(entityOrderKey));
  res.members = uniq(all.map((r) => r.member)).map((name) => {
    const s = res.social.some((r) => r.member === name), d = res.design.some((r) => r.member === name);
    return { id: makeId(), name, role: s && d ? 'Community manager & graphiste' : d ? 'Graphiste' : 'Community manager' };
  });
  return res;
}

/* =====================================================================
   App format (round-trip of our own export)
   ===================================================================== */
export const HEAD_SOCIAL = ['Mois', 'Membre', 'Entité', 'Réseau'];
export const HEAD_DESIGN = ['Mois', 'Membre', 'Entité'];
export function isAppWorkbook(XLSX, wb) {
  return wb.SheetNames.some((n) => { const ws = wb.Sheets[n]; const row = (XLSX.utils.sheet_to_json(ws, { header: 1, range: 0 })[0] || []).map(norm); return row[0] === 'mois' && row.includes('membre') && row.includes('entite'); });
}
export function monthFromAny(XLSX, v) {
  if (v instanceof Date) return monthOf(XLSX, { v });
  if (isNum(v)) { const p = XLSX.SSF.parse_date_code(v); return p ? p.y + '-' + String(p.m).padStart(2, '0') : null; }
  return monthOf(XLSX, { v: String(v || '') });
}
/**
 * Parse the app's own workbook. Columns are matched by field label OR field key (normalised);
 * "→ …" KPI columns are ignored. Missing member → 'Équipe'. Social rows need a network.
 * @returns {ImportResult}
 */
export function parseAppWorkbook(XLSX, wb, opts = {}) {
  const makeId = opts.makeId || uid, ts = stampOf(opts);
  const res = { kind: 'app', social: [], design: [], members: [], entities: [], months: [], sheets: [], warnings: [] };
  const labelToKey = {};
  for (const k in FIELD) { labelToKey[norm(FIELD[k].label)] = k; labelToKey[norm(k)] = k; }
  for (const n of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null });
    if (!rows.length) continue;
    const head = rows[0].map((h) => norm(h));
    if (head[0] !== 'mois' || !head.includes('entite')) continue;
    const iM = head.indexOf('membre'), iE = head.indexOf('entite'), iN = head.indexOf('reseau'), iNotes = head.indexOf('notes'), iL = head.indexOf('livrables');
    const type = iN >= 0 ? 'social' : 'design';
    const cols = head.map((h, i) => [i, labelToKey[h]]).filter(([, k]) => k && FIELD[k].type === type);
    let cnt = 0;
    for (const row of rows.slice(1)) {
      const month = monthFromAny(XLSX, row[0]); const entity = row[iE] ? canonEntity(row[iE]) : null;
      if (!month || !entity) continue;
      const f = {};
      for (const [i, k] of cols) { const v = row[i]; const x = isNum(v) ? v : evalExpr(v); if (isNum(x)) f[k] = x; }
      const rec = { id: makeId(), type, month, member: row[iM] ? String(row[iM]).trim() : 'Équipe', entity, f: fullFields(type, f), notes: iNotes >= 0 && row[iNotes] ? String(row[iNotes]) : '', updated_at: ts };
      if (type === 'social') { rec.network = canonNetwork(row[iN]) || String(row[iN] || '').trim(); if (!rec.network) continue; } else rec.deliverables = iL >= 0 && row[iL] ? String(row[iL]) : '';
      res[type].push(rec); cnt++;
    }
    res.sheets.push({ name: n, member: '—', social: type === 'social' ? cnt : 0, design: type === 'design' ? cnt : 0, months: [] });
  }
  finishImport(res, makeId);
  return res;
}
/** JSON backup of the original app (or of this app) → ImportResult with the migrated state in `full`. */
export function parseJsonBackup(obj) {
  if (!obj || (!Array.isArray(obj.social) && !Array.isArray(obj.design))) throw new Error('Fichier JSON non reconnu');
  const st = migrate(obj);
  const res = { kind: 'json', social: st.social, design: st.design, members: st.members, entities: st.entities, months: [], sheets: [], warnings: [], full: st };
  res.months = uniq([...st.social, ...st.design].map((r) => r.month)).sort();
  return res;
}
/** Read an ArrayBuffer/Uint8Array with the options the original uses. */
export const readWorkbook = (XLSX, data) => XLSX.read(data, { type: 'array', cellFormula: true, cellDates: true, cellNF: true });
/** Auto-detect app vs KIBO workbook. @returns {ImportResult} */
export const parseWorkbook = (XLSX, wb, opts = {}) => (isAppWorkbook(XLSX, wb) ? parseAppWorkbook(XLSX, wb, opts) : parseKiboWorkbook(XLSX, wb, opts));
/**
 * Parse an import file (readImportFile without File API).
 * @param {object|null} XLSX  may be null for .json
 * @param {{name:string, data?:ArrayBuffer|Uint8Array, text?:string}} file
 */
export function parseImportFile(XLSX, file, opts = {}) {
  const name = String(file.name || '').toLowerCase();
  if (name.endsWith('.json')) return parseJsonBackup(JSON.parse(file.text != null ? file.text : new TextDecoder().decode(file.data)));
  if (!XLSX) throw new Error('La librairie Excel n’a pas pu être chargée (connexion internet requise).');
  return parseWorkbook(XLSX, readWorkbook(XLSX, file.data), opts);
}

/**
 * Merge an ImportResult into existing data (applyImport, pure). Existing records with the same key
 * (type, month, member, entity, network) get their NUMERIC imported fields overlaid (+ deliverables
 * when non-empty); others are added with a fresh id. Members/entities missing from config are appended.
 * mode 'replace': existing records are all dropped (ids returned in deletedIds) before merging;
 * for a JSON import in 'replace' mode the whole migrated state is returned in `state`.
 * @param {{social:object[], design:object[], members:object[], entities:string[]}} data
 * @param {ImportResult} res
 * @param {'merge'|'replace'} mode
 * @returns {{social:object[], design:object[], members:object[], entities:string[], added:number, updated:number, deletedIds:string[], state?:object}}
 */
export function mergeImport(data, res, mode = 'merge', opts = {}) {
  const makeId = opts.makeId || uid, ts = stampOf(opts);
  const oldIds = [...(data.social || []), ...(data.design || [])].map((r) => r.id);
  if (res.kind === 'json' && mode === 'replace') {
    const st = res.full;
    const all = [...st.social, ...st.design]; all.forEach((r) => { r.updated_at = ts; });
    const keep = new Set(all.map((r) => r.id));
    return { social: st.social, design: st.design, members: st.members, entities: st.entities, added: all.length, updated: 0, deletedIds: oldIds.filter((id) => !keep.has(id)), state: st };
  }
  const out = { social: mode === 'replace' ? [] : (data.social || []).map((r) => ({ ...r })), design: mode === 'replace' ? [] : (data.design || []).map((r) => ({ ...r })) };
  let added = 0, updated = 0;
  for (const type of ['social', 'design']) {
    for (const r of res[type]) {
      const ex = findRecord(out[type], type, r.month, r.member, r.entity, r.network);
      if (ex) { ex.f = { ...ex.f, ...Object.fromEntries(Object.entries(r.f).filter(([, v]) => isNum(v))) }; if (r.deliverables) ex.deliverables = r.deliverables; ex.updated_at = ts; updated++; } else { out[type].push({ ...r, id: makeId(), updated_at: ts }); added++; }
    }
  }
  const members = [...(data.members || [])], entities = [...(data.entities || [])];
  for (const m of res.members) if (!members.some((x) => x.name === m.name)) members.push({ id: makeId(), name: m.name, role: m.role || '' });
  for (const e of res.entities) if (!entities.includes(e)) entities.push(e);
  return { social: out.social, design: out.design, members, entities, added, updated, deletedIds: mode === 'replace' ? oldIds : [] };
}

/* =====================================================================
   Export
   ===================================================================== */
/** 'YYYY-MM-DD' (UTC) of `now` — file name stamp. */
export const dateStamp = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * Rows (array of arrays, header first) of a data sheet in the app format:
 * Mois, Membre, Entité, [Réseau], <field labels…>, [Livrables], Notes, "→ <KPI label> [(%)]"…
 * Records sorted by month+member+entity+network; KPI columns = value of the KPI on that single record, rounded to 2 decimals.
 */
export function sheetRows(type, records) {
  const keys = FIELDS_OF[type], calc = calcCols(type), derive = createDeriveCache();
  const head = [...(type === 'social' ? HEAD_SOCIAL : HEAD_DESIGN), ...keys.map((k) => FIELD[k].label), ...(type === 'design' ? ['Livrables'] : []), 'Notes', ...calc.map((k) => '→ ' + k.label + (k.unit === 'pct' ? ' (%)' : ''))];
  const rows = records.slice().sort(by((r) => r.month + r.member + r.entity + (r.network || ''))).map((r) => [
    r.month, r.member, r.entity, ...(type === 'social' ? [r.network] : []), ...keys.map((k) => r.f[k]), ...(type === 'design' ? [r.deliverables || ''] : []), r.notes || '', ...calc.map((k) => r2(kpiValue(k, [r], { derive }))),
  ]);
  return [head, ...rows];
}
/** SheetJS worksheet for a data sheet (column widths + frozen header/key columns). */
export function sheetFor(XLSX, type, records) {
  const aoa = sheetRows(type, records), head = aoa[0];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = head.map((h, i) => ({ wch: i < 4 ? 16 : Math.min(28, Math.max(12, String(h).length * 0.7)) }));
  ws['!freeze'] = { xSplit: type === 'social' ? 4 : 3, ySplit: 1 };
  return ws;
}
/** "Lisez-moi" sheet rows. */
export function readmeRows(template = false, now = new Date()) {
  return [
    ['KIBO KPI Studio — ' + (template ? 'modèle de saisie' : 'export du ' + now.toLocaleDateString('fr-FR'))], [],
    ['Saisissez uniquement les chiffres bruts : les KPI (colonnes « → ») sont recalculés par l’application.'],
    ['Mois au format AAAA-MM (ex. 2026-08). Laissez vide si non applicable.'],
    ['Réimportez ce fichier depuis la page « Données » pour mettre à jour l’application.'],
  ];
}
/**
 * "Synthèse mensuelle": one row per KPI having at least one value; columns = Indicateur, Catégorie,
 * Objectif (global target, no member override), then one column per month (all records of that month).
 */
export function monthlySynthesisRows(records, targetCtx = {}) {
  const months = allMonths(records), ctx = { ...targetCtx, member: null }, derive = createDeriveCache();
  const out = [['Indicateur', 'Catégorie', 'Objectif', ...months.map(mLabel)]];
  for (const k of KPIS) {
    const vals = months.map((m) => r2(kpiValue(k, records.filter((r) => r.month === m), { derive })));
    if (vals.every((v) => v == null)) continue;
    out.push([k.label + (k.unit === 'pct' ? ' (%)' : ''), CATS[k.cat], targetTextOf(resolveTarget(k.key, ctx), k.unit), ...vals]);
  }
  return out;
}
/** "Objectifs" sheet rows: Indicateur, Type (≥ ≤ en hausse suivi), Valeur, Cible d’origine. */
export function objectivesRows(targetCtx = {}) {
  const ctx = { ...targetCtx, member: null };
  return [['Indicateur', 'Type', 'Valeur', 'Cible d’origine'], ...KPIS.map((k) => { const t = resolveTarget(k.key, ctx); return [k.label, OP_TXT[t.op], t.a ?? '', k.goal]; })];
}
/**
 * Build the export workbook (exportXlsx). template=true → empty data sheets, no synthesis/objectives.
 * Sheets: 'Lisez-moi', 'Réseaux sociaux', 'Production graphique', ['Synthèse mensuelle', 'Objectifs'].
 * @returns {{wb:object, fileName:string}}
 */
export function buildWorkbook(XLSX, { social = [], design = [], template = false, targetCtx = {}, now = new Date() } = {}) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(readmeRows(template, now)), 'Lisez-moi');
  XLSX.utils.book_append_sheet(wb, sheetFor(XLSX, 'social', template ? [] : social), 'Réseaux sociaux');
  XLSX.utils.book_append_sheet(wb, sheetFor(XLSX, 'design', template ? [] : design), 'Production graphique');
  if (!template) {
    const synth = monthlySynthesisRows([...social, ...design], targetCtx);
    const months = synth[0].length - 3;
    const ws = XLSX.utils.aoa_to_sheet(synth); ws['!cols'] = [{ wch: 44 }, { wch: 14 }, { wch: 14 }, ...Array.from({ length: months }, () => ({ wch: 14 }))];
    XLSX.utils.book_append_sheet(wb, ws, 'Synthèse mensuelle');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(objectivesRows(targetCtx)), 'Objectifs');
  }
  return { wb, fileName: template ? 'KIBO-modele-saisie.xlsx' : `KIBO-KPI-${dateStamp(now)}.xlsx` };
}
/** CSV (';' separated, UTF-8 BOM) of one data sheet. @returns {{csv:string, fileName:string}} */
export function buildCsv(XLSX, type, records, now = new Date()) {
  const csv = XLSX.utils.sheet_to_csv(sheetFor(XLSX, type, records), { FS: ';' });
  return { csv: '﻿' + csv, fileName: `KIBO-${type === 'social' ? 'reseaux' : 'graphique'}-${dateStamp(now)}.csv` };
}
/** JSON backup file name. */
export const jsonBackupFileName = (now = new Date()) => `KIBO-sauvegarde-${dateStamp(now)}.json`;
