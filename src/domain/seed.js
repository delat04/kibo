/**
 * KIBO KPI Studio — starting configuration (team, entities, per-member targets) and
 * state shape / migration of the original app's JSON (localStorage `kibo-kpi-studio:v2`, JSON backups).
 * No measurement data is seeded.
 */

import { NETWORKS, normalizeRecord } from './fields.js';
import { DEFAULT_TARGETS } from './kpis.js';

/**
 * @typedef {{id:string, name:string, role:string}} Member
 * @typedef {Object} AppState  (original persisted state, v2)
 * @property {number} v
 * @property {{createdAt:number, updatedAt:number, source:string, cfgAt:number, cfgHash:string}} meta
 * @property {Object<string,number>} tomb             deleted record ids → deletion time (ms)
 * @property {Object<string,Object<string,import('./kpis.js').Target>>} memberTargets  by member id
 * @property {{company:string, accent:string}} settings
 * @property {Member[]} members
 * @property {string[]} entities
 * @property {string[]} networks
 * @property {Object<string,import('./kpis.js').Target>} targets
 * @property {import('./fields.js').KpiRecord[]} social
 * @property {import('./fields.js').KpiRecord[]} design
 */

export const SEED = Object.freeze({
  members: [
    { id: 'm-soumaya', name: 'Soumaya Kridene', role: 'Community manager & graphiste' },
    { id: 'm-houeida', name: 'Houeida Elbeji', role: 'Community manager' },
    { id: 'm-khdija', name: 'Khdija Kchaou', role: 'Graphiste' },
    { id: 'm-mehdi', name: 'Mehdi Ben Dhafer', role: '' },
    { id: 'm-khaled', name: 'Khaled Trabelsi', role: '' },
  ],
  entities: ['KIBO', 'CFAC Group', 'TTP', 'Hayserv', 'Juriclick', 'EMBC', 'Resto Expert', 'French Innov', 'Acconselia', 'Humance Capital', 'StrategIQ', 'AccountIQ', 'Vision Compta', 'MonetIQ', 'CPAC'],
  social: [],
  design: [],
  memberTargets: {
    'm-soumaya': { d_brief: { op: 'min', a: 95 }, d_noRetouch: { op: 'min', a: 90 } },
    'm-khdija': { d_brief: { op: 'min', a: 90 }, d_noRetouch: { op: 'min', a: 70 } },
  },
});

export const DEFAULT_SETTINGS = { company: 'KIBO', accent: '#16a34a' };
export const ACCENTS = ['#16a34a', '#0d9488', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0b0f0c'];

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Configuration hash input (members, entities, networks, targets…) — cfgOf in the original. */
export const cfgOf = (st) => JSON.stringify({ s: st.settings, m: st.members, e: st.entities, n: st.networks, t: st.targets, mt: st.memberTargets });

/** @returns {AppState} */
export function emptyState(now = Date.now()) {
  return {
    v: 2, meta: { createdAt: now, updatedAt: now, source: 'vide', cfgAt: 0, cfgHash: '' }, tomb: {}, memberTargets: {},
    settings: { ...DEFAULT_SETTINGS },
    members: [], entities: [], networks: [...NETWORKS], targets: clone(DEFAULT_TARGETS),
    social: [], design: [],
  };
}

/** Empty state + SEED team/entities/memberTargets. @returns {AppState} */
export function seedState(now = Date.now()) {
  const st = emptyState(now);
  st.members = SEED.members.map((m) => ({ ...m }));
  st.entities = [...SEED.entities];
  st.memberTargets = clone(SEED.memberTargets || {});
  st.meta.cfgHash = cfgOf(st);
  return st;
}

/**
 * Upgrade any persisted/backup state to the current shape (migrate in the original):
 *  - missing targets filled from defaults; legacy generic d_hours target {max, 2} reset to default (info)
 *  - records normalised (type forced, full field map; legacy updatedAt → updated_at kept alongside)
 *  - networks default to NETWORKS; memberTargets default to SEED.memberTargets
 * @returns {AppState}
 */
/** Entities renamed after the legacy data was created (old spelling → current). */
export const ENTITY_RENAMES = { StrategiQ: 'StrategIQ', AccountiQ: 'AccountIQ', MonetiQ: 'MonetIQ' };
const renameEntity = (e) => ENTITY_RENAMES[e] || e;

export function migrate(st, now = Date.now()) {
  const base = emptyState(now);
  const out = { ...base, ...st, settings: { ...base.settings, ...(st.settings || {}) }, meta: { ...base.meta, ...(st.meta || {}) } };
  out.targets = { ...clone(DEFAULT_TARGETS), ...(st.targets || {}) };
  // Correction : l’ancienne cible générique « ≤ 2 h » n’existe pas dans le classeur (cible = temps standard par type de livrable)
  if (out.targets.d_hours && out.targets.d_hours.op === 'max' && out.targets.d_hours.a === 2) out.targets.d_hours = { ...DEFAULT_TARGETS.d_hours };
  out.social = (st.social || []).map((r) => normalizeRecord({ ...r, type: 'social', entity: renameEntity(r.entity) }));
  out.design = (st.design || []).map((r) => normalizeRecord({ ...r, type: 'design', entity: renameEntity(r.entity) }));
  if (Array.isArray(out.entities)) out.entities = [...new Set(out.entities.map(renameEntity))];
  out.networks = st.networks && st.networks.length ? st.networks : [...NETWORKS];
  out.tomb = { ...(st.tomb || {}) };
  out.memberTargets = clone(st.memberTargets || SEED.memberTargets || {});
  return out;
}
