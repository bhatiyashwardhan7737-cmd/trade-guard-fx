// One market's history, replayed through the live check hour by hour.
//
// At every full hour inside the entry window this rebuilds what the live check
// would have seen at that moment (finished candles only), asks the engine for
// its verdict on a plan, and then walks the following hours to see how the
// trade ended. Runs in a worker thread, one market each (see replay.mjs).
//
// What stands in for what:
//   - the live check reads 15-minute candles for the short-term trend, RSI and
//     "stretched". Yahoo keeps those for 60 days only, so hourly candles stand in.
//     Pass 5-minute bars as `fine` to use the real thing over those 60 days.
//   - VIX is the previous day's close; the live check sees today's level.
//   - news: Fed decisions, CPI, US jobs reports and oil inventories
//     (lib/past-events.mjs). The live feed has more. No extra slippage is assumed
//     when news hits, so trades held through news look better here than they are.

import { parentPort, workerData } from 'node:worker_threads';
import { PAST_HOLIDAYS, pastEvents } from './past-events.mjs';

export const VERDICT_CODES = ['GO', 'CAUTION', 'WAIT', 'NO_TRADE', 'STOP'];
export const TARGETS = [1, 1.5, 2]; // reward:risk after the spread: a win pays 1R, 1.5R or 2R
export const STOP_SLIP_SPREADS = 0.5; // extra slippage on every stop fill, in spreads
export const LEVEL_BARS = 24; // the 24-hour high and low
export const RANDOM_PER_SWEEP = 10; // random entries drawn for each stop hunt
export const REST_HOURS = 4; // how long a resting order waits to be filled
const LAST_BAR_NY = 15 * 60; // intraday trades close with the 15:00 New York candle (16:00)
const HOUR = 3600;
const FINE_BARS = 5 * 288; // the live check loads five days of 5-minute candles
const NEWS_FLAT_MIN = 30; // flat this long before high-impact news, at the latest full hour before that

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

export function rng32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hourly bars to trading days plus the hours of each day. The last day is dropped: it may still be trading. */
export function prepareMarket(E, spec, bars) {
  const days = E.tradingDaysFromBars(bars).slice(0, -1);
  const idx = new Map(days.map((d, k) => [d.date, k]));
  const first = new Array(days.length).fill(-1);
  const last = new Array(days.length).fill(-1);
  const hours = [];
  for (const b of E.stampBars(bars)) {
    let date = b.fx;
    const wd = E.weekdayOf(date);
    if (wd === 6) date = E.addDays(date, -1); else if (wd === 0) date = E.addDays(date, -2);
    const k = idx.get(date);
    if (k == null) continue;
    if (first[k] < 0) first[k] = hours.length;
    last[k] = hours.length;
    hours.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: 0, date: b.date, ny: b.ny, ldn: b.ldn, fx: b.fx, day: k });
  }
  return { spec, days, hours, first, last, h1: E.intradayIndicators(hours) };
}

/** Today's bar so far, from the hours up to and including m. */
function partialDay(x, m) {
  const H = x.hours;
  const j = H[m].day;
  const a = x.first[j];
  let h = -Infinity;
  let l = Infinity;
  for (let i = a; i <= m; i++) { if (H[i].h > h) h = H[i].h; if (H[i].l < l) l = H[i].l; }
  return { t: H[a].t, o: H[a].o, h, l, c: H[m].c, v: 0, date: x.days[j].date, n: m - a + 1 };
}

/** Reference series (dollar index, VIX, USDJPY) as they stood at an instant. */
export function makeReferences(E, { dxyDaily, dxyHourly, vixDaily, usdjpy }) {
  const ny = (t) => E.zoned(t * 1000, E.NY).date;
  // A daily bar dated a day early would show the test that day's close before it happened.
  const misdated = [...(dxyDaily || []), ...(vixDaily || [])].find((b) => b.date !== ny(b.t));
  if (misdated) throw new Error(`A daily bar is dated ${misdated.date} but starts on ${ny(misdated.t)} New York: the replay would see the future`);
  const dxyByDay = new Map();
  for (const b of dxyHourly || []) {
    const d = ny(b.t);
    if (!dxyByDay.has(d)) dxyByDay.set(d, []);
    dxyByDay.get(d).push(b);
  }
  const before = (bars, date) => {
    let lo = 0; let hi = bars.length - 1; let ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (bars[mid].date < date) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  };
  return {
    dollar(nowSec) {
      const today = ny(nowSec);
      const k = before(dxyDaily, today);
      if (k < 80) return null;
      const bars = dxyDaily.slice(Math.max(0, k - 259), k + 1);
      const hs = (dxyByDay.get(today) || []).filter((b) => b.t + HOUR <= nowSec);
      if (hs.length) {
        const c = hs[hs.length - 1].c;
        bars.push({ t: E.zonedEpoch(today, '00:00', E.NY) / 1000, o: hs[0].o, h: Math.max(...hs.map((b) => b.h)), l: Math.min(...hs.map((b) => b.l)), c, v: 0, date: today });
        return { bars, meta: { price: c, time: nowSec } };
      }
      const b = bars[bars.length - 1];
      return { bars, meta: { price: b.c, time: b.t + 1 } };
    },
    yen(nowSec) {
      if (!usdjpy) return null;
      const H = usdjpy.hours;
      let lo = 0; let hi = H.length - 1; let m = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (H[mid].t + HOUR <= nowSec) { m = mid; lo = mid + 1; } else hi = mid - 1; }
      if (m < 0 || H[m].day < 80) return null;
      return { bars: [...usdjpy.days.slice(0, H[m].day), partialDay(usdjpy, m)], meta: { price: H[m].c, time: nowSec } };
    },
    vix(nowSec) {
      const k = before(vixDaily, ny(nowSec));
      if (k < 30) return null;
      const bars = vixDaily.slice(Math.max(0, k - 252), k + 1);
      return { bars, meta: { price: bars[bars.length - 1].c } };
    },
  };
}

/** What gatherContext() would have returned at the end of hour m. The price is the next hour's first one. */
export function contextAt(x, m, refs, week) {
  const H = x.hours;
  const now = H[m].t + HOUR;
  const price = H[m + 1].o;
  const { spec } = x;
  let intra = H.slice(Math.max(0, m - 199), m + 1);
  if (x.fine) {
    const F = x.fine;
    let lo = 0; let hi = F.length - 1; let k = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (F[mid].t + 300 <= now) { k = mid; lo = mid + 1; } else hi = mid - 1; }
    intra = F.slice(Math.max(0, k + 1 - FINE_BARS), k + 1);
  }
  const driver = !spec.driver ? null : spec.driver.symbol === 'DXY' ? refs.dollar(now) : refs.yen(now);
  const usdTo = {};
  if (spec.quote === 'JPY') {
    if (spec.base === 'USD') usdTo.JPY = price;
    else { const y = refs.yen(now); if (y) usdTo.JPY = y.meta.price; }
  }
  return {
    plan: { horizon: 'intraday', brokerPrice: price },
    spec,
    nowMs: now * 1000,
    daily: { symbol: spec.yahoo, meta: { price, time: now }, bars: [...x.days.slice(0, H[m].day), partialDay(x, m)] },
    intra: { meta: { price, time: now }, bars: intra },
    driver,
    vix: refs.vix(now),
    usdTo,
    calendar: week ? { events: week } : null,
    errors: [],
  };
}

/**
 * Walk the hours from e (entered at its open, or inside it for a resting order)
 * through hEnd. A gap through the stop fills at the open; a gap through the
 * target fills at the target, never better. One hour that touches both counts
 * as a loss. `filledInside`: the order filled somewhere inside the first hour,
 * so a target touched in that hour may have come first and is not counted.
 */
export function walkTrade(H, e, hEnd, dir, stop, target, { slip = 0, filledInside = false } = {}) {
  for (let h = e; h <= hEnd; h++) {
    const b = H[h];
    if (h > e) {
      if ((b.o - stop) * dir <= 0) return { h, px: b.o, why: 'stop (gap)' };
      if ((b.o - target) * dir >= 0) return { h, px: target, why: 'target' };
    }
    if (dir === 1 ? b.l <= stop : b.h >= stop) return { h, px: stop - dir * slip, why: 'stop' };
    if (!(filledInside && h === e) && (dir === 1 ? b.h >= target : b.l <= target)) return { h, px: target, why: 'target' };
  }
  return { h: hEnd, px: H[hEnd].c, why: 'time' };
}

/** Price distance to a target that pays k times the risk after the spread. Risk is the stop plus the spread. */
export const targetDistance = (k, dist, spread) => k * (dist + spread) + spread;

function replay({ E, x, refs, rulesets, parts, warmupDays }) {
  const from = parts[0][1];
  const to = parts[parts.length - 1][2];
  const { spec, hours: H, h1 } = x;
  const cfg = {
    balance: 1e6, accountCurrency: 'USD', timeZone: 'UTC', extraHolidays: PAST_HOLIDAYS,
  };
  const slip = STOP_SLIP_SPREADS * spec.spread;
  const events = pastEvents(E);
  const weekOf = (ms) => { const z = E.zoned(ms, E.NY); return E.addDays(z.date, -z.weekday); };
  const weeks = new Map();
  for (const ev of events) { const w = weekOf(ev.at); if (!weeks.has(w)) weeks.set(w, []); weeks.get(w).push(ev); }
  const high = events.filter((ev) => E.impactFor(ev, spec) === 'high').map((ev) => ev.at / 1000);

  const snaps = new Map();
  const look = (m) => {
    if (!snaps.has(m)) {
      const ctx = contextAt(x, m, refs, weeks.get(weekOf((H[m].t + HOUR) * 1000)) || null);
      snaps.set(m, { ctx, snap: E.buildSnapshot(ctx) });
      if (snaps.size > 400) snaps.delete(snaps.keys().next().value);
    }
    return snaps.get(m);
  };
  /** The engine's verdict on a plan, at the end of hour m. */
  const ask = (m, dir, entry, stop, target, rules, extra = {}) => {
    const { ctx, snap } = look(m);
    const r = E.evaluateTrade({
      plan: { symbol: spec.code, side: dir === 1 ? 'long' : 'short', horizon: 'intraday', entry, stop, target, brokerPrice: H[m + 1].o, ...extra },
      snapshot: snap, ctx, config: cfg, journal: [], nowMs: ctx.nowMs, rules,
    });
    return r;
  };
  const code = (r) => VERDICT_CODES.indexOf(r.verdict);

  // Stop hunts of the 24-hour high and low. The level is fixed when price first trades
  // through it; the engine's own sweepState() decides when a candle has confirmed it.
  // "poke" is the same hunt entered without waiting for that: at the first open after
  // price went through, wherever the candle closed.
  const hunts = new Map();
  const found = (m, hunt) => { if (!hunts.has(m)) hunts.set(m, []); hunts.get(m).push(hunt); };
  for (const dir of [1, -1]) {
    let level = null;
    for (let m = LEVEL_BARS; m < H.length; m++) {
      if (!(h1.atr[m] > 0)) continue;
      if (level == null) {
        let edge = dir === 1 ? Infinity : -Infinity;
        for (let h = m - LEVEL_BARS; h < m; h++) edge = dir === 1 ? Math.min(edge, H[h].l) : Math.max(edge, H[h].h);
        if (!(dir === 1 ? H[m].l < edge : H[m].h > edge)) continue;
        level = edge;
        found(m, { setup: 'poke', dir, level, extreme: dir === 1 ? H[m].l : H[m].h });
      }
      const now = (H[m].t + HOUR) * 1000;
      const s = E.sweepState ? E.sweepState({ hours: H.slice(m - LEVEL_BARS + 1, m + 1), level, dir, atr: h1.atr[m], nowMs: now }) : { state: 'none' };
      if (s.state === 'confirmed' && s.confirmedAt === now) found(m, { setup: 'sweep', dir, level, extreme: s.extreme, candles: (now - s.sweptAt) / 1000 / HOUR });
      if (s.state !== 'waiting') level = null;
    }
  }

  /** Last hour a trade may run: the 15:00 New York candle of the same trading day. */
  const endOf = (m) => {
    for (let h = x.last[H[m].day]; h > m; h--) if (H[h].ny <= LAST_BAR_NY) return h;
    return -1;
  };
  /** Last hour to hold when flat before news: closes at least 30 minutes before the release. */
  const newsEnd = (e, hEnd) => {
    const t0 = H[e].t;
    const t1 = H[hEnd].t + HOUR;
    const at = high.find((t) => t > t0 && t <= t1);
    if (at == null) return hEnd;
    let h = hEnd;
    while (h > e && H[h].t + HOUR > at - NEWS_FLAT_MIN * 60) h--;
    return H[h].t + HOUR > at - NEWS_FLAT_MIN * 60 ? e - 1 : h;
  };
  const netR = (entry, dir, dist, sim) => ((sim.px - entry) * dir - spec.spread) / (dist + spec.spread);
  const r4 = (v) => Math.round(v * 1e4) / 1e4;

  /**
   * Results for each target, held through news and closed before it, and for a plain
   * 1:1: a target as far away as the stop, which pays less than 1R after the spread.
   */
  const outcomes = (e, hEnd, dir, entry, stop, targets, opt = {}) => {
    const dist = Math.abs(entry - stop);
    const hN = newsEnd(e, hEnd);
    const hold = [];
    const flat = [];
    for (const t of targets) {
      const a = walkTrade(H, e, hEnd, dir, stop, t, { slip, ...opt });
      hold.push([r4(netR(entry, dir, dist, a)), a.h, a.why]);
      if (hN >= e) { const b = walkTrade(H, e, hN, dir, stop, t, { slip, ...opt }); flat.push([r4(netR(entry, dir, dist, b)), b.h, b.why]); } else flat.push(null);
    }
    const even = entry + dir * dist;
    const p = walkTrade(H, e, hEnd, dir, stop, even, { slip, ...opt });
    const q = hN >= e ? walkTrade(H, e, hN, dir, stop, even, { slip, ...opt }) : null;
    const plain = { hold: [r4(netR(entry, dir, dist, p)), p.h, p.why], flat: q && [r4(netR(entry, dir, dist, q)), q.h, q.why] };
    return { hold, flat, plain };
  };

  const rows = [];
  const slots = []; // every hour a trade could have been entered, for the random baseline
  let checks = 0;
  for (let m = 60; m < H.length - 1; m++) {
    if (H[m + 1].t - H[m].t !== HOUR || H[m + 1].day !== H[m].day) continue;
    if (H[m].day < warmupDays) continue;
    const date = x.days[H[m].day].date;
    if (date < from || date > to) continue;
    const e = m + 1;
    // Entry window: 08:00 London to 13:00 New York. The narrow one is 14:00-17:00 UTC (19:30-22:30 in India).
    const b = H[e];
    if (!(b.ldn >= 8 * 60 && b.ny <= 13 * 60)) continue;
    const utc = Math.floor(b.t / 60) % 1440;
    const narrow = utc >= 14 * 60 && utc <= 17 * 60 ? 1 : 0;
    const hEnd = endOf(m);
    if (hEnd <= e) continue;
    const atr = h1.atr[m];
    if (!(atr > 0)) continue;
    const entry = b.o;
    slots.push({ m, e, hEnd, atr, narrow, date });
    const base = { sym: spec.code, date, t: b.t, e, narrow };

    // 1. Any trade: at market, stop one hourly ATR away.
    const dist = atr;
    for (const dir of [1, -1]) {
      const stop = entry - dir * dist;
      const targets = TARGETS.map((k) => entry + dir * targetDistance(k, dist, spec.spread));
      const verdicts = {};
      const parts = {}; // the score's parts, for the old and the new rules, one list per target
      for (const [name, rules] of Object.entries(rulesets)) {
        if (name === 'none' || name === 'all') parts[name] = [];
        verdicts[name] = targets.map((t) => {
          const r = ask(m, dir, entry, stop, t, rules);
          checks++;
          if (parts[name]) parts[name].push(r.components.map((c) => c.pts));
          return [code(r), r.score];
        });
      }
      rows.push({ ...base, setup: 'market', dir, distAtr: 1, ...outcomes(e, hEnd, dir, entry, stop, targets), verdicts, parts });
    }

    // 2. Stop hunts: enter at the next open, stop beyond the sweep's low or high.
    for (const { setup, dir, level, extreme } of hunts.get(m) || []) {
      const stop = extreme - dir * Math.max(0.1 * atr, spec.spread);
      const d = (entry - stop) * dir;
      if (!(d > 0)) continue;
      const targets = TARGETS.map((k) => entry + dir * targetDistance(k, d, spec.spread));
      const verdicts = {};
      if (setup === 'sweep') {
        for (const [name, rules] of Object.entries(rulesets)) {
          // With every fix on, the check runs in its sweep mode and finds the entry and stop itself.
          const mode = name === 'all' ? { setup: 'sweep', level, stop: undefined } : {};
          verdicts[name] = targets.map((t) => { const r = ask(m, dir, entry, stop, t, rules, mode); checks++; return [code(r), r.score]; });
        }
      }
      const { snap } = look(m);
      rows.push({ ...base, setup, dir, distAtr: d / atr, trend: snap.daily ? Math.sign(snap.daily.medium.state) * dir : 0, ...outcomes(e, hEnd, dir, entry, stop, targets), verdicts });
    }

    // 3. A plan to buy at the 24-hour low or sell at the 24-hour high, made while price is
    //    still away from it. "limit": the order is left in the market, as the old WAIT text
    //    suggested. "alert": the check runs again after the hour that touched the level.
    let lo = Infinity; let hi = -Infinity;
    for (let h = m - LEVEL_BARS + 1; h <= m; h++) { if (H[h].l < lo) lo = H[h].l; if (H[h].h > hi) hi = H[h].h; }
    for (const dir of [1, -1]) {
      const level = dir === 1 ? lo : hi;
      if ((entry - level) * dir <= 0) continue;
      let f = -1;
      for (let h = e; h < Math.min(e + REST_HOURS, hEnd); h++) if (dir === 1 ? H[h].l <= level : H[h].h >= level) { f = h; break; }
      if (f < 0) continue; // never reached: no trade
      const stop = level - dir * atr;
      const at = (from0, d) => TARGETS.map((k) => from0 + dir * targetDistance(k, d, spec.spread));
      const targets = at(level, atr);
      const placed = targets.map((t) => {
        const r = ask(m, dir, level, stop, t, rulesets.none || {});
        checks++;
        const waits = r.checks.filter((c) => c.status === 'wait');
        const warns = r.checks.filter((c) => c.status === 'warn').length;
        const waitsForPriceOnly = r.verdict === 'WAIT' && waits.length === 1 && / ATR from your entry /.test(waits[0].title);
        return (r.verdict === 'GO' || (waitsForPriceOnly && r.score >= 65 && warns <= 2)) ? r.score : 0;
      });
      const inNarrow = (h) => { const u = Math.floor(H[h].t / 60) % 1440; return u >= 14 * 60 && u <= 17 * 60 ? 1 : 0; };
      const fill = dir === 1 ? Math.min(level, H[f].o) : Math.max(level, H[f].o);
      const lDate = x.days[H[f].day].date;
      rows.push({ ...base, date: lDate, e: f, t: H[f].t, narrow: inNarrow(f), setup: 'limit', dir, distAtr: 1, placed, ...outcomes(f, hEnd, dir, fill, stop, targets, { filledInside: true }) });
      const g = f + 1;
      if (H[g].t - H[f].t !== HOUR || g > hEnd) continue;
      const now = H[g].o;
      const d = (now - stop) * dir;
      if (!(d > 0)) continue; // already through the stop: nothing to enter
      const t2 = at(now, d);
      const verdicts = {};
      for (const [name, rules] of Object.entries(rulesets)) verdicts[name] = t2.map((t) => { const r = ask(f, dir, now, stop, t, rules); checks++; return [code(r), r.score]; });
      rows.push({ ...base, date: lDate, e: g, t: H[g].t, narrow: inNarrow(g), setup: 'alert', dir, distAtr: d / atr, placed, ...outcomes(g, hEnd, dir, now, stop, t2), verdicts });
    }
  }
  // Random entries with the same stop and target as the stop hunts: for each one,
  // a few random hours and directions from the same period and window.
  const rng = rng32([...spec.code].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 20261211));
  const partOf = (d) => parts.findIndex(([, a, b]) => d >= a && d <= b);
  const pools = new Map();
  for (const s of slots) for (const n of s.narrow ? [0, 1] : [0]) { const k = `${partOf(s.date)}|${n}`; if (!pools.has(k)) pools.set(k, []); pools.get(k).push(s); }
  const random = [];
  rows.forEach((r, i) => {
    if (r.setup !== 'sweep') return;
    for (const n of r.narrow ? [0, 1] : [0]) {
      const pool = pools.get(`${partOf(r.date)}|${n}`) || [];
      for (let k = 0; k < RANDOM_PER_SWEEP && pool.length; k++) {
        const s = pool[Math.floor(rng() * pool.length)];
        const dir = rng() < 0.5 ? 1 : -1;
        const entry = H[s.e].o;
        const d = r.distAtr * s.atr;
        const o = outcomes(s.e, s.hEnd, dir, entry, entry - dir * d, TARGETS.map((t) => entry + dir * targetDistance(t, d, spec.spread)));
        random.push({ sym: spec.code, date: s.date, pool: n, parent: i, dir, hold: o.hold });
      }
    }
  });
  return { rows, slots: slots.map((s) => ({ date: s.date, narrow: s.narrow })), random, checks };
}

if (parentPort && workerData && workerData.kind === 'replay') {
  const { engineUrl, code, bars, fine, refs: raw, rulesets, parts, warmupDays, config } = workerData;
  const E = await import(engineUrl);
  const spec = E.resolveInstrument(code, E.resolveConfig(config || {}));
  const x = { ...prepareMarket(E, spec, bars), fine };
  const usdjpy = raw.usdjpyBars ? prepareMarket(E, E.resolveInstrument('USDJPY'), raw.usdjpyBars) : null;
  const refs = makeReferences(E, { ...raw, usdjpy });
  const t0 = Date.now();
  const out = replay({ E, x, refs, rulesets, parts, warmupDays });
  parentPort.postMessage({ code, ...out, ms: Date.now() - t0, spread: spec.spread });
}
