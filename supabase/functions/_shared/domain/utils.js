/**
 * KIBO KPI Studio — shared pure helpers (numbers, strings, formatting, safe arithmetic).
 * Ported verbatim from the original single-file app. Standard JS only (browser + Deno + Node).
 */

export const isNum = (v) => typeof v === 'number' && isFinite(v);
/** Sum ignoring non-numbers (null/undefined/NaN count as 0). */
export const sum = (a) => a.reduce((x, y) => x + (isNum(y) ? y : 0), 0);
export const uniq = (a) => [...new Set(a)];
/** a ÷ b, or null when either side is not a number or b === 0. */
export const div = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? a / b : null);
/** a ÷ b × 100, or null. */
export const pct = (a, b) => { const v = div(a, b); return v == null ? null : v * 100; };
/** Mean of the numeric values, or null. */
export const avg = (a) => { const n = a.filter(isNum); return n.length ? sum(n) / n.length : null; };
/** Comparator factory: by(fn, 1) ascending, by(fn, -1) descending. */
export const by = (fn, dir = 1) => (a, b) => { const x = fn(a), y = fn(b); return x < y ? -dir : x > y ? dir : 0; };
export const groupBy = (arr, fn) => { const m = new Map(); for (const x of arr) { const k = fn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
export const round2 = (v) => Math.round(v * 100) / 100;
/** round2 that keeps null for non-numbers (export helper `r2` in the original). */
export const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);

/** Accent/case/space-insensitive normalisation used for matching labels. */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
/** Alphanumeric upper-case key ("CFAC Group" → "CFACGROUP"). */
export const keyOf = (s) => norm(s).replace(/[^a-z0-9]/g, '').toUpperCase();
export const initials = (n) => String(n || '?').split(/[\s.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

/** Default id factory (records created by importers). */
export const uid = () => (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
  ? globalThis.crypto.randomUUID()
  : Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-5));

/* ---------- Number formatting (fr-FR) ---------- */
const NF0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const NF2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const fmt0 = (v) => (isNum(v) ? NF0.format(v) : '—');
export const fmt1 = (v) => (isNum(v) ? NF1.format(v) : '—');
export const fmt2 = (v) => (isNum(v) ? NF2.format(v) : '—');
export function fmtCompact(v) {
  if (!isNum(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e6) return NF1.format(v / 1e6) + ' M';
  if (a >= 1e5) return NF0.format(v / 1e3) + ' k';
  if (a >= 1e4) return NF1.format(v / 1e3) + ' k';
  return a < 10 && v % 1 ? NF1.format(v) : NF0.format(v);
}

/**
 * KPI display units. `s` is the suffix appended after the formatted number.
 *  n: compact count · n1: 1 decimal · pct: percent · x: multiplier · d2: 2 decimals
 *  h: hours · s: seconds · score: /5 · tnd: Tunisian dinar
 */
export const UNIT = {
  n: { f: fmtCompact, s: '' }, n1: { f: fmt1, s: '' }, pct: { f: fmt1, s: ' %' }, x: { f: fmt2, s: '×' },
  d2: { f: fmt2, s: '' }, h: { f: fmt1, s: ' h' }, s: { f: fmt1, s: ' s' }, score: { f: fmt1, s: ' /5' }, tnd: { f: fmt0, s: ' TND' },
};
export const fmtU = (v, u = 'n') => (isNum(v) ? UNIT[u].f(v) + UNIT[u].s : '—');
export const fmtUParts = (v, u = 'n') => (isNum(v) ? [UNIT[u].f(v), UNIT[u].s.trim()] : ['—', '']);
/** Value formatted for an input field: max 2 decimals, French comma. */
export const fmtIn = (v) => (isNum(v) ? String(Math.round(v * 100) / 100).replace('.', ',') : '');

/* ---------- Safe arithmetic (users may type "13+1" or "=(27+4+8)") ---------- */
/** Tiny recursive-descent parser shared with the Excel importer. `refs(addr)` resolves A1 cell refs. */
export const Expr = (() => {
  function tokenize(src, refs) {
    const t = []; let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9.]/.test(c)) { let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++; t.push({ k: 'n', v: parseFloat(src.slice(i, j)) }); i = j; continue; }
      if (/[A-Za-z$]/.test(c) && refs) { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)/.exec(src.slice(i)); if (m) { t.push({ k: 'n', v: refs(m[1].toUpperCase() + m[2]) }); i += m[0].length; continue; } }
      if ('+-*/()'.includes(c)) { t.push({ k: c }); i++; continue; }
      throw new Error('token ' + c);
    }
    return t;
  }
  function parse(src, refs) {
    const t = tokenize(src, refs); let p = 0;
    const peek = () => t[p], next = () => t[p++];
    function expr() { let l = term(); while (peek() && (peek().k === '+' || peek().k === '-')) { const op = next().k; l = { t: 'op', op, l, r: term() }; } return l; }
    function term() { let l = fac(); while (peek() && (peek().k === '*' || peek().k === '/')) { const op = next().k; l = { t: 'op', op, l, r: fac() }; } return l; }
    function fac() {
      const x = next(); if (!x) throw new Error('eof');
      if (x.k === 'n') { if (!isNum(x.v)) throw new Error('nan'); return { t: 'num', v: x.v }; }
      if (x.k === '-') return { t: 'neg', e: fac() };
      if (x.k === '+') return fac();
      if (x.k === '(') { const e = expr(); if (!peek() || next().k !== ')') throw new Error(')'); return e; }
      throw new Error('unexpected');
    }
    const e = expr(); if (p < t.length) throw new Error('trailing'); return e;
  }
  function ev(a) {
    if (a.t === 'num') return a.v;
    if (a.t === 'neg') return -ev(a.e);
    const l = ev(a.l), r = ev(a.r);
    return a.op === '+' ? l + r : a.op === '-' ? l - r : a.op === '*' ? l * r : l / r;
  }
  return { parse, ev };
})();

/**
 * Evaluate a user-typed value: "1 234,5", "13+1", "=(27+4+8)", "12%" (the % is dropped, not divided).
 * @returns {number|null} null for empty input, NaN for invalid input.
 */
export function evalExpr(input) {
  let s = String(input ?? '').trim();
  if (!s) return null;
  s = s.replace(/^=/, '').replace(/(\d)[\s  ](?=\d{3}\b)/g, '$1').replace(/,/g, '.').replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/%$/, '');
  if (!/^[\d\s+\-*/().]+$/.test(s)) return NaN;
  try { const ast = Expr.parse(s); const v = Expr.ev(ast); return isFinite(v) ? v : NaN; } catch (e) { return NaN; }
}
/** True when the raw input contains an operator (used to show "= result" hints). */
export const isExpr = (s) => /[+\-*/()]/.test(String(s).replace(/^-/, '').replace(/^=/, ''));
