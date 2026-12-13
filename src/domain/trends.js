/**
 * KIBO KPI Studio — trend / forecast / correlation math (pure ports of the Tendances page,
 * insights and scatter trend line). No rendering.
 */

import { isNum, sum, avg, by } from './utils.js';
import { mAdd } from './fields.js';
import { KPI, allKeys } from './kpis.js';
import { kpiValue, filterRecords, allMonths, monthlySeries, resolveTarget } from './aggregate.js';

/**
 * Least-squares line over an evenly spaced series; x = index, null/NaN points skipped.
 * @param {(number|null)[]} ys
 * @returns {{a:number, b:number, at:(x:number)=>number}|null}  y = a·x + b; null if < 2 points or degenerate
 */
export function linreg(ys) {
  const pts = ys.map((y, x) => [x, y]).filter((p) => isNum(p[1]));
  if (pts.length < 2) return null;
  const n = pts.length, sx = sum(pts.map((p) => p[0])), sy = sum(pts.map((p) => p[1]));
  const sxx = sum(pts.map((p) => p[0] * p[0])), sxy = sum(pts.map((p) => p[0] * p[1]));
  const d = n * sxx - sx * sx; if (!d) return null;
  const a = (n * sxy - sx * sy) / d, b = (sy - a * sx) / n;
  return { a, b, at: (x) => a * x + b };
}

/**
 * Pearson correlation over paired values (pairs with a non-number skipped).
 * @returns {number|null} null if < 3 pairs or zero variance
 */
export function pearson(xs, ys) {
  const p = xs.map((x, i) => [x, ys[i]]).filter((q) => isNum(q[0]) && isNum(q[1]));
  if (p.length < 3) return null;
  const mx = avg(p.map((q) => q[0])), my = avg(p.map((q) => q[1]));
  let a = 0, b = 0, c = 0; for (const [x, y] of p) { a += (x - mx) * (y - my); b += (x - mx) ** 2; c += (y - my) ** 2; }
  return b && c ? a / Math.sqrt(b * c) : null;
}
/** French strength label used next to r: |r| > 0.6 forte, > 0.3 modérée, else faible. */
export const correlationStrength = (r) => (!isNum(r) ? null : Math.abs(r) > 0.6 ? 'forte' : Math.abs(r) > 0.3 ? 'modérée' : 'faible');

/**
 * OLS trend line over scatter points (B_scatterRaw). Requires > 2 points.
 * @param {{x:number,y:number}[]} points
 * @returns {{a:number, b:number, x0:number, x1:number, line:[[number,number],[number,number]]}|null}
 */
export function scatterTrend(points) {
  if (!points || points.length <= 2) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const mx = avg(xs), my = avg(ys);
  const a = sum(xs.map((x, i) => (x - mx) * (ys[i] - my))) / Math.max(1e-9, sum(xs.map((x) => (x - mx) ** 2))), b = my - a * mx;
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  return { a, b, x0, x1, line: [[x0, a * x0 + b], [x1, a * x1 + b]] };
}

/**
 * Linear projection of a monthly series (the "Prévision" charts): regression on the whole history,
 * then `horizon` future points = max(0, round(reg.at(lastIdx + i))).
 * @param {(number|null)[]} vals  one value per month (same index as `months`)
 * @param {string[]} [months]     month keys of `vals`; enables future month keys
 * @param {number} [horizon=3]
 * @returns {null | {reg:object, actual:(number|null)[], projection:(number|null)[], future:string[], forecast:number[]}}
 *   actual: vals + horizon nulls; projection: nulls except the last actual value, then the forecast.
 *   null when fewer than 2 numeric points.
 */
export function forecastSeries(vals, months = [], horizon = 3) {
  const reg = linreg(vals);
  if (!reg || vals.filter(isNum).length < 2) return null;
  const steps = Array.from({ length: horizon }, (_, i) => i + 1);
  const lastIdx = vals.length - 1;
  const forecast = steps.map((i) => Math.max(0, Math.round(reg.at(lastIdx + i))));
  const future = months.length ? steps.map((i) => mAdd(months[months.length - 1], i)) : [];
  return {
    reg, forecast, future,
    actual: [...vals, ...steps.map(() => null)],
    projection: [...vals.map((v, i) => (i === lastIdx ? v : null)), ...forecast],
  };
}

/**
 * KPI forecast over all months of the records (tr-fol / tr-reach use 'followers' and 'reach').
 * @param {RecordFilter} [filter] dims applied to every month (months ignored)
 */
export function forecastKpi(key, records, horizon = 3, filter = {}) {
  const months = allMonths(records);
  const vals = monthlySeries(key, records, months, { ...filter, months: null });
  const fc = forecastSeries(vals, months, horizon);
  return fc ? { key, months, values: vals, ...fc } : null;
}

/**
 * Next-month projection used by the insight "Au rythme actuel…": reg.at(series.length), only reported if > 0.
 * @returns {number|null}
 */
export function nextValueProjection(vals) {
  const reg = linreg(vals);
  if (!reg || vals.filter(isNum).length < 2) return null;
  const proj = reg.at(vals.length);
  return proj > 0 ? proj : null;
}

/**
 * Base-100 index (tr-index): every value / first positive value × 100, rounded to 0.1.
 * @returns {(number|null)[]}
 */
export function indexBase100(vals) {
  const b = vals.find((x) => isNum(x) && x > 0);
  return vals.map((x) => (isNum(x) && b ? Math.round(x / b * 1000) / 10 : null));
}

/** Relative change in % ((cur − prev) ÷ |prev| × 100), null if prev is 0 / missing. */
export const pctChange = (cur, prev) => (isNum(cur) && isNum(prev) && prev !== 0 ? (cur - prev) / Math.abs(prev) * 100 : null);
/** Report variant: only defined when prev > 0 (delta in the report module). */
export const pctChangePositive = (cur, prev) => (isNum(prev) && prev > 0 ? (cur - prev) / prev * 100 : null);

/**
 * Month-over-month variations (tr-mom): every non-stock KPI with a value in both months and prev ≠ 0;
 * |d| > 0.05 only; sorted by d desc. `good` = (d > 0) !== (target op is 'max').
 * @param {KpiRecord[]} cur  records of the latest month
 * @param {KpiRecord[]} prev records of the month before
 * @returns {{key:string, label:string, v:number, p:number, d:number, good:boolean}[]}
 */
export function momVariations(cur, prev, ctx = {}, keys = allKeys()) {
  return keys.map((k) => {
    const v = kpiValue(k, cur), p = kpiValue(k, prev);
    return isNum(v) && isNum(p) && p !== 0 ? { key: k, label: KPI[k].label, v, p, d: (v - p) / Math.abs(p) * 100 } : null;
  }).filter(Boolean).filter((r) => Math.abs(r.d) > 0.05).sort(by((r) => r.d, -1))
    .map((r) => ({ ...r, good: (r.d > 0) !== (resolveTarget(r.key, ctx).op === 'max') }));
}
/** Top 6 rises + top 6 falls, de-duplicated (as displayed). */
export const topMovers = (rows, n = 6) => [...rows.slice(0, n), ...rows.slice(-n)].filter((r, i, arr) => arr.indexOf(r) === i);
/**
 * MoM over the last two months present in the records.
 * @returns {{month:string, prevMonth:string, rows:ReturnType<typeof momVariations>}|null}
 */
export function lastMonthVariations(records, ctx = {}, filter = {}) {
  const months = allMonths(records);
  if (months.length < 2) return null;
  const month = months[months.length - 1], prevMonth = months[months.length - 2];
  const a = filterRecords(records, { ...filter, months: [month] }), b = filterRecords(records, { ...filter, months: [prevMonth] });
  return { month, prevMonth, rows: momVariations(a, b, ctx) };
}

/**
 * Value relative to target in % (tr-status heat map), capped at 150.
 * min: v / a × 100 (100 when a = 0); max (and others): v ≤ 0 → 150, else a / v × 100.
 */
export function targetAttainment(target, v) {
  if (!isNum(v)) return null;
  const t = target || {};
  const y = t.op === 'min' ? (t.a ? v / t.a * 100 : 100) : (v <= 0 ? 150 : t.a / v * 100);
  return isNum(y) ? Math.min(150, y) : null;
}

/**
 * Correlation of publications vs a KPI, one point per social record with postsPublished > 0
 * (tr-c1: 'reach', tr-c2: 'engagement').
 * @returns {{points:{record:object,x:number,y:number}[], r:number|null, strength:string|null, trend:ReturnType<typeof scatterTrend>}|null}
 *   null when fewer than 3 points.
 */
export function postsCorrelation(records, yKey) {
  const rs = records.filter((r) => r.type === 'social' && isNum(r.f.postsPublished) && r.f.postsPublished > 0);
  const points = rs.map((r) => ({ record: r, x: r.f.postsPublished, y: kpiValue(yKey, [r]) })).filter((p) => isNum(p.y));
  if (points.length < 3) return null;
  const r = pearson(points.map((p) => p.x), points.map((p) => p.y));
  return { points, r, strength: correlationStrength(r), trend: scatterTrend(points) };
}
