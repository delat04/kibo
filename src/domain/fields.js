/**
 * KIBO KPI Studio — field catalog (raw inputs), record shape, networks, months.
 * Ported from the original single-file app (French UI). Pure, no DOM, no globals.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MONTH KEY FORMAT: 'YYYY-MM' (zero-padded month, e.g. '2026-08').
 * Lexicographic order === chronological order, so month keys are compared and
 * sorted as plain strings everywhere (e.g. `r.month > cur.m`, `.sort()`).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @typedef {'social'|'design'} RecordType
 *
 * @typedef {Object} KpiRecord  One monthly "fiche" (data sheet).
 *   Social sheet  = one member × entity × network × month.
 *   Design sheet  = one member × entity × month (no network).
 * @property {string} id
 * @property {RecordType} type
 * @property {string} month        'YYYY-MM'
 * @property {string} member       Member DISPLAY NAME (not the member id) — the original keys
 *                                 records by name; memberTargets are keyed by member id and
 *                                 resolved through the members list (see aggregate.resolveTarget).
 * @property {string} entity       Entity name (canonical, see ENTITY_CANON in excel.js / seed.js)
 * @property {string} [network]    Social only: 'LinkedIn' | 'Facebook' | 'Instagram' | 'TikTok' | custom
 * @property {Object<string, number|null>} f
 *                                 Raw field values. Stored "full": every key of FIELDS_OF[type] is
 *                                 present, null when not filled (see fullFields()). Never contains
 *                                 derived keys (interactions, watchCapacity… are computed on the fly).
 * @property {string} notes        Free text ('' when empty)
 * @property {string} [deliverables] Design only: free-text description of deliverables ('' when empty)
 * @property {string} [updated_at] ISO timestamp (new app / Supabase)
 * @property {number} [updatedAt]  Legacy: ms epoch used by the original app (accepted on input,
 *                                 converted by normalizeRecord()).
 *
 * Uniqueness: one record per recKey(r) = type|month|member|entity|network.
 */

import { isNum, sum } from './utils.js';

/* ---------- Networks ---------- */
export const NETWORKS = ['LinkedIn', 'Facebook', 'Instagram', 'TikTok'];

/* ---------- Months ---------- */
export const MONTHS_FR = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
export const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const MONTH_RE = /^\d{4}-\d{2}$/;
export const isMonthKey = (m) => typeof m === 'string' && MONTH_RE.test(m);
/** '2026-08' → 'Août 2026' */
export const mLabel = (m) => { if (!m) return '—'; const [y, mm] = m.split('-'); return MONTHS_FR[+mm - 1] + ' ' + y; };
/** '2026-08' → 'août 26' */
export const mShort = (m) => { if (!m) return '—'; const [y, mm] = m.split('-'); return MONTHS_SHORT[+mm - 1] + ' ' + y.slice(2); };
/** Add n months (n may be negative). */
export const mAdd = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 1 + n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
/** Current month key; pass a Date for determinism. */
export const mNow = (date = new Date()) => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
/** Inclusive range a..b (max 120 months). */
export function mRange(a, b) { const out = []; let m = a; while (m <= b && out.length < 120) { out.push(m); m = mAdd(m, 1); } return out; }
/** Month key from year + 1-based month index. */
export const mKey = (y, m) => y + '-' + String(m).padStart(2, '0');

/* ---------- Field kinds & units ----------
   kind: 'int' (count) | 'dec' (decimal) | 'pct' (0–100) | 'score' (0–5).
   Note: the original never enforces integers for 'int'; only the rules in validateValue(). */
/** Display unit suffix of an input field (FIELD_UNIT in the original). */
export const FIELD_UNIT = { watchTime: 's', videoLength: 's', responseTime: 'h', adSpend: 'TND', revenue: 'TND', hours: 'h', brandScore: '%', creativityScore: '/5', qualityScore: '/5' };

/* ---------- Field catalog ---------- */
// [key, label, kind, hint]
export const SOCIAL_GROUPS = [
  { id: 'audience', title: 'Audience', icon: 'users', desc: 'Évolution de la communauté', fields: [
    ['followersStart', 'Abonnés en début de mois', 'int', 'Repris automatiquement de la fin du mois précédent'],
    ['followersEnd', 'Abonnés en fin de mois', 'int', ''],
    ['newFollowers', 'Nouveaux abonnés (total)', 'int', 'Si vide : fin − début + perdus'],
    ['newOrganic', 'dont abonnés organiques', 'int', 'Gagnés sans campagne payante'],
    ['lost', 'Abonnés perdus', 'int', 'Désabonnements du mois'],
  ] },
  { id: 'visibility', title: 'Visibilité', icon: 'eye', desc: 'Portée, impressions et visites', fields: [
    ['reach', 'Portée totale', 'int', 'Utilisateurs uniques ayant vu le contenu'],
    ['impressions', 'Impressions', 'int', 'Nombre total d’affichages'],
    ['pageVisits', 'Visites de la page', 'int', ''],
    ['uniqueVisitors', 'Visiteurs uniques de la page', 'int', ''],
    ['mentions', 'Mentions de la marque', 'int', 'Comptage manuel ou outil de veille'],
  ] },
  { id: 'engagement', title: 'Engagement', icon: 'heart', desc: 'Interactions avec les publications', fields: [
    ['likes', 'Réactions (J’aime…)', 'int', ''],
    ['comments', 'Commentaires', 'int', ''],
    ['shares', 'Partages', 'int', ''],
    ['clicks', 'Clics sur les liens', 'int', ''],
  ] },
  { id: 'editorial', title: 'Éditorial & qualité', icon: 'calendar', desc: 'Calendrier, validation, charte', fields: [
    ['postsPlanned', 'Publications prévues au calendrier', 'int', ''],
    ['postsPublished', 'Publications réalisées', 'int', ''],
    ['postsOnTime', 'Publiées à la date prévue', 'int', ''],
    ['firstPass', 'Validées du premier coup', 'int', 'Sans retouche demandée'],
    ['corrected', 'Ayant nécessité une correction', 'int', ''],
    ['deadlinesMet', 'Livrées dans les délais internes', 'int', ''],
    ['brandScore', 'Alignement avec la charte de marque', 'pct', 'Revue qualitative : 0 à 100 %'],
    ['creativityScore', 'Créativité & innovation', 'score', 'Note du responsable marketing, sur 5'],
    ['ideasCollected', 'Idées de veille collectées', 'int', ''],
    ['ideasUsed', 'Idées de veille utilisées', 'int', ''],
  ] },
  { id: 'video', title: 'Vidéo & stories', icon: 'video', desc: 'Reels, vidéos et stories', optional: true, fields: [
    ['videoImpressions', 'Impressions vidéo', 'int', ''],
    ['videoViews', 'Vues vidéo', 'int', ''],
    ['watchTime', 'Temps total de visionnage', 'dec', 'En secondes'],
    ['videoLength', 'Durée moyenne d’une vidéo', 'dec', 'En secondes'],
    ['storyFirst', 'Vues de la première story', 'int', ''],
    ['storyLast', 'Vues de la dernière story', 'int', ''],
  ] },
  { id: 'community', title: 'Communauté', icon: 'message', desc: 'Messages, réactivité et sentiment', optional: true, fields: [
    ['msgReceived', 'Messages reçus', 'int', ''],
    ['msgReplied', 'Réponses envoyées', 'int', ''],
    ['responseTime', 'Délai moyen de réponse', 'dec', 'En heures ouvrées'],
    ['qualityScore', 'Qualité des échanges', 'score', 'Audit conversationnel, sur 5'],
    ['mentionsPos', 'Mentions positives', 'int', ''],
    ['mentionsNeg', 'Mentions négatives', 'int', ''],
  ] },
  { id: 'conversion', title: 'Conversion & ROI', icon: 'dollar', desc: 'Trafic site, leads et budget', optional: true, fields: [
    ['webSocial', 'Visites du site depuis les réseaux', 'int', 'Google Analytics — canal « Social »'],
    ['webTotal', 'Trafic total du site', 'int', ''],
    ['qualifiedVisits', 'Visites qualifiées', 'int', 'Visites de qualité parmi les clics saisis dans « Engagement »'],
    ['leads', 'Leads générés', 'int', 'Formulaires, DM qualifiés…'],
    ['adSpend', 'Budget publicitaire', 'dec', 'En TND'],
    ['revenue', 'Revenus générés', 'dec', 'En TND'],
  ] },
];
export const DESIGN_GROUPS = [
  { id: 'production', title: 'Production', icon: 'layers', desc: 'Volume et types de livrables', fields: [
    ['visualsTotal', 'Visuels produits (total)', 'int', 'Si vide : somme des types ci-dessous'],
    ['tPosts', 'Posts', 'int', ''],
    ['tVideos', 'Reels & vidéos', 'int', ''],
    ['tPrint', 'Print (affiches, cartes…)', 'int', ''],
    ['tBrand', 'Identité (logos, chartes…)', 'int', ''],
    ['tPres', 'Présentations & documents', 'int', ''],
    ['tOther', 'Autres livrables', 'int', ''],
  ] },
  { id: 'dquality', title: 'Qualité', icon: 'check', desc: 'Conformité et retouches', fields: [
    ['briefCompliant', 'Conformes au brief', 'int', ''],
    ['noMajorRetouch', 'Validés sans retouche majeure', 'int', ''],
    ['charterCompliant', 'Conformes à la charte graphique', 'int', ''],
    ['retouchCycles', 'Cycles de retouches (total)', 'int', ''],
    ['postCorrections', 'Corrections post-validation', 'int', ''],
  ] },
  { id: 'dtime', title: 'Délais & temps', icon: 'clock', desc: 'Respect des délais et temps passé', fields: [
    ['onTime', 'Livrés dans les délais', 'int', ''],
    ['hours', 'Heures de production (total)', 'dec', ''],
  ] },
  { id: 'dcreative', title: 'Créativité & veille', icon: 'bulb', desc: 'Force de proposition', fields: [
    ['proposals', 'Propositions créatives', 'int', 'Nouvelles idées ou formats proposés'],
    ['benchmarks', 'Benchmarks / tendances présentés', 'int', 'Veille créative partagée à l’équipe'],
  ] },
];
export const GROUPS = { social: SOCIAL_GROUPS, design: DESIGN_GROUPS };

/** Short lowercase labels (used inside formula text). Includes derived keys. */
export const SHORT = {
  followersStart: 'abonnés début', followersEnd: 'abonnés fin', newFollowers: 'nouveaux abonnés', newOrganic: 'abonnés organiques', lost: 'abonnés perdus',
  reach: 'portée', impressions: 'impressions', pageVisits: 'visites', uniqueVisitors: 'visiteurs uniques', mentions: 'mentions',
  likes: 'réactions', comments: 'commentaires', shares: 'partages', clicks: 'clics', interactions: 'interactions',
  postsPlanned: 'prévues', postsPublished: 'publiées', postsOnTime: 'à temps', firstPass: 'validées 1er coup', corrected: 'corrigées', deadlinesMet: 'dans les délais',
  brandScore: 'score charte', creativityScore: 'note créativité', ideasCollected: 'idées collectées', ideasUsed: 'idées utilisées',
  videoImpressions: 'impressions vidéo', videoViews: 'vues vidéo', watchTime: 'temps visionné', videoLength: 'durée vidéo', watchCapacity: 'durée × vues', storyFirst: 'vues 1re story', storyLast: 'vues dernière story',
  msgReceived: 'messages reçus', msgReplied: 'réponses', responseTime: 'délai', qualityScore: 'note qualité', mentionsPos: 'positives', mentionsNeg: 'négatives', mentionsTotal: 'mentions',
  webSocial: 'visites sociales', webTotal: 'trafic total', qualifiedVisits: 'visites qualifiées', leads: 'leads', adSpend: 'dépenses', revenue: 'revenus',
  visualsTotal: 'visuels', briefCompliant: 'conformes brief', noMajorRetouch: 'sans retouche majeure', charterCompliant: 'conformes charte', retouchCycles: 'cycles de retouches',
  postCorrections: 'corrections', onTime: 'dans les délais', hours: 'heures', proposals: 'propositions', benchmarks: 'benchmarks',
};

/** Essential fields per type: drive completeness(). */
export const CORE = {
  social: ['followersStart', 'followersEnd', 'reach', 'impressions', 'likes', 'comments', 'shares', 'clicks', 'postsPlanned', 'postsPublished'],
  design: ['visualsTotal', 'noMajorRetouch', 'onTime', 'retouchCycles', 'charterCompliant', 'hours'],
};
/** Columns of the "grille rapide" (quick grid) + the KPI columns recomputed live. */
export const GRID_COLS = {
  social: ['followersStart', 'followersEnd', 'newOrganic', 'lost', 'reach', 'impressions', 'pageVisits', 'likes', 'comments', 'shares', 'clicks', 'postsPlanned', 'postsPublished', 'postsOnTime'],
  design: ['visualsTotal', 'briefCompliant', 'noMajorRetouch', 'onTime', 'retouchCycles', 'charterCompliant', 'hours', 'postCorrections', 'proposals'],
};
export const GRID_CALC = { social: ['growth', 'engagement', 'ctr', 'pubRate'], design: ['d_noRetouch', 'd_onTime', 'd_retouch', 'd_hours'] };

/** Design deliverable type counters (summed into visualsTotal when it is empty). */
export const DESIGN_TYPE_KEYS = ['tPosts', 'tVideos', 'tPrint', 'tBrand', 'tPres', 'tOther'];
/** Interaction components (summed into the derived `interactions`). */
export const INTERACTION_KEYS = ['likes', 'comments', 'shares', 'clicks'];

/**
 * @typedef {Object} FieldDef
 * @property {string} key
 * @property {string} label     French label
 * @property {'int'|'dec'|'pct'|'score'} kind
 * @property {string} hint
 * @property {string} group     group id
 * @property {RecordType} type
 * @property {string} unit      display suffix ('' | 's' | 'h' | 'TND' | '%' | '/5')
 * @property {string} short     short label
 * @property {boolean} core     part of CORE[type]
 * @property {boolean} optional group is optional
 * @property {number} min       always 0
 * @property {number|null} max  100 for pct, 5 for score, else null
 */
/** @type {Object<string, FieldDef>} */
export const FIELD = {};
for (const [type, groups] of [['social', SOCIAL_GROUPS], ['design', DESIGN_GROUPS]]) {
  for (const g of groups) {
    for (const [key, label, kind, hint] of g.fields) {
      FIELD[key] = {
        key, label, kind, hint, group: g.id, type,
        unit: FIELD_UNIT[key] || '', short: SHORT[key] || key, core: CORE[type].includes(key), optional: !!g.optional,
        min: 0, max: kind === 'pct' ? 100 : kind === 'score' ? 5 : null,
      };
    }
  }
}
/** Ordered field keys per record type. */
export const FIELDS_OF = { social: SOCIAL_GROUPS.flatMap((g) => g.fields.map((f) => f[0])), design: DESIGN_GROUPS.flatMap((g) => g.fields.map((f) => f[0])) };

/** Derived (computed) field keys produced by aggregate.deriveFields(). */
export const DERIVED_FIELDS = {
  social: ['interactions', 'newFollowers', 'watchCapacity', 'mentionsTotal', 'rtW', 'rtN'],
  design: ['visualsTotal'],
};

/* ---------- Validation ---------- */
/**
 * Single-value validation (validateValue in the original).
 * @returns {string|null} French error message, or null when valid.
 */
export function validateValue(key, v) {
  const kind = FIELD[key] && FIELD[key].kind;
  if (v < 0) return 'Valeur négative impossible';
  if (kind === 'pct' && v > 100) return 'Maximum 100 %';
  if (kind === 'score' && v > 5) return 'Note sur 5';
  return null;
}

/** Cross-field consistency warnings (non-blocking). Each test receives the raw `f` map. */
export const VALIDATIONS = {
  social: [
    { id: 'reachGtImpr', test: (f) => isNum(f.reach) && isNum(f.impressions) && f.reach > f.impressions, message: 'La portée dépasse les impressions : la portée compte des personnes uniques, elle est normalement inférieure.' },
    { id: 'clicksGtImpr', test: (f) => isNum(f.clicks) && isNum(f.impressions) && f.clicks > f.impressions, message: 'Plus de clics que d’impressions.' },
    { id: 'organicGtNew', test: (f) => isNum(f.newOrganic) && isNum(f.newFollowers) && f.newOrganic > f.newFollowers, message: 'Les abonnés organiques dépassent le total des nouveaux abonnés.' },
    { id: 'onTimeGtPublished', test: (f) => isNum(f.postsOnTime) && isNum(f.postsPublished) && f.postsOnTime > f.postsPublished, message: 'Plus de publications « à temps » que de publications réalisées.' },
    { id: 'firstPassGtPublished', test: (f) => isNum(f.firstPass) && isNum(f.postsPublished) && f.firstPass > f.postsPublished, message: 'Plus de contenus validés du premier coup que de publications.' },
    { id: 'publishedGtPlanned', test: (f) => isNum(f.postsPublished) && isNum(f.postsPlanned) && f.postsPublished > f.postsPlanned, message: 'Plus de publications que prévu (normal s’il y a eu des contenus bonus).' },
    { id: 'repliedGtReceived', test: (f) => isNum(f.msgReplied) && isNum(f.msgReceived) && f.msgReplied > f.msgReceived, message: 'Plus de réponses que de messages reçus.' },
    { id: 'followersJump', test: (f) => isNum(f.followersStart) && isNum(f.followersEnd) && f.followersStart > 20 && Math.abs(f.followersEnd - f.followersStart) / f.followersStart > 0.5, message: 'Variation d’abonnés supérieure à 50 % en un mois : à confirmer.' },
    { id: 'storyLastGtFirst', test: (f) => isNum(f.storyLast) && isNum(f.storyFirst) && f.storyLast > f.storyFirst, message: 'La dernière story a plus de vues que la première.' },
    { id: 'ideasUsedGtCollected', test: (f) => isNum(f.ideasUsed) && isNum(f.ideasCollected) && f.ideasUsed > f.ideasCollected, message: 'Plus d’idées utilisées que collectées.' },
  ],
  design: [
    { id: 'qualityGtTotal', test: (f) => ['briefCompliant', 'noMajorRetouch', 'charterCompliant', 'onTime', 'postCorrections'].some((k) => isNum(f[k]) && isNum(f.visualsTotal) && f[k] > f.visualsTotal), message: 'Un compteur de qualité dépasse le nombre total de visuels.' },
    { id: 'typesNeTotal', test: (f) => { const t = sum(DESIGN_TYPE_KEYS.map((k) => f[k])); return t > 0 && isNum(f.visualsTotal) && t !== f.visualsTotal; }, message: 'La somme des types de livrables ne correspond pas au total des visuels.' },
    { id: 'hoursPerVisual', test: (f) => isNum(f.hours) && isNum(f.visualsTotal) && f.visualsTotal > 0 && f.hours / f.visualsTotal > 12, message: 'Plus de 12 h par visuel en moyenne : à vérifier.' },
  ],
};
/** @returns {string[]} French warning messages for a raw field map. */
export const validateRecordFields = (type, f) => VALIDATIONS[type].filter((v) => v.test(f || {})).map((v) => v.message);

/* ---------- Record helpers ---------- */
/** Full field map: every key of FIELDS_OF[type], numeric or null. */
export const fullFields = (type, f = {}) => Object.fromEntries(FIELDS_OF[type].map((k) => [k, isNum(f[k]) ? f[k] : null]));
/** Unique business key of a record. */
export const recKey = (r) => [r.type, r.month, r.member, r.entity, r.network || ''].join('|');
/** Share (0–1) of CORE fields filled. */
export function completeness(r) { const core = CORE[r.type]; return core.filter((k) => isNum(r.f[k])).length / core.length; }

/**
 * Normalise a record coming from the original app / a JSON backup / the DB into the KpiRecord shape.
 * Keeps unknown props; converts legacy `updatedAt` (ms) → `updated_at` (ISO) when missing.
 * @returns {KpiRecord}
 */
export function normalizeRecord(r) {
  const type = r.type === 'design' ? 'design' : 'social';
  const out = { ...r, type, f: { ...(r.f || {}), ...fullFields(type, r.f || {}) }, notes: r.notes || '' };   // unknown keys kept
  if (type === 'social') out.network = r.network || ''; else { out.deliverables = r.deliverables || ''; delete out.network; }
  if (!out.updated_at && isNum(r.updatedAt)) out.updated_at = new Date(r.updatedAt).toISOString();
  return out;
}

/**
 * Build a new empty record (as commitDraft / gridRecordFor do).
 * @param {{type:RecordType, month:string, member:string, entity:string, network?:string, f?:object, id?:string, now?:Date}} o
 * @returns {KpiRecord}
 */
export function createRecord({ type, month, member, entity, network, f = {}, id, notes = '', deliverables = '', now = new Date() }) {
  const rec = { id: id || undefined, type, month, member, entity, f: fullFields(type, f), notes, updated_at: now.toISOString() };
  if (type === 'social') rec.network = network; else rec.deliverables = deliverables;
  if (!rec.id) delete rec.id;
  return rec;
}

/**
 * Copy of a record moved to the next month (duplicateToNext). Social: followersStart ← followersEnd, followersEnd ← null.
 * The returned record has no id.
 */
export function nextMonthCopy(rec, now = new Date()) {
  const f = { ...rec.f };
  if (rec.type === 'social') { f.followersStart = rec.f.followersEnd; f.followersEnd = null; }
  const { id, ...rest } = rec;
  return { ...rest, month: mAdd(rec.month, 1), f, updated_at: now.toISOString() };
}
