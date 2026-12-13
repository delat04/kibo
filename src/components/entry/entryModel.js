// Pure helpers of the "Saisie" page (ported from the original entryCtx / matrixModel / nextRecord / gridRows).
import { completeness, mAdd } from '@/domain/fields.js'

/** Network of a slot: social sheets have one, design sheets never do. */
export const slotNet = (type, network) => (type === 'social' ? network : undefined)

/** Index in an ordered list, unknown values last. */
const orderOf = (list) => (x) => { const i = list.indexOf(x); return i < 0 ? 1e6 : i }

/**
 * Sheets per month for one member and type.
 * @returns {Object<string, {n:number, st:'full'|'partial'}>}  month → count + completion (full = every sheet complete)
 */
export function monthStats(records, type, member) {
  const acc = {}
  for (const r of records) {
    if (r.type !== type || r.member !== member) continue
    const cur = acc[r.month] ?? (acc[r.month] = { n: 0, full: true })
    cur.n++
    if (completeness(r) < 1) cur.full = false
  }
  const out = {}
  for (const m in acc) out[m] = { n: acc[m].n, st: acc[m].full ? 'full' : 'partial' }
  return out
}

/**
 * Progress matrix entity × network for the month (matrixModel in the original).
 * Cell states: full (complete sheet) · partial (sheet with missing core fields) ·
 * expected (no sheet yet, but the member filled this account in a previous month) · blank.
 */
export function matrixModel({ records, type, month, member, entity, entities, networks, allEnts, findSlot }) {
  const mine = records.filter((r) => r.type === type && r.member === member)
  let ents = [...new Set(mine.map((r) => r.entity))]
  if (entity && !ents.includes(entity)) ents.push(entity)
  if (allEnts || (ents.length < 2 && !mine.length)) ents = [...new Set([...entities, ...ents])]
  const idx = orderOf(entities)
  ents.sort((a, b) => idx(a) - idx(b))
  const social = type === 'social'
  const cols = social ? networks : ['Fiche du mois']
  const cell = (e, n) => {
    const rec = findSlot({ type, month, member, entity: e, network: social ? n : undefined })
    if (rec) { const c = completeness(rec); return { st: c >= 1 ? 'full' : 'partial', c, rec } }
    const expected = mine.some((r) => r.entity === e && (!social || r.network === n) && r.month < month)
    return { st: expected ? 'expected' : 'blank', c: 0, rec: null }
  }
  const rows = ents.map((e) => ({ e, cells: cols.map((col) => ({ n: social ? col : null, label: col, ...cell(e, social ? col : null) })) }))
  const all = rows.flatMap((r) => r.cells.map((c) => ({ e: r.e, ...c })))
  const done = all.filter((c) => c.st === 'full').length
  const partial = all.filter((c) => c.st === 'partial').length
  const expected = all.filter((c) => c.st === 'expected').length
  return { rows, cols, all, done, partial, expected }
}

/** Next sheet to fill after the current one (nextRecord in the original): expected/partial first, then anything not complete. */
export function nextTarget(M, entity, network, type) {
  const cells = M.all
  const i = cells.findIndex((c) => c.e === entity && (type === 'design' || c.n === network))
  const order = [...cells.slice(i + 1), ...cells.slice(0, Math.max(0, i))]
  return order.find((c) => c.st === 'expected' || c.st === 'partial') || order.find((c) => c.st !== 'full') || order[0] || null
}

/**
 * Rows of the quick grid (gridRows in the original): accounts filled this month, plus those filled in
 * the 3 previous months, plus rows added by hand. Sorted by entity order then network order.
 * @returns {{key:string, e:string, n:string|undefined}[]}
 */
export function gridKeys({ records, type, month, member, extras = [], entities, networks }) {
  const keys = new Map()
  const add = (e, n) => { const nn = type === 'social' ? n : undefined; const k = e + '|' + (nn || ''); if (!keys.has(k)) keys.set(k, { key: k, e, n: nn }) }
  const from = mAdd(month, -3)
  for (const r of records) if (r.type === type && r.member === member && r.month === month) add(r.entity, r.network)
  for (const r of records) if (r.type === type && r.member === member && r.month < month && r.month >= from) add(r.entity, r.network)
  for (const x of extras) if (x.t === type && x.m === month && x.mem === member) add(x.e, x.n)
  const ie = orderOf(entities), inet = orderOf(networks)
  return [...keys.values()].sort((a, b) => ie(a.e) - ie(b.e) || inet(a.n) - inet(b.n))
}

/** Read / write small per-viewer preferences (never required for the page to work). */
export function readPref(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null'); return v ?? fallback } catch { return fallback }
}
export function writePref(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode: ignore */ }
}
