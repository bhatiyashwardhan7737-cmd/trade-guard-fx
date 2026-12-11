// The price ladder: your entry, stop and target placed among the levels the
// chart already has (pivots, the previous day, swing points, today's range and
// the Asian range). Rows are ordered by price, not drawn to scale: order is
// what matters. Everything is in your platform's prices; for gold, silver, oil
// and US30 that needs the platform price (without it the levels are futures prices
// and the ladder is not drawn).

import { isNum } from './format.js';

/**
 * @param {object} r  evaluateTrade() result
 * @returns {Array<{price:number, labels:string[], kind:'target'|'entry'|'stop'|'now'|'level', r:number|null, fromNow:number}>}
 */
export function ladderRows(r, { maxRows = 12 } = {}) {
  if (!r || !r.levels || r.levels.terms === 'futures') return [];
  const now = isNum(r.brokerPrice) ? r.brokerPrice : r.price;
  if (!isNum(now)) return [];
  const p = r.plan;
  const L = r.levels;
  const pv = L.pivots || {};
  const rows = [];
  const add = (price, label, kind = 'level') => { if (isNum(price) && price > 0) rows.push({ price, labels: [label], kind }); };

  add(p.target, 'Your target', 'target');
  // A sweep that is not confirmed has no entry yet: the plan still sits at the level.
  add(p.entry, r.sweep && r.sweep.pending ? 'Level to sweep' : 'Your entry', 'entry');
  add(p.stop, 'Your stop', 'stop');
  add(now, 'Now', 'now');
  add(pv.R2, 'R2'); add(pv.R1, 'R1'); add(pv.P, 'Pivot'); add(pv.S1, 'S1'); add(pv.S2, 'S2');
  add(pv.pdh, 'Previous day high'); add(pv.pdl, 'Previous day low'); add(pv.pdc, 'Previous close');
  for (const s of (L.swing && L.swing.resistance) || []) add(s.price, s.touches > 1 ? `Swing high, ${s.touches} touches` : 'Swing high');
  for (const s of (L.swing && L.swing.support) || []) add(s.price, s.touches > 1 ? `Swing low, ${s.touches} touches` : 'Swing low');
  add(L.hi52, '52-week high'); add(L.lo52, '52-week low');
  if (L.day) {
    add(L.day.open, "Today's open"); add(L.day.high, "Today's high"); add(L.day.low, "Today's low");
    const forming = L.day.asiaComplete ? '' : ' (forming)';
    add(L.day.asiaHigh, `Asian range high${forming}`); add(L.day.asiaLow, `Asian range low${forming}`);
  }

  const atr = L.atr && isNum(L.atr.daily) && L.atr.daily > 0 ? L.atr.daily : null;
  // Window: the plan plus a margin on each side.
  const anchors = rows.filter((x) => x.kind !== 'level').map((x) => x.price);
  let lo = Math.min(...anchors);
  let hi = Math.max(...anchors);
  const span = Math.max(hi - lo, atr ? 0.5 * atr : now * 0.004);
  lo -= span * 0.4;
  hi += span * 0.4;
  const inWindow = rows.filter((x) => x.kind !== 'level' || (x.price >= lo && x.price <= hi)).sort((a, b) => b.price - a.price);

  // Merge levels that sit on top of each other.
  const tol = Math.min(now * 0.0005, atr ? atr * 0.08 : Infinity);
  const merged = [];
  for (const x of inWindow) {
    const prev = merged[merged.length - 1];
    const close = prev && Math.abs(prev.price - x.price) <= tol;
    if (close && (prev.kind === 'level' || x.kind === 'level')) {
      if (prev.kind === 'level' && x.kind !== 'level') merged[merged.length - 1] = { ...x, labels: [...x.labels, ...prev.labels] };
      else prev.labels.push(...x.labels);
    } else merged.push({ ...x, labels: [...x.labels] });
  }

  // Too many rows: keep the plan, then the level a check names, then levels
  // between the plan's ends (they sit on the trade's path), then the nearest.
  let out = merged;
  const fixed = merged.filter((x) => x.kind !== 'level');
  if (merged.length > maxRows) {
    const fLo = Math.min(...fixed.map((f) => f.price));
    const fHi = Math.max(...fixed.map((f) => f.price));
    const named = L.nextLevelAgainst;
    const dist = (x) => Math.min(...fixed.map((f) => Math.abs(f.price - x.price)));
    const rank = (x) => {
      if (isNum(named) && Math.abs(x.price - named) <= tol) return -1;
      return (x.price > fLo && x.price < fHi ? 0 : 1e9) + dist(x);
    };
    const keep = new Set(merged.filter((x) => x.kind === 'level').sort((a, b) => rank(a) - rank(b)).slice(0, Math.max(0, maxRows - fixed.length)));
    out = merged.filter((x) => x.kind !== 'level' || keep.has(x));
  }

  const dir = p.side === 'short' ? -1 : 1;
  const risk = isNum(p.stop) ? Math.abs(p.entry - p.stop) : NaN;
  return out.map((x) => ({
    ...x,
    r: isNum(risk) && risk > 0 ? ((x.price - p.entry) * dir) / risk : null,
    fromNow: x.price - now,
  }));
}
