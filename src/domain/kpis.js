/**
 * KIBO KPI Studio — KPI catalog (source of truth for frontend + AI agent).
 *
 * Every KPI is computed from SUMS of raw (+ derived) inputs over the records that have
 * EVERY required input (`needs`), so aggregated ratios are always ratio-of-sums.
 * Exception: `stock: true` KPIs (followers) take the latest followersEnd per account
 * (entity × network) and sum across accounts — see aggregate.kpiDetail().
 *
 * @typedef {'min'|'max'|'up'|'info'} TargetOp
 *   min : value ≥ a is "ok"      max : value ≤ a is "ok"
 *   up  : must increase vs previous period      info : tracked only, no status
 * @typedef {{op: TargetOp, a?: number}} Target
 *   Note: the original has no `b` bound — targets are single-threshold only.
 *
 * @typedef {Object} KpiCalcCtx
 * @property {number} n            number of records that contributed (had all `needs`)
 * @property {number} memberMonths number of distinct member|month pairs among them (≥ 1)
 *
 * @typedef {Object} KpiDef
 * @property {string} key
 * @property {string} label        French label
 * @property {string} cat          category key (see CATS)
 * @property {'social'|'design'} scope  record type the KPI is computed on
 * @property {string} unit         display unit key (see utils.UNIT)
 * @property {string[]} needs      fields (raw or derived) that must be numeric on a record for it to count
 * @property {((s:Object<string,number>, c:KpiCalcCtx) => number|null)|null} calc  pure formula over summed fields (null for stock KPIs)
 * @property {string} formula      French formula template; {field} placeholders (see formulaText())
 * @property {Target} target       default target
 * @property {string} goal         French description of the reference goal ('' if none)
 * @property {boolean} stock       true = stock semantic (latest value per account), false = flow (sum)
 * @property {'higher'|'lower'|'neutral'} direction  better direction implied by the DEFAULT target
 *                                 (min/up → higher, max → lower, info → neutral). At runtime the
 *                                 original derives "lower is better" from the CURRENT target (op === 'max'):
 *                                 use isLowerBetter(target).
 */

import { isNum, div, pct, fmt2, fmtU } from './utils.js';
import { SHORT } from './fields.js';

export const CATS = {
  audience: 'Audience', visibility: 'Visibilité', engagement: 'Engagement', video: 'Vidéo', community: 'Communauté',
  conversion: 'Conversion', editorial: 'Éditorial', design: 'Graphique',
};

/** @type {KpiDef[]} */
export const KPIS = [];
/** @type {Object<string, KpiDef>} */
export const KPI = {};

const dirOf = (t) => (t.op === 'max' ? 'lower' : t.op === 'info' ? 'neutral' : 'higher');
function K(key, label, cat, scope, unit, needs, calc, formula, target, goal = '', extra = {}) {
  const k = { key, label, cat, scope, unit, needs, calc, formula, target, goal, stock: false, ...extra };
  k.direction = dirOf(target);
  KPIS.push(k); KPI[key] = k;
}
const avgOf = (f) => (s, c) => s[f] / c.n;

// Social
K('followers', 'Abonnés', 'audience', 'social', 'n', ['followersEnd'], null, 'Somme des abonnés de fin de période, par compte', { op: 'up' }, 'Base de la communauté', { stock: true });
K('netGain', 'Abonnés gagnés (net)', 'audience', 'social', 'n', ['followersStart', 'followersEnd'], (s) => s.followersEnd - s.followersStart, '{followersEnd} − {followersStart}', { op: 'up' });
K('growth', 'Croissance de la communauté', 'audience', 'social', 'pct', ['followersStart', 'followersEnd'], (s) => pct(s.followersEnd - s.followersStart, s.followersStart), '({followersEnd} − {followersStart}) ÷ {followersStart} × 100', { op: 'min', a: 5 }, '5 à 10 % / mois');
K('acquisition', 'Taux d’acquisition organique', 'audience', 'social', 'pct', ['newOrganic', 'newFollowers'], (s) => pct(s.newOrganic, s.newFollowers), '{newOrganic} ÷ {newFollowers} × 100', { op: 'min', a: 70 }, '> 70 %');
K('churn', 'Taux de désabonnement', 'audience', 'social', 'pct', ['lost', 'followersEnd'], (s) => pct(s.lost, s.followersEnd), '{lost} ÷ {followersEnd} × 100', { op: 'max', a: 2 }, '< 2 %');
K('reach', 'Portée totale', 'visibility', 'social', 'n', ['reach'], (s) => s.reach, '∑ {reach}', { op: 'up' }, 'En croissance mensuelle');
K('impressions', 'Impressions', 'visibility', 'social', 'n', ['impressions'], (s) => s.impressions, '∑ {impressions}', { op: 'up' }, 'En lien avec la fréquence de publication');
K('frequency', 'Fréquence d’exposition', 'visibility', 'social', 'x', ['impressions', 'reach'], (s) => div(s.impressions, s.reach), '{impressions} ÷ {reach}', { op: 'info' }, 'Affichages par personne touchée');
K('organicAvg', 'Portée moyenne par publication', 'visibility', 'social', 'n', ['reach', 'postsPublished'], (s) => div(s.reach, s.postsPublished), '{reach} ÷ {postsPublished}', { op: 'up' }, 'En progression constante');
K('visits', 'Visites de la page', 'visibility', 'social', 'n', ['pageVisits'], (s) => s.pageVisits, '∑ {pageVisits}', { op: 'up' }, '5 à 10 % de visites en plus / mois');
K('uniqueVisitors', 'Visiteurs uniques', 'visibility', 'social', 'n', ['uniqueVisitors'], (s) => s.uniqueVisitors, '∑ {uniqueVisitors}', { op: 'up' });
K('virality', 'Taux de viralité', 'visibility', 'social', 'pct', ['shares', 'impressions'], (s) => pct(s.shares, s.impressions), '{shares} ÷ {impressions} × 100', { op: 'min', a: 1 }, '> 1 %');
K('mentions', 'Mentions de la marque', 'visibility', 'social', 'n', ['mentions'], (s) => s.mentions, '∑ {mentions}', { op: 'up' }, 'En augmentation constante');
K('interactions', 'Interactions', 'engagement', 'social', 'n', ['interactions'], (s) => s.interactions, '{likes} + {comments} + {shares} + {clicks}', { op: 'up' });
K('engagement', 'Taux d’engagement moyen', 'engagement', 'social', 'pct', ['interactions', 'followersEnd'], (s) => pct(s.interactions, s.followersEnd), '({likes} + {comments} + {shares} + {clicks}) ÷ {followersEnd} × 100', { op: 'min', a: 2 }, '2 à 6 % organique · > 8 % performant');
K('engPerPost', 'Engagement par publication', 'engagement', 'social', 'n1', ['interactions', 'postsPublished'], (s) => div(s.interactions, s.postsPublished), '{interactions} ÷ {postsPublished}', { op: 'up' }, 'À comparer entre posts');
K('ctr', 'Taux de clic (CTR)', 'engagement', 'social', 'pct', ['clicks', 'impressions'], (s) => pct(s.clicks, s.impressions), '{clicks} ÷ {impressions} × 100', { op: 'min', a: 1.5 }, '1,5 à 3 %');
K('videoRate', 'Taux de visionnage vidéo', 'video', 'social', 'pct', ['videoViews', 'videoImpressions'], (s) => pct(s.videoViews, s.videoImpressions), '{videoViews} ÷ {videoImpressions} × 100', { op: 'min', a: 30 }, '> 30 % pour Reels / Stories');
K('watchRatio', 'Durée moyenne de visionnage', 'video', 'social', 'pct', ['watchTime', 'watchCapacity'], (s) => pct(s.watchTime, s.watchCapacity), '{watchTime} ÷ {watchCapacity} × 100', { op: 'min', a: 50 }, '> 50 % de la vidéo');
K('avgWatch', 'Temps moyen de visionnage', 'video', 'social', 's', ['watchTime', 'videoViews'], (s) => div(s.watchTime, s.videoViews), '{watchTime} ÷ {videoViews}', { op: 'info' }, 'Secondes par vue');
K('stories', 'Taux de complétion stories', 'video', 'social', 'pct', ['storyLast', 'storyFirst'], (s) => pct(s.storyLast, s.storyFirst), '{storyLast} ÷ {storyFirst} × 100', { op: 'min', a: 70 }, '> 70 %');
K('responseRate', 'Taux de réponse (Community Care)', 'community', 'social', 'pct', ['msgReplied', 'msgReceived'], (s) => pct(s.msgReplied, s.msgReceived), '{msgReplied} ÷ {msgReceived} × 100', { op: 'min', a: 90 }, '> 90 %');
K('responseTime', 'Délai moyen de réponse', 'community', 'social', 'h', ['rtW', 'rtN'], (s) => div(s.rtW, s.rtN), 'moyenne pondérée du {responseTime} par message', { op: 'max', a: 2 }, '< 2 h en journée ouvrée');
K('quality', 'Qualité des échanges', 'community', 'social', 'score', ['qualityScore'], avgOf('qualityScore'), 'moyenne des {qualityScore}', { op: 'min', a: 4 }, 'Audit conversationnel mensuel');
K('sentiment', 'Sentiment communautaire', 'community', 'social', 'pct', ['mentionsPos', 'mentionsNeg', 'mentionsTotal'], (s) => pct(s.mentionsPos - s.mentionsNeg, s.mentionsTotal), '({mentionsPos} − {mentionsNeg}) ÷ {mentionsTotal} × 100', { op: 'min', a: 80 }, '> 80 % positif');
K('webShare', 'Trafic web depuis les réseaux', 'conversion', 'social', 'pct', ['webSocial', 'webTotal'], (s) => pct(s.webSocial, s.webTotal), '{webSocial} ÷ {webTotal} × 100', { op: 'min', a: 10 }, '> 10 % du trafic global');
K('conversion', 'Taux de conversion social → site', 'conversion', 'social', 'pct', ['qualifiedVisits', 'clicks'], (s) => pct(s.qualifiedVisits, s.clicks), '{qualifiedVisits} ÷ {clicks} × 100', { op: 'up' }, 'En amélioration continue');
K('leads', 'Leads générés via social media', 'conversion', 'social', 'n', ['leads'], (s) => s.leads, '∑ {leads}', { op: 'up' }, 'En hausse mensuelle');
K('roi', 'ROI social media', 'conversion', 'social', 'pct', ['revenue', 'adSpend'], (s) => pct(s.revenue - s.adSpend, s.adSpend), '({revenue} − {adSpend}) ÷ {adSpend} × 100', { op: 'min', a: 150 }, '> 150 % (si budget pub)');
K('cpl', 'Coût par lead', 'conversion', 'social', 'tnd', ['adSpend', 'leads'], (s) => div(s.adSpend, s.leads), '{adSpend} ÷ {leads}', { op: 'info' });
K('posts', 'Publications réalisées', 'editorial', 'social', 'n', ['postsPublished'], (s) => s.postsPublished, '∑ {postsPublished}', { op: 'info' });
K('pubRate', 'Taux de publication', 'editorial', 'social', 'pct', ['postsPublished', 'postsPlanned'], (s) => pct(s.postsPublished, s.postsPlanned), '{postsPublished} ÷ {postsPlanned} × 100', { op: 'min', a: 100 }, '100 % du plan éditorial respecté');
K('calendar', 'Respect du calendrier éditorial', 'editorial', 'social', 'pct', ['postsOnTime', 'postsPlanned'], (s) => pct(s.postsOnTime, s.postsPlanned), '{postsOnTime} ÷ {postsPlanned} × 100', { op: 'min', a: 100 }, '100 %');
K('firstPass', 'Validation du contenu sans retouche', 'editorial', 'social', 'pct', ['firstPass', 'postsPublished'], (s) => pct(s.firstPass, s.postsPublished), '{firstPass} ÷ {postsPublished} × 100', { op: 'min', a: 80 }, '> 80 %');
K('errorRate', 'Taux d’erreurs ou corrections', 'editorial', 'social', 'pct', ['corrected', 'postsPublished'], (s) => pct(s.corrected, s.postsPublished), '{corrected} ÷ {postsPublished} × 100', { op: 'max', a: 10 }, '< 10 %');
K('deadlines', 'Respect des deadlines internes', 'editorial', 'social', 'pct', ['deadlinesMet', 'postsPlanned'], (s) => pct(s.deadlinesMet, s.postsPlanned), '{deadlinesMet} ÷ {postsPlanned} × 100', { op: 'min', a: 95 }, '> 95 %');
K('brand', 'Alignement avec la charte de marque', 'editorial', 'social', 'pct', ['brandScore'], avgOf('brandScore'), 'moyenne des {brandScore}', { op: 'min', a: 90 }, 'Revue qualitative mensuelle');
K('creativity', 'Créativité & innovation', 'editorial', 'social', 'score', ['creativityScore'], avgOf('creativityScore'), 'moyenne des {creativityScore}', { op: 'min', a: 4 }, 'Feedback du responsable marketing');
K('veille', 'Pertinence de la veille', 'editorial', 'social', 'pct', ['ideasUsed', 'ideasCollected'], (s) => pct(s.ideasUsed, s.ideasCollected), '{ideasUsed} ÷ {ideasCollected} × 100', { op: 'min', a: 50 }, 'Suggestions pertinentes / mois');
// Design
K('d_visuals', 'Visuels produits', 'design', 'design', 'n', ['visualsTotal'], (s) => s.visualsTotal, '∑ {visualsTotal}', { op: 'up' }, 'Posts, reels, badges, bannières…');
K('d_brief', 'Conformité aux briefs', 'design', 'design', 'pct', ['briefCompliant', 'visualsTotal'], (s) => pct(s.briefCompliant, s.visualsTotal), '{briefCompliant} ÷ {visualsTotal} × 100', { op: 'min', a: 90 }, 'Cible propre à chaque responsable : 95 % (Soumaya), 90 % (Khdija)');
K('d_noRetouch', 'Livrables validés sans retouche majeure', 'design', 'design', 'pct', ['noMajorRetouch', 'visualsTotal'], (s) => pct(s.noMajorRetouch, s.visualsTotal), '{noMajorRetouch} ÷ {visualsTotal} × 100', { op: 'min', a: 70 }, 'Cible propre à chaque responsable : 90 % (Soumaya), 70 % (Khdija)');
K('d_onTime', 'Respect des délais de livraison', 'design', 'design', 'pct', ['onTime', 'visualsTotal'], (s) => pct(s.onTime, s.visualsTotal), '{onTime} ÷ {visualsTotal} × 100', { op: 'min', a: 95 }, '≥ 95 %');
K('d_retouch', 'Nombre moyen de retouches par livrable', 'design', 'design', 'd2', ['retouchCycles', 'visualsTotal'], (s) => div(s.retouchCycles, s.visualsTotal), '{retouchCycles} ÷ {visualsTotal}', { op: 'max', a: 2 }, '≤ 2 retouches par livrable');
K('d_charter', 'Conformité à la charte graphique', 'design', 'design', 'pct', ['charterCompliant', 'visualsTotal'], (s) => pct(s.charterCompliant, s.visualsTotal), '{charterCompliant} ÷ {visualsTotal} × 100', { op: 'min', a: 100 }, '100 %');
K('d_hours', 'Temps moyen de production par visuel', 'design', 'design', 'h', ['hours', 'visualsTotal'], (s) => div(s.hours, s.visualsTotal), '{hours} ÷ {visualsTotal}', { op: 'info' }, '≤ temps standard défini par type de livrable (cible à saisir)');
K('d_postCorr', 'Taux de corrections post-validation', 'design', 'design', 'pct', ['postCorrections', 'visualsTotal'], (s) => pct(s.postCorrections, s.visualsTotal), '{postCorrections} ÷ {visualsTotal} × 100', { op: 'max', a: 5 }, '≤ 5 %');
K('d_proposals', 'Propositions créatives par mois', 'design', 'design', 'n1', ['proposals'], (s, c) => s.proposals / c.memberMonths, '∑ {proposals} ÷ nombre de mois', { op: 'min', a: 2 }, '≥ 2 propositions / mois');
K('d_benchmarks', 'Veille créative & tendances', 'design', 'design', 'n', ['benchmarks'], (s) => s.benchmarks, '∑ {benchmarks}', { op: 'up' }, 'Recommandations présentées par trimestre');
K('d_productivity', 'Visuels par membre et par mois', 'design', 'design', 'n1', ['visualsTotal'], (s, c) => s.visualsTotal / c.memberMonths, '∑ {visualsTotal} ÷ mois-membre', { op: 'info' });

/** Default targets keyed by KPI key (fresh copies). */
export const DEFAULT_TARGETS = Object.fromEntries(KPIS.map((k) => [k.key, { ...k.target }]));
/** Deep copy of DEFAULT_TARGETS (use as initial editable targets). */
export const defaultTargets = () => JSON.parse(JSON.stringify(DEFAULT_TARGETS));

/** Resolve a KPI def from a key or def. */
export const kpiOf = (k) => (typeof k === 'string' ? KPI[k] : k);
/** KPIs of one record type. */
export const kpisOfScope = (scope) => KPIS.filter((k) => k.scope === scope);
/** All non-stock KPI keys (ALL_KEYS in the original). */
export const allKeys = () => KPIS.filter((k) => !k.stock).map((k) => k.key);
/** "Lower is better" per the original: current target op === 'max'. */
export const isLowerBetter = (target) => !!target && target.op === 'max';

/** Status labels (French). */
export const STATUS_TXT = { ok: 'Atteint', warn: 'Proche', bad: 'À améliorer', info: 'Suivi', na: 'Non renseigné' };
/** Target op labels used in the "Objectifs" export sheet. */
export const OP_TXT = { min: '≥', max: '≤', up: 'en hausse', info: 'suivi' };

/** Human target text: '≥ 5 %', '≤ 2 h', 'En hausse', 'Suivi'. */
export function targetText(target, unit) {
  const t = target || { op: 'info' };
  if (t.op === 'min') return '≥ ' + fmtU(t.a, unit);
  if (t.op === 'max') return '≤ ' + fmtU(t.a, unit);
  if (t.op === 'up') return 'En hausse';
  return 'Suivi';
}

/**
 * Formula with live numbers, e.g. "(548 − 538) ÷ 538 × 100".
 * @param {KpiDef|string} k
 * @param {Object<string,number>} s  summed fields (kpiDetail(...).s); pass {} for the symbolic version
 * @param {boolean} [withNumbers=true]
 */
export function formulaText(k, s = {}, withNumbers = true) {
  k = kpiOf(k);
  return k.formula.replace(/\{(\w+)\}/g, (_, f) => (withNumbers && isNum(s[f]) ? fmt2(s[f]) : SHORT[f] || f));
}

/**
 * KPIs exported as computed "→" columns in the app's Excel format (calcCols in the original):
 * non-stock KPIs of the type, minus plain sums.
 */
export const EXPORT_EXCLUDED_KPIS = ['interactions', 'posts', 'd_visuals', 'reach', 'impressions', 'visits', 'uniqueVisitors', 'mentions', 'leads', 'netGain'];
export const calcCols = (type) => KPIS.filter((k) => k.scope === type && !k.stock && !EXPORT_EXCLUDED_KPIS.includes(k.key));

/** JSON-safe catalog (no functions) — handy for the AI agent / docs. */
export const kpiCatalog = () => KPIS.map(({ calc, ...k }) => ({ ...k, category: CATS[k.cat] }));
