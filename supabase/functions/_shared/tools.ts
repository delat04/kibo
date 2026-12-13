// ════════════════════════════════════════════════════════════════
// Agent tool registry — one definition per tool, shared by master and workers.
//
// Design rules (Anthropic "Writing effective tools for agents"):
//  · few, workflow-shaped tools, namespaced by domain (kpi_*, records_*, report_*, ui_*, tasks_*)
//  · descriptions say WHEN to use the tool and what it returns; enums over free text
//  · human-readable identifiers in results (entity names, month labels), not opaque ids
//  · `detail: 'concise' | 'full'` on read tools; results truncated with a hint to narrow
//  · errors are actionable (say what to change), never stack traces
//  · writes never execute blindly: they produce an agent_action with a before/after
//    preview; the admin policy decides auto-apply vs user confirmation; every applied
//    action can be undone (change_log + undo_action)
//  · UI tools run in the browser (navigation, filters, focus) and need no approval
// ════════════════════════════════════════════════════════════════
import type { AgentCtx } from './ctx.ts';
import { can } from './ctx.ts';
import { loadDataset, type Dataset } from './dataset.ts';
import {
  KPI, KPIS, CATS, FIELD, FIELDS_OF, NETWORKS, filterRecords, evaluateKpi, breakdown, monthlySeries, allMonths,
  prevPeriod, comparePeriod, forecastKpi, pearson, correlationStrength, validateRecordFields, completeness,
  recKey, fullFields, mLabel, targetText, resolveTarget, scoreFor, targetKeys, memberSummary, isNum, r2, kpiCatalog,
} from './domain/index.js';
import { buildReportData, reportSections, reportDigest, migratePosts, normalizePost, postScore, POST_METRICS } from './domain/report.js';

export type Kind = 'read' | 'write' | 'ui' | 'orchestrate';

export interface ToolDef {
  name: string;
  kind: Kind;
  perm?: string;                 // permission the user must hold
  description: string;
  parameters: Record<string, unknown>;
  label: (a: any) => string;     // short French label for the step trace
  area: string;                  // icon area for the UI: data | kpi | report | team | settings | ui | task
  run?: (ctx: AgentCtx, a: any) => Promise<unknown>;
  /** writes: compute the preview (diff) without changing anything */
  preview?: (ctx: AgentCtx, a: any) => Promise<Preview>;
  /** writes: perform the change; `via` is the agent_actions id stamped on rows for undo */
  apply?: (ctx: AgentCtx, a: any, via: string) => Promise<unknown>;
  masterOnly?: boolean;
}

export interface Preview { title: string; changes: Change[]; warnings?: string[] }
export interface Change { target: string; field: string; before: unknown; after: unknown }

// ── helpers ─────────────────────────────────────────────────────
const FILTERS = {
  type: 'object',
  description: 'Slicers. Omit a key (or pass []) for "all". Months are "YYYY-MM".',
  properties: {
    months: { type: 'array', items: { type: 'string', pattern: '^\\d{4}-\\d{2}$' } },
    entities: { type: 'array', items: { type: 'string' } },
    networks: { type: 'array', items: { type: 'string', enum: NETWORKS } },
    members: { type: 'array', items: { type: 'string' }, description: 'Member display names' },
  },
  additionalProperties: false,
};
const DETAIL = { type: 'string', enum: ['concise', 'full'], default: 'concise', description: 'concise = key numbers only (default); full = include raw summed fields and record counts' };
const KPI_KEYS = KPIS.map((k: any) => k.key);
const MAX_CHARS = 14000;

const ds = new WeakMap<AgentCtx, Promise<Dataset>>();
export const dataset = (ctx: AgentCtx) => { if (!ds.has(ctx)) ds.set(ctx, loadDataset(ctx)); return ds.get(ctx)!; };
export const invalidate = (ctx: AgentCtx) => ds.delete(ctx);

const fmtV = (key: string, v: number | null) => (isNum(v) ? r2(v) : null);
const fail = (msg: string) => { throw new ToolError(msg); };
export class ToolError extends Error {}

function checkKpis(keys: string[]) {
  const bad = keys.filter((k) => !KPI[k]);
  if (bad.length) fail(`KPI inconnu : ${bad.join(', ')}. Utilise kpi_catalog pour la liste des clés (ex. engagement, reach, d_onTime).`);
}
function evalRow(key: string, recs: any[], prev: any[] | null, d: Dataset, member?: string | null, detail = 'concise') {
  const ctxT = { ...d.targetCtx, member: member ?? null };
  const e = evaluateKpi(key, recs, prev, ctxT);
  const k = KPI[key];
  const row: Record<string, unknown> = {
    kpi: key, label: k.label, unit: k.unit, value: fmtV(key, e.v), previous: fmtV(key, e.p),
    delta: (e.delta as any)?.text ?? null, status: e.status, target: targetText(e.target, k.unit),
  };
  if (detail === 'full') { row.n_records = e.n; row.fields = Object.fromEntries(Object.entries(e.s).filter(([f]) => !f.startsWith('_')).map(([f, v]) => [f, r2(v as number)])); row.formula = k.formula; }
  return row;
}
export function truncate(value: unknown): string {
  const s = JSON.stringify(value);
  if (s.length <= MAX_CHARS) return s;
  return s.slice(0, MAX_CHARS) + `… [tronqué : ${s.length} caractères. Restreins les filtres, réduis la liste de KPI ou utilise detail:"concise".]`;
}
const recLabel = (r: any) => [r.type === 'social' ? 'Réseaux' : 'Graphisme', mLabel(r.month), r.entity, r.network, r.member].filter(Boolean).join(' · ');

/** Write-side permission + entity scope check (also enforced by RLS for the master). */
function guardEntity(ctx: AgentCtx, entity?: string) {
  if (entity && ctx.entityScope && !ctx.entityScope.includes(entity)) fail(`Ton rôle n’a pas accès à l’entité « ${entity} ».`);
}

// ════════════════════════════════════════════════════════════════
// READ TOOLS
// ════════════════════════════════════════════════════════════════
const read: ToolDef[] = [
  {
    name: 'kpi_catalog', kind: 'read', perm: 'data.read', area: 'kpi',
    label: () => 'Consulter le catalogue des KPI',
    description: 'List KPI definitions (key, label, category, unit, formula, current target) and raw input fields. Use once when you need exact KPI keys or a formula; the system prompt already lists the keys.',
    parameters: { type: 'object', properties: { category: { type: 'string', enum: Object.keys(CATS) }, include_fields: { type: 'boolean', default: false } }, additionalProperties: false },
    run: async (ctx, a) => {
      const d = await dataset(ctx);
      const kpis = kpiCatalog().filter((k: any) => !a.category || k.cat === a.category)
        .map((k: any) => ({ key: k.key, label: k.label, category: k.category, scope: k.scope, unit: k.unit, formula: k.formula, target: targetText(resolveTarget(k.key, d.targetCtx), k.unit), stock: k.stock || undefined }));
      const out: any = { kpis };
      if (a.include_fields) out.fields = Object.fromEntries(Object.entries(FIELDS_OF).map(([t, keys]: any) => [t, keys.map((f: string) => ({ key: f, label: FIELD[f]?.label, unit: FIELD[f]?.unit }))]));
      return out;
    },
  },
  {
    name: 'kpi_query', kind: 'read', perm: 'data.read', area: 'kpi',
    label: (a) => `Calculer ${a.kpis?.slice(0, 3).join(', ')}${a.group_by ? ' par ' + a.group_by : ''}`,
    description: 'Compute KPI values with status vs target and variation vs the previous equivalent period, optionally broken down by month, entity, network or member. This is the main tool for any question about performance numbers. Returns human-readable rows.',
    parameters: {
      type: 'object', required: ['kpis'],
      properties: {
        kpis: { type: 'array', items: { type: 'string', enum: KPI_KEYS }, minItems: 1, maxItems: 12 },
        filters: FILTERS,
        group_by: { type: 'string', enum: ['month', 'entity', 'network', 'member'] },
        compare_previous: { type: 'boolean', default: true, description: 'Add the previous equivalent period (same length, just before)' },
        detail: DETAIL,
      },
      additionalProperties: false,
    },
    run: async (ctx, a) => {
      checkKpis(a.kpis);
      const d = await dataset(ctx), f = a.filters ?? {};
      const recs = filterRecords(d.records, f);
      const prevM = a.compare_previous === false ? [] : prevPeriod(f.months ?? []);
      const prev = prevM.length ? filterRecords(d.records, { ...f, months: prevM }) : null;
      const member = f.members?.length === 1 ? f.members[0] : null;
      const period = (f.months?.length ? [...f.months].sort() : allMonths(d.records));
      const head = { period: period.length ? `${mLabel(period[0])} → ${mLabel(period[period.length - 1])}` : 'aucune donnée', previous_period: prevM.length ? `${mLabel(prevM[0])} → ${mLabel(prevM[prevM.length - 1])}` : null, records: recs.length };
      if (!recs.length) return { ...head, rows: [], hint: 'Aucune fiche pour ces filtres. Vérifie les mois disponibles avec records_find ou data_quality_check.' };
      if (!a.group_by) return { ...head, rows: a.kpis.map((k: string) => evalRow(k, recs, prev, d, member, a.detail)) };
      const groups: Record<string, unknown[]> = {};
      for (const k of a.kpis) {
        groups[k] = breakdown(k, recs, a.group_by, { skipNull: true, sort: a.group_by === 'month' ? undefined : 'desc' })
          .map((x: any) => ({ [a.group_by]: a.group_by === 'month' ? mLabel(x.value) : x.value, value: fmtV(k, x.v), n: a.detail === 'full' ? x.n : undefined }));
      }
      return { ...head, group_by: a.group_by, units: Object.fromEntries(a.kpis.map((k: string) => [k, KPI[k].unit])), groups };
    },
  },
  {
    name: 'kpi_compare', kind: 'read', perm: 'data.read', area: 'kpi',
    label: (a) => `Comparer ${a.kind ?? 'mois'} ${a.anchor}`,
    description: 'Compare a period with its predecessor using the report logic: month vs previous month, quarter vs previous quarter, year vs previous year. Use for "how did October go vs September", "Q3 vs Q2". Returns every requested KPI with both values, delta and status.',
    parameters: {
      type: 'object', required: ['anchor'],
      properties: {
        anchor: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: 'Any month inside the period of interest' },
        kind: { type: 'string', enum: ['month', 'quarter', 'year'], default: 'month' },
        kpis: { type: 'array', items: { type: 'string', enum: KPI_KEYS }, description: 'Default: every KPI that has a target' },
        filters: FILTERS,
      },
      additionalProperties: false,
    },
    run: async (ctx, a) => {
      const d = await dataset(ctx), P = comparePeriod(a.anchor, a.kind ?? 'month');
      const base = { ...(a.filters ?? {}) };
      const cur = filterRecords(d.records, { ...base, months: P.months }), prev = filterRecords(d.records, { ...base, months: P.prev });
      const keys = a.kpis?.length ? (checkKpis(a.kpis), a.kpis) : targetKeys(d.targetCtx);
      const rows = keys.map((k: string) => evalRow(k, cur, prev, d)).filter((r: any) => r.value !== null || r.previous !== null);
      return { period: P.label, reference: P.ref, records: { current: cur.length, previous: prev.length }, score: scoreFor(keys, cur, prev, d.targetCtx).score, rows };
    },
  },
  {
    name: 'kpi_trend', kind: 'read', perm: 'data.read', area: 'kpi',
    label: (a) => `Analyser la tendance de ${a.kpi}`,
    description: 'Monthly series of one KPI with a linear forecast (next 1–6 months) and optional correlation with a second KPI. Use for trends, projections, "will we reach the target", seasonality.',
    parameters: {
      type: 'object', required: ['kpi'],
      properties: {
        kpi: { type: 'string', enum: KPI_KEYS },
        horizon: { type: 'integer', minimum: 1, maximum: 6, default: 3 },
        correlate_with: { type: 'string', enum: KPI_KEYS },
        filters: FILTERS,
      },
      additionalProperties: false,
    },
    run: async (ctx, a) => {
      const d = await dataset(ctx), f = { ...(a.filters ?? {}), months: null };
      const months = allMonths(d.records);
      const vals = monthlySeries(a.kpi, d.records, months, f);
      const fc = forecastKpi(a.kpi, d.records, a.horizon ?? 3, f);
      const out: any = {
        kpi: a.kpi, label: KPI[a.kpi].label, unit: KPI[a.kpi].unit, target: targetText(resolveTarget(a.kpi, d.targetCtx), KPI[a.kpi].unit),
        series: months.map((m: string, i: number) => ({ month: mLabel(m), value: fmtV(a.kpi, vals[i]) })),
        forecast: fc ? fc.future.map((m: string, i: number) => ({ month: mLabel(m), value: fc.forecast[i] })) : null,
        slope_per_month: fc ? r2(fc.reg.b) : null,
      };
      if (a.correlate_with) {
        const ys = monthlySeries(a.correlate_with, d.records, months, f);
        const pairs = vals.map((v: number, i: number) => [v, ys[i]]).filter(([x, y]: number[]) => isNum(x) && isNum(y));
        const r = pairs.length >= 3 ? pearson(pairs.map((p: number[]) => p[0]), pairs.map((p: number[]) => p[1])) : null;
        out.correlation = { with: a.correlate_with, r: r2(r), strength: correlationStrength(r), points: pairs.length };
      }
      return out;
    },
  },
  {
    name: 'records_find', kind: 'read', perm: 'data.read', area: 'data',
    label: (a) => `Rechercher des fiches${a.filters?.entities?.length ? ' ' + a.filters.entities.join(', ') : ''}`,
    description: 'Find raw monthly data sheets ("fiches"). One social sheet = month × entity × network × member; one design sheet = month × entity × member. Use before editing a record (to get its id and current values) or to inspect raw inputs. Paginated.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['social', 'design', 'both'], default: 'both' },
        filters: FILTERS,
        fields: { type: 'array', items: { type: 'string' }, description: 'Raw field keys to return (default: core fields). Use kpi_catalog include_fields for the list.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    run: async (ctx, a) => {
      const d = await dataset(ctx);
      const all = filterRecords(d.records, { ...(a.filters ?? {}), type: a.type ?? 'both' }).sort((x: any, y: any) => (y.month.localeCompare(x.month)) || x.entity.localeCompare(y.entity));
      const page = all.slice(a.offset ?? 0, (a.offset ?? 0) + (a.limit ?? 20));
      return {
        total: all.length, offset: a.offset ?? 0, returned: page.length,
        next_offset: (a.offset ?? 0) + page.length < all.length ? (a.offset ?? 0) + page.length : null,
        records: page.map((r: any) => ({
          id: r.id, label: recLabel(r), type: r.type, month: r.month, entity: r.entity, network: r.network, member: r.member,
          completeness: Math.round(completeness(r) * 100) + '%',
          f: Object.fromEntries(Object.entries(r.f).filter(([k, v]) => (a.fields?.length ? a.fields.includes(k) : v !== null))),
          notes: r.notes || undefined,
        })),
      };
    },
  },
  {
    name: 'data_quality_check', kind: 'read', perm: 'data.read', area: 'data',
    label: (a) => `Contrôler la qualité des données${a.month ? ' de ' + a.month : ''}`,
    description: 'Audit data for a month (or all): missing sheets per entity × network × member that existed the previous month, incomplete sheets, validation errors, and outliers (>3× or <⅓ of the previous month). Use before a report, or when numbers look wrong.',
    parameters: { type: 'object', properties: { month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' }, type: { type: 'string', enum: ['social', 'design', 'both'], default: 'both' } }, additionalProperties: false },
    run: async (ctx, a) => {
      const d = await dataset(ctx);
      const months = allMonths(d.records), m = a.month ?? months[months.length - 1];
      if (!m) return { issues: [], hint: 'Aucune donnée.' };
      const prevM = prevPeriod([m])[0];
      const cur = filterRecords(d.records, { months: [m], type: a.type ?? 'both' });
      const prev = filterRecords(d.records, { months: [prevM], type: a.type ?? 'both' });
      const curKeys = new Set(cur.map((r: any) => recKey({ ...r, month: '' })));
      const missing = prev.filter((r: any) => !curKeys.has(recKey({ ...r, month: '' }))).map((r: any) => recLabel({ ...r, month: m }));
      const incomplete = cur.filter((r: any) => completeness(r) < 1).map((r: any) => ({ id: r.id, label: recLabel(r), completeness: Math.round(completeness(r) * 100) + '%' }));
      const invalid = cur.map((r: any) => ({ id: r.id, label: recLabel(r), errors: validateRecordFields(r.type, r.f) })).filter((x: any) => x.errors.length);
      const prevBy = new Map(prev.map((r: any) => [recKey({ ...r, month: '' }), r]));
      const outliers: unknown[] = [];
      for (const r of cur) {
        const p: any = prevBy.get(recKey({ ...r, month: '' })); if (!p) continue;
        for (const [k, v] of Object.entries(r.f)) {
          const pv = p.f[k];
          if (isNum(v) && isNum(pv) && pv > 10 && ((v as number) > pv * 3 || (v as number) < pv / 3)) outliers.push({ id: r.id, label: recLabel(r), field: k, value: v, previous: pv });
        }
      }
      return { month: mLabel(m), sheets: cur.length, missing_vs_previous: missing, incomplete, invalid, outliers: outliers.slice(0, 30) };
    },
  },
  {
    name: 'team_overview', kind: 'read', perm: 'data.read', area: 'team',
    label: () => 'Analyser l’équipe',
    description: 'Per-member summary for a period: score vs own targets, posts, visuals, engagement, completeness, entities covered. Also lists members, entities and networks. Use for workload, performance reviews and "who works on what".',
    parameters: { type: 'object', properties: { filters: FILTERS }, additionalProperties: false },
    run: async (ctx, a) => {
      const d = await dataset(ctx), f = a.filters ?? {};
      const recs = filterRecords(d.records, f);
      const pm = prevPeriod(f.months ?? []);
      const prev = pm.length ? filterRecords(d.records, { ...f, months: pm }) : null;
      return {
        members: d.members.filter((m) => m.active).map((m) => {
          const s = memberSummary(m.name, recs, prev, d.targetCtx);
          return { name: m.name, role: m.role, sheets: s.records, score: s.score.score, posts: s.posts, visuals: s.visuals, engagement: r2(s.engagement), completeness: r2(s.completeness), entities: s.entities, own_targets: Object.keys(d.memberTargets[m.id] ?? {}) };
        }),
        entities: d.entities, networks: d.networks,
      };
    },
  },
  {
    name: 'report_get', kind: 'read', perm: 'report.read', area: 'report',
    label: (a) => `Lire le rapport ${a.period_key}`,
    description: 'Read the KIBO report for a period: every editable section (key, slide, title, current text — user edits included) plus a digest of the numbers behind it. Use before rewriting or checking report text.',
    parameters: {
      type: 'object', required: ['kind', 'period_key'],
      properties: { kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, period_key: { type: 'string', description: "'2026-10', '2026-Q3' or '2026'" }, sections_only: { type: 'boolean', default: false } },
      additionalProperties: false,
    },
    run: async (ctx, a) => {
      const d = await dataset(ctx);
      const data = buildReportData(d, a.kind, a.period_key);
      const { data: doc } = await ctx.db.from('report_docs').select('overrides,options').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
      const ov = doc?.overrides ?? {};
      const posts = migratePosts(doc?.options?.posts ?? [], !!doc?.options?.postsOrdered).map((p: any) => ({ id: p.id, network: p.network ?? 'Meta', entity: p.entity, title: stripHtml(p.title ?? ''), text: stripHtml(p.text ?? ''), ...Object.fromEntries(POST_METRICS.map(([k]: any) => [k, p[k]])), score: postScore(p), has_image: !!p.img }));
      const sections = reportSections(data).map((s: any) => ({ key: s.key, slide: s.slide, title: s.title, edited: s.key in ov, text: stripHtml(ov[s.key] ?? s.defaultHtml) }));
      return a.sections_only ? { sections, posts } : { sections, posts, digest: reportDigest(data) };
    },
  },
  {
    name: 'activity_log', kind: 'read', perm: 'data.read', area: 'data',
    label: () => 'Consulter l’historique des modifications',
    description: 'Recent changes to platform data (who, when, what, manual or by the agent). Use for "what changed", "who edited X", or before undoing something.',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 50, default: 15 }, table: { type: 'string', enum: ['records', 'targets', 'member_targets', 'members', 'entities', 'settings', 'report_docs'] } }, additionalProperties: false },
    run: async (ctx, a) => {
      let q = ctx.sys.from('change_log').select('id,at,actor,action_id,table_name,op,before,after,undone_at').order('id', { ascending: false }).limit(a.limit ?? 15);
      if (a.table) q = q.eq('table_name', a.table);
      if (!can(ctx, '*')) q = q.eq('actor', ctx.userId);
      const { data, error } = await q;
      if (error) fail(error.message);
      return (data ?? []).map((c: any) => ({
        at: c.at, table: c.table_name, op: c.op, by_agent: !!c.action_id, undone: !!c.undone_at,
        what: c.table_name === 'records' ? recLabel(c.after ?? c.before) : JSON.stringify(c.after ?? c.before).slice(0, 120),
        changed: c.before && c.after ? Object.keys(c.after).filter((k) => JSON.stringify(c.after[k]) !== JSON.stringify(c.before[k]) && !['updated_at', 'updated_by', 'updated_via'].includes(k)) : undefined,
      }));
    },
  },
];

// ════════════════════════════════════════════════════════════════
// WRITE TOOLS (preview → policy → apply → undoable)
// ════════════════════════════════════════════════════════════════
const RECORD_INPUT = {
  type: 'object', required: ['type', 'month', 'entity'],
  properties: {
    id: { type: 'string', description: 'Existing record id (from records_find). Omit to address the slot by type/month/entity/network/member.' },
    type: { type: 'string', enum: ['social', 'design'] },
    month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' },
    entity: { type: 'string' },
    network: { type: 'string', enum: NETWORKS, description: 'Required for social' },
    member: { type: 'string', description: 'Member display name' },
    f: { type: 'object', description: 'Raw field values to set (numbers, or null to clear). Only given keys change.', additionalProperties: { type: ['number', 'null'] } },
    notes: { type: 'string' },
  },
  additionalProperties: false,
};

function findSlot(d: Dataset, r: any) {
  if (r.id) return d.records.find((x) => x.id === r.id);
  return d.records.find((x) => recKey(x) === recKey({ ...r, member: r.member ?? '' }));
}
function validateRecordInput(d: Dataset, r: any) {
  if (r.type === 'social' && !r.network) fail('Une fiche réseaux sociaux nécessite « network » (LinkedIn, Facebook, Instagram ou TikTok).');
  if (!d.entities.includes(r.entity)) fail(`Entité « ${r.entity} » inconnue. Entités : ${d.entities.join(', ')}. Crée-la d’abord avec entities_upsert si besoin.`);
  if (r.member && !d.members.some((m) => m.name === r.member)) fail(`Membre « ${r.member} » inconnu. Membres : ${d.members.map((m) => m.name).join(', ')}.`);
  const unknown = Object.keys(r.f ?? {}).filter((k) => !FIELDS_OF[r.type].includes(k));
  if (unknown.length) fail(`Champs inconnus pour ${r.type} : ${unknown.join(', ')}. Utilise kpi_catalog avec include_fields:true.`);
}
function recordChanges(prev: any, r: any): Change[] {
  const label = recLabel(prev ?? r);
  const ch: Change[] = Object.entries(r.f ?? {}).filter(([k, v]) => (prev?.f?.[k] ?? null) !== v)
    .map(([k, v]) => ({ target: label, field: FIELD[k]?.label ?? k, before: prev?.f?.[k] ?? null, after: v }));
  if (r.notes !== undefined && r.notes !== (prev?.notes ?? '')) ch.push({ target: label, field: 'Notes', before: prev?.notes ?? '', after: r.notes });
  return ch;
}
async function writeRecord(ctx: AgentCtx, d: Dataset, r: any, via: string) {
  guardEntity(ctx, r.entity);
  const prev = findSlot(d, r);
  const f = { ...(prev?.f ?? fullFields(r.type, {})), ...(r.f ?? {}) };
  const row = { type: r.type, month: r.month, entity: r.entity, network: r.type === 'social' ? r.network : null, member: r.member ?? prev?.member ?? null, f, notes: r.notes ?? prev?.notes ?? '', source: 'agent', updated_via: via, updated_by: ctx.userId };
  const q = prev ? ctx.db.from('records').update(row).eq('id', prev.id).select('id').single() : ctx.db.from('records').insert({ ...row, created_by: ctx.userId }).select('id').single();
  const { data, error } = await q;
  if (error) fail(`Écriture refusée : ${error.message}`);
  return data!.id;
}

const write: ToolDef[] = [
  {
    name: 'records_upsert', kind: 'write', perm: 'data.write', area: 'data',
    label: (a) => `Enregistrer la fiche ${a.record?.entity ?? ''} ${a.record?.month ?? ''}`,
    description: 'Create or update ONE monthly data sheet. Only the given fields change (merge). Produces a reviewable change; depending on the admin policy it is applied immediately or waits for the user\'s approval. Prefer records_bulk_upsert for several sheets.',
    parameters: { type: 'object', required: ['record'], properties: { record: RECORD_INPUT, reason: { type: 'string', description: 'One sentence shown to the user' } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx); validateRecordInput(d, a.record); guardEntity(ctx, a.record.entity);
      const prev = findSlot(d, a.record);
      const merged = { ...(prev?.f ?? {}), ...(a.record.f ?? {}) };
      return { title: `${prev ? 'Modifier' : 'Créer'} la fiche ${recLabel(prev ?? a.record)}`, changes: recordChanges(prev, a.record), warnings: validateRecordFields(a.record.type, merged) };
    },
    apply: async (ctx, a, via) => ({ id: await writeRecord(ctx, await dataset(ctx), a.record, via) }),
  },
  {
    name: 'records_bulk_upsert', kind: 'write', perm: 'data.import', area: 'data',
    label: (a) => `Enregistrer ${a.records?.length ?? 0} fiches`,
    description: 'Create or update up to 60 sheets in one reviewable action (e.g. after parsing figures the user pasted, or copying last month as a starting point). Merge semantics per sheet.',
    parameters: { type: 'object', required: ['records'], properties: { records: { type: 'array', items: RECORD_INPUT, minItems: 1, maxItems: 60 }, reason: { type: 'string' } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx);
      const changes: Change[] = []; const warnings: string[] = [];
      for (const r of a.records) { validateRecordInput(d, r); guardEntity(ctx, r.entity); const p = findSlot(d, r); changes.push(...recordChanges(p, r)); warnings.push(...validateRecordFields(r.type, { ...(p?.f ?? {}), ...(r.f ?? {}) }).map((w: string) => `${recLabel(r)} : ${w}`)); }
      return { title: `Enregistrer ${a.records.length} fiche(s)`, changes, warnings };
    },
    apply: async (ctx, a, via) => { const d = await dataset(ctx); const ids = []; for (const r of a.records) ids.push(await writeRecord(ctx, d, r, via)); return { ids }; },
  },
  {
    name: 'records_delete', kind: 'write', perm: 'data.delete', area: 'data',
    label: (a) => `Supprimer ${a.ids?.length ?? 0} fiche(s)`,
    description: 'Delete sheets by id (soft delete, undoable). Always confirm the exact sheets with records_find first.',
    parameters: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 50 }, reason: { type: 'string' } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx);
      const found = a.ids.map((id: string) => d.records.find((r) => r.id === id));
      if (found.some((x: any) => !x)) fail('Certains ids sont introuvables. Relance records_find pour obtenir les ids actuels.');
      return { title: `Supprimer ${found.length} fiche(s)`, changes: found.map((r: any) => ({ target: recLabel(r), field: 'Fiche', before: 'présente', after: 'supprimée' })) };
    },
    apply: async (ctx, a, via) => {
      const { error } = await ctx.db.from('records').update({ deleted_at: new Date().toISOString(), updated_via: via, updated_by: ctx.userId }).in('id', a.ids);
      if (error) fail(error.message);
      return { deleted: a.ids.length };
    },
  },
  {
    name: 'targets_set', kind: 'write', perm: 'targets.write', area: 'settings',
    label: (a) => `Changer la cible ${a.kpi}`,
    description: 'Set the team-wide target of a KPI. op: min (≥ a), max (≤ a), up (must increase vs previous period), info (tracked, no target).',
    parameters: { type: 'object', required: ['kpi', 'op'], properties: { kpi: { type: 'string', enum: KPI_KEYS }, op: { type: 'string', enum: ['min', 'max', 'up', 'info'] }, a: { type: 'number', description: 'Threshold for min/max, in the KPI unit (percent as 0–100)' }, reason: { type: 'string' } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx); const k = KPI[a.kpi];
      if (['min', 'max'].includes(a.op) && !isNum(a.a)) fail('« a » est requis pour op min/max.');
      return { title: `Cible « ${k.label} »`, changes: [{ target: k.label, field: 'Cible', before: targetText(resolveTarget(a.kpi, d.targetCtx), k.unit), after: targetText({ op: a.op, a: a.a }, k.unit) }] };
    },
    apply: async (ctx, a, via) => {
      const { error } = await ctx.db.from('targets').upsert({ kpi_key: a.kpi, op: a.op, a: a.a ?? null, updated_via: via, updated_by: ctx.userId });
      if (error) fail(error.message); return { ok: true };
    },
  },
  {
    name: 'member_targets_set', kind: 'write', perm: 'targets.write', area: 'team',
    label: (a) => `Cible individuelle ${a.member}`,
    description: 'Set or clear (clear:true) a member-specific KPI target that overrides the team target when that member is analysed alone.',
    parameters: { type: 'object', required: ['member', 'kpi'], properties: { member: { type: 'string', description: 'Member display name' }, kpi: { type: 'string', enum: KPI_KEYS }, op: { type: 'string', enum: ['min', 'max', 'up', 'info'] }, a: { type: 'number' }, clear: { type: 'boolean' }, reason: { type: 'string' } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx); const m = d.members.find((x) => x.name === a.member);
      if (!m) fail(`Membre « ${a.member} » inconnu.`);
      const k = KPI[a.kpi], cur = d.memberTargets[m!.id]?.[a.kpi];
      return { title: `Cible de ${m!.name} · ${k.label}`, changes: [{ target: m!.name, field: k.label, before: cur ? targetText(cur, k.unit) : 'cible d’équipe', after: a.clear ? 'cible d’équipe' : targetText({ op: a.op, a: a.a }, k.unit) }] };
    },
    apply: async (ctx, a, via) => {
      const d = await dataset(ctx); const m = d.members.find((x) => x.name === a.member)!;
      const q = a.clear ? ctx.db.from('member_targets').delete().eq('member_id', m.id).eq('kpi_key', a.kpi)
        : ctx.db.from('member_targets').upsert({ member_id: m.id, kpi_key: a.kpi, op: a.op, a: a.a ?? null, updated_via: via, updated_by: ctx.userId });
      const { error } = await q; if (error) fail(error.message); return { ok: true };
    },
  },
  {
    name: 'members_upsert', kind: 'write', perm: 'team.write', area: 'team',
    label: (a) => `Mettre à jour le membre ${a.name}`,
    description: 'Add a team member, rename, change their role label, or deactivate (active:false).',
    parameters: { type: 'object', required: ['name'], properties: { id: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, active: { type: 'boolean' } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx); const m = d.members.find((x) => x.id === a.id || x.name === a.name);
      return { title: m ? `Modifier ${m.name}` : `Ajouter ${a.name}`, changes: [{ target: a.name, field: 'Membre', before: m ? `${m.name} (${m.role || '—'})` : null, after: `${a.name} (${a.role ?? m?.role ?? '—'})${a.active === false ? ' · inactif' : ''}` }] };
    },
    apply: async (ctx, a, via) => {
      const d = await dataset(ctx); const m = d.members.find((x) => x.id === a.id || x.name === a.name);
      const id = m?.id ?? 'm-' + a.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-');
      const { error } = await ctx.db.from('members').upsert({ id, name: a.name, role_label: a.role ?? m?.role ?? '', active: a.active ?? true, updated_via: via, updated_by: ctx.userId });
      if (error) fail(error.message); return { id };
    },
  },
  {
    name: 'entities_upsert', kind: 'write', perm: 'entities.write', area: 'settings',
    label: (a) => `Entité ${a.name}`,
    description: 'Add a brand/entity of the group or deactivate one (active:false).',
    parameters: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, active: { type: 'boolean', default: true } }, additionalProperties: false },
    preview: async (ctx, a) => {
      const d = await dataset(ctx); const exists = d.entities.includes(a.name);
      return { title: `${a.active === false ? 'Désactiver' : exists ? 'Mettre à jour' : 'Ajouter'} l’entité ${a.name}`, changes: [{ target: a.name, field: 'Entité', before: exists ? 'active' : null, after: a.active === false ? 'inactive' : 'active' }] };
    },
    apply: async (ctx, a, via) => {
      const { error } = await ctx.db.from('entities').upsert({ id: a.name, name: a.name, active: a.active ?? true, updated_via: via, updated_by: ctx.userId });
      if (error) fail(error.message); return { ok: true };
    },
  },
  {
    name: 'settings_update', kind: 'write', perm: 'settings.write', area: 'settings',
    label: () => 'Modifier les réglages',
    description: 'Update workspace settings (company name).',
    parameters: { type: 'object', properties: { company: { type: 'string' } }, additionalProperties: false },
    preview: async (ctx, a) => { const d = await dataset(ctx); return { title: 'Réglages', changes: Object.entries(a).map(([k, v]) => ({ target: 'Réglages', field: k, before: d.settings[k] ?? null, after: v })) }; },
    apply: async (ctx, a, via) => {
      for (const [key, value] of Object.entries(a)) { const { error } = await ctx.db.from('settings').upsert({ key, value, updated_via: via, updated_by: ctx.userId }); if (error) fail(error.message); }
      return { ok: true };
    },
  },
  {
    name: 'report_section_update', kind: 'write', perm: 'report.write', area: 'report',
    label: (a) => `Réécrire « ${a.section_key} »`,
    description: 'Replace the text of one editable report section (keys from report_get). Write French business prose grounded ONLY in numbers returned by tools; simple HTML allowed (<p>, <strong>, <em>, <ul><li>, <br>). reset:true restores the auto-generated text.',
    parameters: {
      type: 'object', required: ['kind', 'period_key', 'section_key'],
      properties: { kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, period_key: { type: 'string' }, section_key: { type: 'string' }, html: { type: 'string', maxLength: 4000 }, reset: { type: 'boolean' } },
      additionalProperties: false,
    },
    preview: async (ctx, a) => {
      if (!a.reset && !a.html) fail('Fournis « html » ou reset:true.');
      const d = await dataset(ctx); const data = buildReportData(d, a.kind, a.period_key);
      const sec = reportSections(data).find((s: any) => s.key === a.section_key);
      if (!sec) fail(`Section « ${a.section_key} » inconnue pour ce rapport. Utilise report_get pour la liste.`);
      const { data: doc } = await ctx.db.from('report_docs').select('overrides').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
      return { title: `Rapport ${a.period_key} · ${sec.title}`, changes: [{ target: sec.title, field: 'Texte', before: stripHtml(doc?.overrides?.[a.section_key] ?? sec.defaultHtml), after: a.reset ? '(texte automatique)' : stripHtml(a.html) }] };
    },
    apply: async (ctx, a, via) => {
      const { data: doc } = await ctx.db.from('report_docs').select('id,overrides').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
      const ov = { ...(doc?.overrides ?? {}) };
      if (a.reset) delete ov[a.section_key]; else ov[a.section_key] = sanitizeHtml(a.html);
      const { error } = doc
        ? await ctx.db.from('report_docs').update({ overrides: ov, updated_via: via, updated_by: ctx.userId }).eq('id', doc.id)
        : await ctx.db.from('report_docs').insert({ kind: a.kind, period_key: a.period_key, overrides: ov, updated_via: via, updated_by: ctx.userId });
      if (error) fail(error.message); return { ok: true };
    },
  },
  {
    name: 'report_post_update', kind: 'write', perm: 'report.write', area: 'report',
    label: (a) => `Modifier le post ${a.post_id}`,
    description: 'Edit one "Meilleurs posts" entry of a report (ids from report_get.posts): rewrite its title or analysis text (French, simple HTML: <p>, <strong>, <em>, <br>), fix its metrics, or change its entity/network. Use it when the user asks the IA button on a post to write, shorten or add context. Images cannot be changed by the agent.',
    parameters: {
      type: 'object', required: ['kind', 'period_key', 'post_id'],
      properties: {
        kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, period_key: { type: 'string' }, post_id: { type: 'string' },
        title: { type: 'string', maxLength: 300 }, text: { type: 'string', maxLength: 2000 },
        entity: { type: 'string' }, network: { type: 'string' },
        metrics: { type: 'object', properties: Object.fromEntries(POST_METRICS.map(([k]: any) => [k, { type: ['integer', 'null'], minimum: 0 }])), additionalProperties: false },
      },
      additionalProperties: false,
    },
    preview: async (ctx, a) => {
      const { data: doc } = await ctx.db.from('report_docs').select('options').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
      const posts = migratePosts(doc?.options?.posts ?? [], !!doc?.options?.postsOrdered);
      const p = posts.find((x: any) => x.id === a.post_id);
      if (!p) fail(`Post « ${a.post_id} » introuvable dans le rapport ${a.period_key}. Utilise report_get pour la liste des posts.`);
      const ch: Change[] = [];
      const label = `Post · ${p.entity ?? '—'} · ${p.network ?? 'Meta'}`;
      if (a.title !== undefined) ch.push({ target: label, field: 'Titre', before: stripHtml(p.title ?? ''), after: stripHtml(a.title) });
      if (a.text !== undefined) ch.push({ target: label, field: 'Texte', before: stripHtml(p.text ?? ''), after: stripHtml(a.text) });
      if (a.entity !== undefined) ch.push({ target: label, field: 'Entité', before: p.entity, after: a.entity });
      if (a.network !== undefined) ch.push({ target: label, field: 'Réseau', before: p.network ?? 'Meta', after: a.network });
      for (const [k, v] of Object.entries(a.metrics ?? {})) if (p[k] !== v) ch.push({ target: label, field: POST_METRICS.find(([m]: any) => m === k)?.[1] ?? k, before: p[k], after: v });
      return { title: `Rapport ${a.period_key} · ${label}`, changes: ch };
    },
    apply: async (ctx, a, via) => {
      const { data: doc } = await ctx.db.from('report_docs').select('id,options').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
      if (!doc) fail('Rapport introuvable.');
      const posts = migratePosts(doc!.options?.posts ?? [], !!doc!.options?.postsOrdered);
      const i = posts.findIndex((x: any) => x.id === a.post_id);
      if (i < 0) fail('Post introuvable.');
      const patch: any = { ...(a.metrics ?? {}), updatedAt: Date.now() };
      if (a.title !== undefined) patch.title = sanitizeHtml(a.title);
      if (a.text !== undefined) patch.text = sanitizeHtml(a.text);
      if (a.entity !== undefined) patch.entity = a.entity;
      if (a.network !== undefined) patch.network = a.network;
      posts[i] = normalizePost({ ...posts[i], ...patch });
      const { error } = await ctx.db.from('report_docs').update({ options: { ...(doc!.options ?? {}), posts, postsOrdered: true }, updated_via: via, updated_by: ctx.userId }).eq('id', doc!.id);
      if (error) fail(error.message); return { ok: true };
    },
  },
  {
    name: 'report_version_save', kind: 'write', perm: 'report.write', area: 'report',
    label: (a) => `Enregistrer une version du rapport ${a.period_key}`,
    description: 'Freeze the current report (numbers + texts) as a numbered version, as a draft or final. Required before sharing.',
    parameters: { type: 'object', required: ['kind', 'period_key'], properties: { kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, period_key: { type: 'string' }, label: { type: 'string' }, status: { type: 'string', enum: ['draft', 'final'], default: 'draft' } }, additionalProperties: false },
    preview: async (_ctx, a) => ({ title: `Version ${a.status ?? 'draft'} du rapport ${a.period_key}`, changes: [{ target: `Rapport ${a.period_key}`, field: 'Version', before: null, after: a.label || (a.status === 'final' ? 'finale' : 'brouillon') }] }),
    apply: async (ctx, a) => {
      const d = await dataset(ctx); const snapshot = buildReportData(d, a.kind, a.period_key);
      let { data: doc } = await ctx.db.from('report_docs').select('id').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
      if (!doc) ({ data: doc } = await ctx.db.from('report_docs').insert({ kind: a.kind, period_key: a.period_key }).select('id').single());
      const { data, error } = await ctx.db.rpc('report_save_version', { p_doc: doc!.id, p_label: a.label ?? '', p_snapshot: snapshot, p_status: a.status ?? 'draft', p_source: ctx.actor === 'worker' ? 'schedule' : 'agent' });
      if (error) fail(error.message); return { version_id: data.id, version: data.version };
    },
  },
  {
    name: 'report_schedule_set', kind: 'write', perm: 'report.schedule', area: 'report',
    label: (a) => `Planifier le rapport ${a.kind}`,
    description: 'Create/update the automatic draft schedule for monthly, quarterly or yearly reports (a worker drafts the analyses and saves a draft version on that day).',
    parameters: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, day_of_month: { type: 'integer', minimum: 1, maximum: 28, default: 2 }, hour_utc: { type: 'integer', minimum: 0, maximum: 23, default: 6 }, enabled: { type: 'boolean', default: true } }, additionalProperties: false },
    preview: async (_ctx, a) => ({ title: `Planification ${a.kind}`, changes: [{ target: 'Rapport ' + a.kind, field: 'Planification', before: null, after: a.enabled === false ? 'désactivée' : `le ${a.day_of_month ?? 2} à ${a.hour_utc ?? 6}h UTC` }] }),
    apply: async (ctx, a) => {
      const { error } = await ctx.db.from('report_schedules').upsert({ kind: a.kind, day_of_month: a.day_of_month ?? 2, hour_utc: a.hour_utc ?? 6, enabled: a.enabled ?? true, owner_id: ctx.userId }, { onConflict: 'kind' });
      if (error) fail(error.message); return { ok: true };
    },
  },
  {
    name: 'report_share_create', kind: 'write', perm: 'report.publish', area: 'report',
    label: (a) => `Créer un lien de partage ${a.period_key}`,
    description: 'Create a read-only public link to the latest saved version of a report (or a given version_id). Returns the URL path.',
    parameters: { type: 'object', required: ['kind', 'period_key'], properties: { kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, period_key: { type: 'string' }, version_id: { type: 'string' }, expires_in_days: { type: 'integer', minimum: 1, maximum: 365, default: 30 } }, additionalProperties: false },
    preview: async (_ctx, a) => ({ title: `Lien de partage du rapport ${a.period_key}`, changes: [{ target: `Rapport ${a.period_key}`, field: 'Lien public', before: null, after: `valable ${a.expires_in_days ?? 30} jours` }] }),
    apply: async (ctx, a) => {
      let vid = a.version_id;
      if (!vid) {
        const { data: doc } = await ctx.db.from('report_docs').select('id').eq('kind', a.kind).eq('period_key', a.period_key).maybeSingle();
        const { data: v } = doc ? await ctx.db.from('report_versions').select('id').eq('doc_id', doc.id).order('version', { ascending: false }).limit(1).maybeSingle() : { data: null };
        if (!v) fail('Aucune version enregistrée : appelle report_version_save d’abord.');
        vid = v!.id;
      }
      const { data, error } = await ctx.db.from('report_shares').insert({ version_id: vid, expires_at: new Date(Date.now() + (a.expires_in_days ?? 30) * 864e5).toISOString() }).select('token').single();
      if (error) fail(error.message); return { path: `/s/${data!.token}` };
    },
  },
];

// ════════════════════════════════════════════════════════════════
// UI TOOLS (executed by the browser)
// ════════════════════════════════════════════════════════════════
const PAGES = ['overview', 'report', 'entry', 'data', 'social', 'design', 'team', 'entity', 'trends', 'settings'];
const ui: ToolDef[] = [
  { name: 'ui_navigate', kind: 'ui', area: 'ui', label: (a) => `Ouvrir la page ${a.page}`, masterOnly: true,
    description: 'Open a page of the app for the user. entity page takes params.name; settings takes params.tab (targets|team|entities|roles|agent|appearance).',
    parameters: { type: 'object', required: ['page'], properties: { page: { type: 'string', enum: PAGES }, params: { type: 'object', additionalProperties: { type: 'string' } } }, additionalProperties: false } },
  { name: 'ui_set_filters', kind: 'ui', area: 'ui', label: () => 'Appliquer des filtres', masterOnly: true,
    description: 'Set the global slicers the user sees on every analysis page (months, entities, networks, members). Use after answering, so the screen shows what you described.',
    parameters: FILTERS },
  { name: 'ui_focus', kind: 'ui', area: 'ui', label: (a) => `Mettre en évidence ${a.target}`, masterOnly: true,
    description: 'Scroll to and highlight a chart or record on the current page (ids from ui.visible_charts or records_find).',
    parameters: { type: 'object', required: ['target'], properties: { target: { type: 'string' } }, additionalProperties: false } },
  { name: 'ui_open_entry', kind: 'ui', area: 'ui', label: () => 'Préparer une saisie', masterOnly: true,
    description: 'Open the data-entry form pre-filled (slot + optional field values) so the USER reviews and saves it. Use when the user wants to type the numbers themselves.',
    parameters: { type: 'object', required: ['type', 'month', 'entity'], properties: { type: { type: 'string', enum: ['social', 'design'] }, month: { type: 'string' }, entity: { type: 'string' }, network: { type: 'string', enum: NETWORKS }, member: { type: 'string' }, f: { type: 'object' } }, additionalProperties: false } },
  { name: 'ui_dashboard_configure', kind: 'ui', area: 'ui', label: () => 'Personnaliser le tableau de bord', masterOnly: true,
    description: 'Choose which KPIs and charts appear on the USER’s own dashboard (personal preference, saved to their account, no approval needed). tiles = 1–8 main KPI tiles with sparklines (4 recommended), strip = up to 12 small tiles, charts = chart ids among ov-reach, ov-focus, ov-eng-entity, ov-audience, ov-design. Only pass the zones you change; reset:true restores the default layout. ui_state.dashboard_layout holds the current layout. Pick KPIs that fit the user’s role and the data that exists.',
    parameters: { type: 'object', properties: { tiles: { type: 'array', items: { type: 'string', enum: KPI_KEYS }, maxItems: 8 }, strip: { type: 'array', items: { type: 'string', enum: KPI_KEYS }, maxItems: 12 }, charts: { type: 'array', items: { type: 'string', enum: ['ov-reach', 'ov-focus', 'ov-eng-entity', 'ov-audience', 'ov-design'] } }, reset: { type: 'boolean' } }, additionalProperties: false } },
  { name: 'ui_open_report', kind: 'ui', area: 'ui', label: (a) => `Ouvrir le rapport ${a.period_key}`, masterOnly: true,
    description: 'Open the report page on a period.',
    parameters: { type: 'object', required: ['kind', 'period_key'], properties: { kind: { type: 'string', enum: ['month', 'quarter', 'year'] }, period_key: { type: 'string' } }, additionalProperties: false } },
];

// ════════════════════════════════════════════════════════════════
// ORCHESTRATION (master only)
// ════════════════════════════════════════════════════════════════
export const DELEGABLE = [...read, ...write].map((t) => t.name);
const orchestrate: ToolDef[] = [
  {
    name: 'tasks_delegate', kind: 'orchestrate', area: 'task', masterOnly: true, perm: 'agent.use',
    label: (a) => `Déléguer : ${a.title}`,
    description: 'Hand a self-contained sub-task to a background worker (Claude Sonnet) with an explicit tool allow-list. Use for long or parallelisable work: drafting all report sections, auditing every entity, bulk analysis. Workers heartbeat and checkpoint, so they survive crashes. The brief must contain everything the worker needs (it does not see this conversation). Several delegations in one turn run in parallel. wait:true blocks up to ~90 s for the result; otherwise you get a task id and the user sees progress in the task tray.',
    parameters: {
      type: 'object', required: ['title', 'goal', 'tools'],
      properties: {
        title: { type: 'string', maxLength: 80, description: 'Short French title shown to the user' },
        goal: { type: 'string', description: 'Complete brief: objective, scope (period, entities), expected output format, constraints' },
        tools: { type: 'array', items: { type: 'string', enum: DELEGABLE }, minItems: 1 },
        input: { type: 'object', description: 'Context slice to pass (filters, period, ids, numbers already known)' },
        wait: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tasks_status', kind: 'orchestrate', area: 'task', masterOnly: true,
    label: () => 'Suivre les tâches',
    description: 'Status, progress, last heartbeat and result of background tasks (yours, from this conversation or the tray).',
    parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, additionalProperties: false },
    run: async (ctx, a) => {
      let q = ctx.sys.from('agent_tasks').select('id,title,status,progress,progress_label,attempts,heartbeat_at,result,error').eq('user_id', ctx.userId).order('created_at', { ascending: false }).limit(10);
      if (a.ids?.length) q = q.in('id', a.ids);
      const { data } = await q; return data;
    },
  },
  {
    name: 'actions_undo', kind: 'orchestrate', area: 'data', masterOnly: true,
    label: () => 'Annuler une action',
    description: 'Undo an action the agent applied earlier (restores every row it changed). Use when the user asks to revert.',
    parameters: { type: 'object', required: ['action_id'], properties: { action_id: { type: 'string' } }, additionalProperties: false },
    run: async (ctx, a) => {
      const { data, error } = await ctx.db.rpc('undo_action', { p_action: a.action_id });
      if (error) fail(error.message); invalidate(ctx); return { restored_changes: data };
    },
  },
];

export const TOOLS: ToolDef[] = [...read, ...write, ...ui, ...orchestrate];
export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

/** Tools offered to a model: filtered by permission, policy, and actor. */
export function toolsFor(ctx: AgentCtx, allow?: string[]) {
  return TOOLS.filter((t) => {
    if (allow && !allow.includes(t.name)) return false;
    if (ctx.actor === 'worker' && (t.masterOnly || t.kind === 'ui')) return false;
    if (!can(ctx, t.perm)) return false;
    if (t.kind === 'write' && (!can(ctx, 'agent.write') || ctx.policies[t.name] === 'disabled')) return false;
    return true;
  });
}
export const specs = (tools: ToolDef[]) => tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }));

export const KPI_DIGEST = () => Object.entries(CATS).map(([c, label]) => `${label}: ${KPIS.filter((k: any) => k.cat === c).map((k: any) => `${k.key} (${k.label})`).join(', ')}`).join('\n');

export function stripHtml(s: string) { return String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim(); }
export function sanitizeHtml(s: string) {
  return String(s ?? '').replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?!\/?(p|strong|em|b|i|ul|ol|li|br|span)\b)[^>]*>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '').replace(/\son\w+='[^']*'/gi, '').replace(/javascript:/gi, '');
}
