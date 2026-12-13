/**
 * KIBO KPI Studio — aggregation & KPI engine (pure).
 *
 * Semantics preserved from the original:
 *  - Derived fields are computed per record (deriveFields), then summed over the records that have
 *    every `needs` field of the KPI → ratio-of-sums.
 *  - Stock KPI (followers): latest month's followersEnd per account (entity|network, ACROSS members),
 *    summed over accounts. On equal months the first record encountered wins.
 *  - Status: min → ok if v ≥ a, warn if v ≥ 0.8·a, else bad.
 *            max → ok if v ≤ a, warn if v ≤ 1.3·a (or ≤ 0.5 when a = 0), else bad.
 *            up  → info without previous value; ok if v > prev·1.0001, warn if v ≥ prev·0.97, else bad.
 *            info → info.   Non-numeric value → na.
 *  - Targets: member's own target (when results concern ONE member) > global targets > defaults > {op:'info'}.
 *
 * @typedef {import('./fields.js').KpiRecord} KpiRecord
 * @typedef {import('./kpis.js').Target} Target
 * @typedef {import('./kpis.js').KpiDef} KpiDef
 *
 * @typedef {Object} RecordFilter  Empty array / null / undefined = no restriction on that dimension.
 * @property {string[]|null} [months]    'YYYY-MM' keys
 * @property {string[]} [entities]
 * @property {string[]} [networks]       only restricts SOCIAL records (design records always pass)
 * @property {string[]} [members]        member names
 * @property {'social'|'design'|'both'} [type]  default 'both'
 * @property {(r:KpiRecord)=>boolean} [where]
 *
 * @typedef {Object} TargetCtx
 * @property {Object<string,Target>} [targets]        global (editable) targets; missing keys fall back to DEFAULT_TARGETS
 * @property {Object<string,Object<string,Target>>} [memberTargets]  per member ID: { [memberId]: { [kpiKey]: Target } }
 * @property {{id:string,name:string}[]} [members]    used to map record member names → ids
 * @property {string|null} [member]                   member NAME whose own targets apply (original CUR_MEMBER);
 *                                                    use effectiveMember(filter) to mimic the original.
 *
 * @typedef {'ok'|'warn'|'bad'|'info'|'na'} Status
 */

import { isNum, sum, uniq, by, avg, fmt1 } from './utils.js';
import { DESIGN_TYPE_KEYS, INTERACTION_KEYS, completeness, mAdd, mRange, mLabel, mNow } from './fields.js';
import { KPI, KPIS, DEFAULT_TARGETS, kpiOf, targetText } from './kpis.js';

/* =====================================================================
   Derivation
   ===================================================================== */
/**
 * Raw fields + derived fields of one record (dget in the original).
 * social: interactions, newFollowers (if empty), watchCapacity, mentionsTotal, rtW, rtN
 * design: visualsTotal (if empty: sum of type counters)
 * Also adds `_mm` = 'member|month' (string, ignored by sums) for memberMonths.
 * @param {KpiRecord} r
 * @returns {Object<string, number|null|string>}
 */
export function deriveFields(r) {
  const f = { ...(r.f || {}) };
  if (r.type === 'social') {
    const parts = INTERACTION_KEYS.map((k) => f[k]).filter(isNum);
    f.interactions = parts.length ? sum(parts) : null;
    if (!isNum(f.newFollowers) && isNum(f.followersStart) && isNum(f.followersEnd)) {
      const g = f.followersEnd - f.followersStart + (isNum(f.lost) ? f.lost : 0);
      f.newFollowers = g >= 0 ? g : null;
    }
    f.watchCapacity = isNum(f.videoLength) && isNum(f.videoViews) ? f.videoLength * f.videoViews : null;
    f.mentionsTotal = isNum(f.mentions) && f.mentions > 0 ? f.mentions : (isNum(f.mentionsPos) || isNum(f.mentionsNeg) ? (f.mentionsPos || 0) + (f.mentionsNeg || 0) : null);
    f.rtW = isNum(f.responseTime) ? f.responseTime * (f.msgReceived || 1) : null;
    f.rtN = isNum(f.responseTime) ? (f.msgReceived || 1) : null;
  } else {
    const t = DESIGN_TYPE_KEYS.map((k) => f[k]).filter(isNum);
    if (!isNum(f.visualsTotal) && t.length) f.visualsTotal = sum(t);
  }
  f._mm = r.member + '|' + r.month;
  return f;
}

/**
 * Optional memoised derive (equivalent of the original DCACHE). Cache entry is reused while the
 * record object, its `f` object and its timestamp are unchanged. Pass it as `opts.derive`.
 * @returns {(r:KpiRecord)=>Object}
 */
export function createDeriveCache() {
  const cache = new WeakMap();
  return (r) => {
    const stamp = r.updated_at ?? r.updatedAt;
    const c = cache.get(r);
    if (c && c.f === r.f && c.u === stamp) return c.d;
    const d = deriveFields(r);
    cache.set(r, { f: r.f, u: stamp, d });
    return d;
  };
}

/* =====================================================================
   Filtering & selection helpers
   ===================================================================== */
/** Filter records with the global-slicer semantics of the original `recs()`. */
export function filterRecords(records, o = {}) {
  const months = o.months, ents = o.entities || [], nets = o.networks || [], mems = o.members || [];
  const type = o.type || 'both';
  return records.filter((r) => (type === 'both' || r.type === type)
    && (!months || !months.length || months.includes(r.month))
    && (!ents.length || ents.includes(r.entity))
    && (r.type === 'design' || !nets.length || nets.includes(r.network))
    && (!mems.length || mems.includes(r.member))
    && (!o.where || o.where(r)));
}
/** Sorted distinct months present in the records. */
export const allMonths = (records) => uniq(records.map((r) => r.month)).sort();
/** Configured entities first, then any extra entity found in records. */
export const entityList = (entities = [], records = []) => uniq([...entities, ...records.map((r) => r.entity)]);
/** Configured member names first, then names found in records. */
export const memberNames = (members = [], records = []) => uniq([...members.map((m) => m.name), ...records.map((r) => r.member)]);
/** Configured networks first, then networks found in social records. */
export const networkList = (networks = [], records = []) => uniq([...networks, ...records.filter((r) => r.type === 'social').map((r) => r.network)]);
/** Values of `dim` present in records, ordered like `order` (entsIn/netsIn/memsIn). Values not in `order` are appended. */
export function valuesIn(records, dim, order = []) {
  const u = new Set(records.map((r) => r[dim]).filter((x) => x != null && x !== ''));
  const head = order.filter((x) => u.has(x));
  return [...head, ...[...u].filter((x) => !head.includes(x))];
}
/** Find the record of a given key (network ignored for design). */
export function findRecord(records, type, month, member, entity, network) {
  return records.find((r) => r.type === type && r.month === month && r.member === member && r.entity === entity && (type === 'design' || r.network === network)) || null;
}
/**
 * Latest earlier social record of the same account (entity × network, any member) having followersEnd —
 * the source of the automatic followersStart carry-over (prevSocial in the original).
 */
export function previousSocial(records, { entity, network, month }) {
  return records.filter((r) => r.type === 'social' && r.entity === entity && r.network === network && r.month < month && isNum(r.f.followersEnd))
    .sort(by((r) => r.month, -1))[0] || null;
}
/* =====================================================================
   KPI computation
   ===================================================================== */
/**
 * @param {KpiDef|string} k
 * @param {KpiRecord[]} records  any mix of types; filtered by k.scope
 * @param {{derive?:(r:KpiRecord)=>Object}} [opts]
 * @returns {{v:number|null, s:Object<string,number>, n:number}}  v = value, s = summed fields, n = contributing records (accounts for stock)
 */
export function kpiDetail(k, records, opts = {}) {
  k = kpiOf(k);
  const derive = opts.derive || deriveFields;
  const rs = records.filter((r) => r.type === k.scope);
  if (k.stock) {
    const best = new Map();
    for (const r of rs) {
      const d = derive(r); if (!isNum(d.followersEnd)) continue;
      const key = r.entity + '|' + r.network; const cur = best.get(key);
      if (!cur || r.month > cur.m) best.set(key, { m: r.month, v: d.followersEnd });
    }
    return best.size ? { v: sum([...best.values()].map((x) => x.v)), s: {}, n: best.size } : { v: null, s: {}, n: 0 };
  }
  const D = []; for (const r of rs) { const d = derive(r); if (k.needs.every((n) => isNum(d[n]))) D.push(d); }
  if (!D.length) return { v: null, s: {}, n: 0 };
  const s = {};
  for (const d of D) for (const key in d) if (isNum(d[key])) s[key] = (s[key] || 0) + d[key];
  const v = k.calc(s, { n: D.length, memberMonths: new Set(D.map((d) => d._mm)).size || 1 });
  return { v: isNum(v) ? v : null, s, n: D.length };
}
/** KPI value or null (kv in the original). */
export const kpiValue = (k, records, opts) => kpiDetail(k, records, opts).v;
/** All KPI values: { [key]: number|null }. */
export function computeAllKpis(records, { keys = KPIS.map((k) => k.key), derive } = {}) {
  const d = derive || createDeriveCache();
  return Object.fromEntries(keys.map((key) => [key, kpiValue(key, records, { derive: d })]));
}

/* =====================================================================
   Targets & status
   ===================================================================== */
/** Mimics the original: member-specific targets apply when exactly one member is selected. */
export const effectiveMember = (filter = {}) => (filter.members && filter.members.length === 1 ? filter.members[0] : null);
/** Member-specific target or null. */
export function memberTarget(memberName, key, ctx = {}) {
  const mem = (ctx.members || []).find((x) => x.name === memberName);
  const mt = mem && ctx.memberTargets && ctx.memberTargets[mem.id];
  return (mt && mt[key]) || null;
}
/**
 * Effective target for a KPI (tgt in the original).
 * @param {string} key
 * @param {TargetCtx} [ctx]
 * @returns {Target}
 */
export function resolveTarget(key, ctx = {}) {
  const m = ctx.member;
  return (m && memberTarget(m, key, ctx)) || (ctx.targets && ctx.targets[key]) || DEFAULT_TARGETS[key] || { op: 'info' };
}
/**
 * Status vs target (kpiStatus in the original; takes the resolved target).
 * @param {Target} t
 * @param {number|null} v
 * @param {number|null} [prev] previous-period value (only used by op 'up')
 * @returns {Status}
 */
export function kpiStatus(t, v, prev) {
  if (!isNum(v)) return 'na';
  t = t || { op: 'info' };
  if (t.op === 'min') return v >= t.a ? 'ok' : v >= t.a * 0.8 ? 'warn' : 'bad';
  if (t.op === 'max') return v <= t.a ? 'ok' : v <= (t.a === 0 ? 0.5 : t.a * 1.3) ? 'warn' : 'bad';
  if (t.op === 'up') { if (!isNum(prev)) return 'info'; return v > prev * 1.0001 ? 'ok' : v >= prev * 0.97 ? 'warn' : 'bad'; }
  return 'info';
}
/** '≥ 5 %' / '≤ 2 h' / 'En hausse' / 'Suivi' for the effective target of a KPI. */
export const targetTextFor = (key, ctx = {}) => targetText(resolveTarget(key, ctx), KPI[key].unit);
/** kpiStatus with target resolution. */
export const statusFor = (key, v, prev, ctx = {}) => kpiStatus(resolveTarget(key, ctx), v, prev);
/** Non-stock KPI keys whose effective target is min/max (TARGET_KEYS in the original). */
export const targetKeys = (ctx = {}) => KPIS.filter((k) => !k.stock && ['min', 'max'].includes(resolveTarget(k.key, ctx).op)).map((k) => k.key);

/**
 * Variation vs previous value (deltaHtml semantics, without HTML).
 * pct-unit KPIs → difference in points; others → relative % (null + isNew when prev = 0).
 * good: true/false, or null when neutral (|d| < 0.05 or op 'info').
 * @returns {null | {isNew:true} | {d:number, unit:'pt'|'%', text:string, arrow:'▲'|'▼', good:boolean|null}}
 */
export function kpiDelta(key, v, p, ctx = {}) {
  if (!isNum(v) || !isNum(p)) return null;
  const k = KPI[key], t = resolveTarget(key, ctx), lower = t.op === 'max';
  let d, unit;
  if (k.unit === 'pct') { d = v - p; unit = 'pt'; }
  else { if (p === 0) return { isNew: true, text: 'nouveau' }; d = (v - p) / Math.abs(p) * 100; unit = '%'; }
  const text = (d >= 0 ? '+' : '−') + fmt1(Math.abs(d)) + ' ' + unit;
  const good = Math.abs(d) < 0.05 || t.op === 'info' ? null : (d > 0) !== lower;
  return { d, unit, text, arrow: d >= 0 ? '▲' : '▼', good };
}

/**
 * Full evaluation of one KPI on a selection (tile / scorecard row).
 * @returns {{key:string, v:number|null, p:number|null, status:Status, target:Target, s:Object, n:number, delta:ReturnType<typeof kpiDelta>}}
 */
export function evaluateKpi(key, records, prevRecords, ctx = {}, opts = {}) {
  const det = kpiDetail(key, records, opts);
  const p = prevRecords ? kpiValue(key, prevRecords, opts) : null;
  const target = resolveTarget(key, ctx);
  return { key, v: det.v, p, status: kpiStatus(target, det.v, p), target, s: det.s, n: det.n, delta: kpiDelta(key, det.v, p, ctx) };
}

/**
 * Scorecard rows (scorecardHtml data): KPIs with a value + list of labels without data.
 * @returns {{rows:ReturnType<typeof evaluateKpi>[], missing:string[]}}
 */
export function scorecard(records, prevRecords, keys, ctx = {}, opts = {}) {
  const rows = [], missing = [];
  for (const key of keys) {
    const e = evaluateKpi(key, records, prevRecords, ctx, opts);
    if (!isNum(e.v)) { missing.push(KPI[key].label); continue; }
    rows.push(e);
  }
  return { rows, missing };
}

/**
 * Score: share of target KPIs met (warn counts half), 0–100 rounded (scoreFor in the original).
 * Skips op 'info' targets and KPIs without value; prev only computed for op 'up'.
 * @returns {{ok:number, warn:number, bad:number, n:number, score:number|null, detail:{key:string,v:number,st:Status}[]}}
 */
export function scoreFor(keys, records, prevRecords, ctx = {}, opts = {}) {
  let ok = 0, warn = 0, bad = 0; const detail = [];
  for (const key of keys) {
    const t = resolveTarget(key, ctx); if (t.op === 'info') continue;
    const v = kpiValue(key, records, opts); if (!isNum(v)) continue;
    const p = t.op === 'up' && prevRecords ? kpiValue(key, prevRecords, opts) : null;
    const st = kpiStatus(t, v, p);
    if (st === 'ok') ok++; else if (st === 'warn') warn++; else if (st === 'bad') bad++; else continue;
    detail.push({ key, v, st });
  }
  const n = ok + warn + bad;
  return { ok, warn, bad, n, score: n ? Math.round((ok + warn * 0.5) / n * 100) : null, detail };
}

/* =====================================================================
   Periods
   ===================================================================== */
/** Selected months sorted, or all months when nothing is selected (periodMonths). */
export const periodMonths = (selected = [], all = []) => (selected && selected.length ? [...selected].sort() : all);
/**
 * Previous comparable period: the same number of calendar months immediately before the selected span.
 * Returns [] when no month is selected ("Toutes les périodes" has no comparison) — prevPeriod.
 */
export function prevPeriod(selected = []) {
  if (!selected || !selected.length) return [];
  const p = [...selected].sort();
  const n = mRange(p[0], p[p.length - 1]).length;
  return mRange(mAdd(p[0], -n), mAdd(p[0], -1));
}
/**
 * Filter presets: 'last' (last month with data), 'q' (last 3 months with data),
 * 'year' (months of the latest year with data), 'all' ([]) — applyPreset.
 */
export function presetMonths(id, all = [], now = new Date()) {
  const yr = (all[all.length - 1] || mNow(now)).slice(0, 4);
  return id === 'last' ? all.slice(-1) : id === 'q' ? all.slice(-3) : id === 'year' ? all.filter((m) => m.startsWith(yr)) : [];
}
/** Which preset matches the current selection: 'all' | 'last' | 'q' | 'year' | '' (presetState). */
export function presetState(selected = [], all = []) {
  if (!selected.length) return 'all';
  const s = [...selected].sort().join();
  if (s === all.slice(-1).join()) return 'last';
  if (s === all.slice(-3).join() && all.length > 1) return 'q';
  const yr = (all[all.length - 1] || '').slice(0, 4); if (yr && s === all.filter((m) => m.startsWith(yr)).join()) return 'year';
  return '';
}
/**
 * Calendar period + its previous period (repPeriod in the report module).
 * month   → [anchor] vs [anchor − 1]
 * quarter → the 3 months of anchor's quarter vs previous quarter
 * year    → Jan–Dec of anchor's year vs previous year
 * @param {string} anchor 'YYYY-MM'
 * @param {'month'|'quarter'|'year'} [kind='month']
 */
export function comparePeriod(anchor, kind = 'month') {
  const [y, m] = anchor.split('-').map(Number), pad = (n) => String(n).padStart(2, '0');
  let months, prev, label, word, ref;
  if (kind === 'quarter') {
    const q = Math.floor((m - 1) / 3), pq = q === 0 ? [y - 1, 3] : [y, q - 1];
    months = [0, 1, 2].map((i) => `${y}-${pad(q * 3 + i + 1)}`); prev = [0, 1, 2].map((i) => `${pq[0]}-${pad(pq[1] * 3 + i + 1)}`);
    label = `${q + 1}${q === 0 ? 'er' : 'e'} trimestre ${y}`; word = 'Trimestriel'; ref = `T${pq[1] + 1} ${pq[0]}`;
  } else if (kind === 'year') {
    months = Array.from({ length: 12 }, (_, i) => `${y}-${pad(i + 1)}`); prev = Array.from({ length: 12 }, (_, i) => `${y - 1}-${pad(i + 1)}`);
    label = `Année ${y}`; word = 'Annuel'; ref = String(y - 1);
  } else {
    kind = 'month';
    months = [anchor]; prev = [mAdd(anchor, -1)]; label = mLabel(anchor); word = 'Mensuel'; ref = mLabel(prev[0]).toLowerCase();
  }
  return { anchor, months, prev, label, word, ref, kind, key: kind + ':' + months[0] };
}

/**
 * Current + previous selections for a filter (ctx() in the original).
 * @param {KpiRecord[]} records all records
 * @param {RecordFilter} filter  global slicers (months = selected months)
 */
export function selectionContext(records, filter = {}) {
  const months = allMonths(records);
  const pm = periodMonths(filter.months, months), prev = prevPeriod(filter.months);
  const base = { ...filter };
  return {
    pm, prev, months,
    soc: filterRecords(records, { ...base, type: 'social' }), des: filterRecords(records, { ...base, type: 'design' }),
    socPrev: prev.length ? filterRecords(records, { ...base, type: 'social', months: prev }) : null,
    desPrev: prev.length ? filterRecords(records, { ...base, type: 'design', months: prev }) : null,
  };
}

/* =====================================================================
   Series & breakdowns
   ===================================================================== */
/**
 * KPI value for each month (monthlyK): each month is computed on filterRecords(records, {...filter, months:[m]}).
 * @param {string[]} [months] defaults to allMonths(records)
 */
export function monthlySeries(key, records, months = allMonths(records), filter = {}, opts = {}) {
  return months.map((m) => kpiValue(key, filterRecords(records, { ...filter, months: [m] }), opts));
}
/**
 * KPI value per value of a dimension.
 * @param {string} key
 * @param {KpiRecord[]} records
 * @param {'entity'|'network'|'member'|'month'} dim
 * @param {{order?:string[], sort?:'asc'|'desc', skipNull?:boolean}} [o]
 * @returns {{value:string, v:number|null, n:number}[]}
 */
export function breakdown(key, records, dim, o = {}, opts = {}) {
  const order = o.order || (dim === 'month' ? allMonths(records) : []);
  let rows = valuesIn(records, dim, order).map((value) => {
    const d = kpiDetail(key, records.filter((r) => r[dim] === value), opts);
    return { value, v: d.v, n: d.n };
  });
  if (o.skipNull) rows = rows.filter((x) => isNum(x.v));
  if (o.sort) rows = rows.slice().sort(by((x) => (isNum(x.v) ? x.v : -Infinity), o.sort === 'desc' ? -1 : 1));
  return rows;
}
/** Two-dimensional matrix, e.g. engagement entity × network. → { rows, cols, cells[rowValue][colValue] } */
export function breakdown2(key, records, rowDim, colDim, o = {}, opts = {}) {
  const rows = valuesIn(records, rowDim, o.rowOrder || []), cols = valuesIn(records, colDim, o.colOrder || []);
  const cells = {};
  for (const rv of rows) { cells[rv] = {}; for (const cv of cols) cells[rv][cv] = kpiValue(key, records.filter((r) => r[rowDim] === rv && r[colDim] === cv), opts); }
  return { rows, cols, cells };
}
/** Default keys of the entity ranking (rankHtml). */
export const RANK_KEYS = ['followers', 'reach', 'growth', 'engagement', 'ctr', 'organicAvg', 'd_visuals', 'd_noRetouch'];
/**
 * Rank of an entity among the portfolio for each KPI (desc, or asc when target op is 'max');
 * median = sorted values[floor(n/2)] (upper median, as in the original).
 * @returns {{key:string, rank:number, n:number, v:number, med:number}[]}
 */
export function rankInPortfolio(entity, portfolio, keys = RANK_KEYS, ctx = {}, o = {}, opts = {}) {
  const ents = valuesIn(portfolio, 'entity', o.order || []);
  return keys.map((k) => {
    const vals = ents.map((x) => ({ x, v: kpiValue(k, portfolio.filter((r) => r.entity === x), opts) })).filter((q) => isNum(q.v));
    const lower = resolveTarget(k, ctx).op === 'max';
    vals.sort(by((q) => q.v, lower ? 1 : -1));
    const pos = vals.findIndex((q) => q.x === entity);
    if (pos < 0) return null;
    const med = vals.map((q) => q.v).sort((a, b) => a - b)[Math.floor(vals.length / 2)];
    return { key: k, rank: pos + 1, n: vals.length, v: vals[pos].v, med };
  }).filter(Boolean);
}
/** Sum of a raw field over records (non-numbers ignored), e.g. interaction mix charts. */
export const sumField = (records, field) => sum(records.map((r) => r.f[field]));
/** Mean completeness (0–100) of records, or null. */
export const avgCompleteness = (records) => (records.length ? avg(records.map(completeness)) * 100 : null);

/**
 * Per-member summary used by the team page (renderTeam): score with the member's own targets.
 * @param {string} member name
 * @param {KpiRecord[]} records already filtered for the period (both types)
 * @param {KpiRecord[]|null} prevRecords
 * @param {TargetCtx} ctx  (ctx.member is overridden by `member`)
 */
export function memberSummary(member, records, prevRecords, ctx = {}, opts = {}) {
  const mctx = { ...ctx, member };
  const all = records.filter((r) => r.member === member);
  const soc = all.filter((r) => r.type === 'social'), des = all.filter((r) => r.type === 'design');
  const ps = prevRecords ? prevRecords.filter((r) => r.member === member) : null;
  return {
    member, records: all.length,
    score: scoreFor(targetKeys(mctx), all, ps, mctx, opts),
    posts: kpiValue('posts', soc, opts), visuals: kpiValue('d_visuals', des, opts), engagement: kpiValue('engagement', soc, opts),
    completeness: avgCompleteness(all), entities: uniq(all.map((r) => r.entity)).length,
  };
}
