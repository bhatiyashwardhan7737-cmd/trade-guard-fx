#!/usr/bin/env node
// Backtests of the rules Trade Guard FX uses, after a retail broker's costs.
//
// Every rule below was fixed before looking at results, and nothing is tuned.
// The questions:
//   1. Do simple, popular chart rules make money on gold, silver, WTI oil, US30
//      and the main currency pairs after spread, slippage and swap?
//   2. Does Trade Guard's setup score separate better trades from worse ones?
//   3. What happens to the win rate, and to profit, when only the target moves?
//   4. How many of these trades can a small account take at 1% risk, given the
//      smallest position (0.01 lot; 0.1 on US30)?
//
// What the check's own verdicts do is a different test: see replay.mjs.
//
// Data: Yahoo hourly bars, as far back as Yahoo keeps them (about 2.8 years),
// grouped into trading days that end at 17:00 New York, as on MetaTrader. Gold,
// silver, oil and US30 are front-month futures, the same proxies the live checks use.
// Every trade is walked hour by hour; if one hour touches both the stop and the
// target, the stop counts first.
//
// Swing, long and short. Signal at the daily close; entry at 19:00 New York,
// after the rollover hours, when spreads are wide.
//   trend_pullback  daily and long-term trends agree; the day came within 0.25 ATR
//                   of the 20-day EMA; the close is on the trend side of the
//                   50-day EMA; RSI(14) between 40 and 60
//   breakout_20d    close beyond the prior 20-day high or low
//   rsi2_meanrev    Connors: above the 200-day average with RSI(2) under 10 (short:
//                   below it, over 90); exit on a close back across the 5-day
//                   average; 3 ATR disaster stop; 10 days at most
//   random_entry    random days and directions: the baseline to beat
//   any_day         every day, both directions: the population the setup score is
//                   tested on (these trades overlap)
//   Exits, except RSI(2): stop 1.5 ATR, target 2R, time exit after 15 trading days.
//
// Intraday, long and short, hourly bars, flat by 16:00 New York:
//   london_breakout first hourly close beyond the Asian range (day open to 07:00
//                   London) between 07:00 and 12:00 London; stop at the far side
//                   of the range; target 2R
//   session_trend   at 08:00 London: daily trend, hourly trend and the side of the
//                   day's open all agree; stop 1 ATR(1h); target 2R
//   random_session  at 08:00 London, a coin flip; same stop and target
//
//   node backtest.mjs [--part all|swing|intraday] [--symbols XAUUSD,EURUSD] [--out DIR] [--json]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import * as E from './engine/index.js';
import { fileCache } from './lib/file-cache.mjs';

const I = E.indicators;
const HOME = process.env.TRADE_GUARD_FX_HOME || join(homedir(), '.trade-guard-fx');
export const RANGE = '730d'; // the most hourly history Yahoo serves
const CFG = E.resolveConfig({});
const SWING = { stopAtr: 1.5, targetR: 2, maxDays: 15 };
const RSI2 = { stopAtr: 3, targetR: null, maxDays: 10 };
const INTRA = { stopAtr: 1, targetR: 2, lastBarNy: 15 * 60 }; // the 15:00 bar closes at 16:00 New York
const STOP_SLIP_SPREADS = 0.5; // extra slippage on stop exits, in spreads
// The live check blocks a plan whose stop sits inside the spread's noise; so does the test.
const blockedBySpread = (spec, dist) => !(dist > 0) || (spec.spread / dist) * 100 >= CFG.spreadBlockPctOfStop;
const RANDOM_P = 0.1; // chance that a free day gets a random swing entry
const WARMUP = 220; // the 200-day average plus the 20 days its slope looks back
const INTRA_WARMUP = 61; // daily features need 60 days
const ROLL_FROM = 16 * 60 + 55; // rollover hours in New York, as the live checks define them
const ROLL_TO = 18 * 60 + 15;
const LDN7 = 7 * 60;
const LDN8 = 8 * 60;
const LDN12 = 12 * 60;
const ACCOUNTS = [200, 1000, 5000, 10000];
const TARGETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3];
const BOOT = 2000;
const SEED = 20261208;
const SWING_IDS = ['trend_pullback', 'breakout_20d', 'rsi2_meanrev', 'random_entry', 'any_day'];
const INTRA_IDS = ['london_breakout', 'session_trend', 'random_session'];
const SIGNAL_SWING = new Set(['trend_pullback', 'breakout_20d', 'rsi2_meanrev']);
const SIGNAL_INTRA = new Set(['london_breakout', 'session_trend']);
export const NAMES = {
  trend_pullback: 'Trend pullback',
  breakout_20d: '20-day breakout',
  rsi2_meanrev: 'RSI(2) mean reversion',
  random_entry: 'Random entry (baseline)',
  any_day: 'Every day, both directions',
  london_breakout: 'London breakout of the Asian range',
  session_trend: 'With the trend at 08:00 London',
  random_session: 'Coin flip at 08:00 London (baseline)',
};

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const r2 = (x) => (isNum(x) ? Math.round(x * 100) / 100 : null);
const r3 = (x) => (isNum(x) ? Math.round(x * 1000) / 1000 : null);
const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeds depend on the instrument, not its position, so subsets reproduce. */
function seedFor(code) {
  let h = SEED;
  for (const ch of code) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return h;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/**
 * Hourly bars to trading days (as the live checks build them) plus the hourly
 * bars of each day, for walking trades. The last day is dropped: it may still
 * be trading.
 */
export function prepareInstrument(spec, bars) {
  const days = E.tradingDaysFromBars(bars).slice(0, -1);
  const d = E.dailyIndicators(days);
  d.sma5 = I.sma(d.c, 5);
  d.sma200 = I.sma(d.c, 200);
  const F = d.date.map((_, i) => (i >= 60 ? E.dailyFeaturesAt(d, i) : null));
  const idx = new Map(d.date.map((dt, k) => [dt, k]));
  const hours = [];
  const first = new Array(d.n).fill(-1);
  const last = new Array(d.n).fill(-1);
  for (const b of E.stampBars(bars)) {
    let date = b.fx;
    const wd = E.weekdayOf(date);
    if (wd === 6) date = E.addDays(date, -1); else if (wd === 0) date = E.addDays(date, -2);
    const k = idx.get(date);
    if (k == null) continue;
    if (first[k] < 0) first[k] = hours.length;
    last[k] = hours.length;
    hours.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, ny: b.ny, ldn: b.ldn, day: k });
  }
  const levels = new Map();
  return {
    spec, d, F, n: d.n, hours, first, last,
    wd: d.date.map((dt) => E.weekdayOf(dt)),
    h1: E.intradayIndicators(hours),
    swingAt(i) {
      if (!levels.has(i)) levels.set(i, E.swingLevels(d, i, d.c[i]));
      return levels.get(i);
    },
  };
}

/** Driver trends (dollar index, USDJPY) and the yen rate, looked up by trading date. */
export function makeContext(dxyBars, usdjpy) {
  const lastAtOrBefore = (dates, D) => {
    let lo = 0; let hi = dates.length - 1; let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= D) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  };
  let dxy = null;
  if (dxyBars && dxyBars.length >= 80) {
    const d = E.dailyIndicators(dxyBars);
    dxy = { d, F: d.date.map((_, k) => (k >= 60 ? E.dailyFeaturesAt(d, k) : null)) };
  }
  const at = (s, D) => {
    if (!s) return null;
    const k = lastAtOrBefore(s.d.date, D);
    return k >= 0 ? s.F[k] : null;
  };
  return {
    driverAt(spec, D) {
      if (!spec.driver) return null;
      return at(spec.driver.symbol === 'DXY' ? dxy : usdjpy, D);
    },
    quoteToUsd(spec, D) {
      if (spec.quote === 'USD') return 1;
      if (spec.quote === 'JPY' && usdjpy) {
        const k = lastAtOrBefore(usdjpy.d.date, D);
        return k >= 0 ? 1 / usdjpy.d.c[k] : NaN;
      }
      return NaN;
    },
  };
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

/** First hourly bar of a trading day outside the rollover hours, or -1. */
export function entryBar(x, day) {
  if (day >= x.n || x.first[day] < 0) return -1;
  for (let h = x.first[day]; h <= x.last[day]; h++) {
    const m = x.hours[h].ny;
    if (m >= ROLL_FROM && m < ROLL_TO) continue;
    return h;
  }
  return -1;
}

/**
 * Walk hourly bars from the entry bar h0 (filled at its open) through hEnd.
 * A gap through the stop fills at the opening price; a gap through the target
 * fills at the target (never better). If a bar touches both, the stop counts.
 * `slip` is extra slippage on an ordinary stop fill, in price units.
 */
export function walk(hours, h0, hEnd, dir, stop, target, { exitAt = null, slip = 0 } = {}) {
  for (let h = h0; h <= hEnd; h++) {
    const b = hours[h];
    if (h > h0) {
      if ((b.o - stop) * dir <= 0) return { h, px: b.o, slip: 0, reason: 'stop (gap)' };
      if (target != null && (b.o - target) * dir >= 0) return { h, px: target, slip: 0, reason: 'target (gap)' };
    }
    if (dir === 1 ? b.l <= stop : b.h >= stop) return { h, px: stop, slip, reason: 'stop' };
    if (target != null && (dir === 1 ? b.h >= target : b.l <= target)) return { h, px: target, slip: 0, reason: 'target' };
    if (exitAt && exitAt(h, b)) return { h, px: b.c, slip: 0, reason: 'exit rule' };
  }
  return { h: hEnd, px: hours[hEnd].c, slip: 0, reason: 'time' };
}

/** Estimated swap per night in price units (negative = you pay), as the live checks estimate it. */
export function swapPerNight(spec, dir, price, cfg = CFG) {
  const r = { ...E.POLICY_RATES, ...(cfg.policyRates || {}) };
  const rb = r[spec.base] ?? 0;
  const rq = r[spec.quote] ?? 0;
  const annual = (dir === 1 ? rb - rq : rq - rb) - Number(cfg.swapMarkupPct ?? 1.5);
  return (price * annual) / 36500;
}

/** Rollovers between entry day a and exit day b (trading-day indexes), with triple-swap nights. */
export function nightsBetween(weekdays, a, b, tripleDay = 3) {
  let triple = 0;
  for (let k = a; k < b; k++) if (weekdays[k] === tripleDay) triple++;
  return { nights: Math.max(0, b - a), triple, charged: Math.max(0, b - a) + 2 * triple };
}

function book(x, ctx, { strategy, part, dir, e, sim, entry, stop, target }) {
  const { spec, hours, d } = x;
  const dist = Math.abs(entry - stop);
  const R = dist + spec.spread; // lost at the stop, spread included: how Trade Guard sizes a trade
  const gross = (sim.px - entry) * dir;
  const inDay = hours[e].day;
  const outDay = hours[sim.h].day;
  let nights = 0;
  let swapCost = 0;
  if (part === 'swing') {
    const nb = nightsBetween(x.wd, inDay, outDay, spec.tripleSwapDay ?? 3);
    nights = nb.nights;
    swapCost = Math.max(0, -swapPerNight(spec, dir, entry) * nb.charged);
  }
  const net = gross - spec.spread - sim.slip - swapCost;
  const q = ctx.quoteToUsd(spec, d.date[Math.max(0, inDay - 1)]);
  return {
    strategy, part, symbol: spec.code, dir,
    entryDate: d.date[inDay], exitDate: d.date[outDay],
    entryTime: new Date(hours[e].t * 1000).toISOString(),
    exitBar: new Date(hours[sim.h].t * 1000).toISOString(),
    entry, stop, target, exit: sim.px, reason: sim.reason,
    hours: sim.h - e + 1, nights,
    grossR: gross / dist,
    netR: net / R,
    costR: (spec.spread + sim.slip + swapCost) / R,
    swapR: swapCost / R,
    minLotRiskUsd: spec.minLot * spec.contractSize * R * q,
    minLotMarginUsd: (spec.minLot * spec.contractSize * entry * q) / spec.leverage,
    _outDay: outDay,
  };
}

// ---------------------------------------------------------------------------
// Swing
// ---------------------------------------------------------------------------

function swingRules(x, rng) {
  const { d } = x;
  return [
    {
      id: 'trend_pullback', ...SWING,
      signal: (i, f) => {
        if (!(f.rsi >= 40 && f.rsi <= 60)) return 0;
        if (f.longTerm.state >= 1 && f.medium.state >= 1 && d.l[i] <= d.ema20[i] + 0.25 * f.atr && d.c[i] > d.ema50[i]) return 1;
        if (f.longTerm.state <= -1 && f.medium.state <= -1 && d.h[i] >= d.ema20[i] - 0.25 * f.atr && d.c[i] < d.ema50[i]) return -1;
        return 0;
      },
    },
    { id: 'breakout_20d', ...SWING, signal: (i, f) => (d.c[i] > f.hi20prev ? 1 : d.c[i] < f.lo20prev ? -1 : 0) },
    {
      id: 'rsi2_meanrev', ...RSI2,
      signal: (i, f) => {
        if (!isNum(d.sma200[i])) return 0;
        if (d.c[i] > d.sma200[i] && f.rsi2 < 10) return 1;
        if (d.c[i] < d.sma200[i] && f.rsi2 > 90) return -1;
        return 0;
      },
      exitRule: (k, dir) => (dir === 1 ? d.c[k] > d.sma5[k] : d.c[k] < d.sma5[k]),
    },
    { id: 'random_entry', ...SWING, signal: () => (rng() < RANDOM_P ? (rng() < 0.5 ? 1 : -1) : 0) },
  ];
}

/** Trade Guard's own swing score at the signal close, as the live check computes it. */
function swingScore(x, ctx, i, dir, entry, stop, target, e) {
  const { spec, d } = x;
  const f = x.F[i];
  const side = dir === 1 ? 'long' : 'short';
  const dist = Math.abs(entry - stop);
  const mini = {
    pivots: E.pivotsFrom({ high: d.h[i], low: d.l[i], close: d.c[i], date: d.date[i] }),
    daily: { hi52: f.hi52, lo52: f.lo52 },
    swing: x.swingAt(i),
    day: null,
  };
  const room = E.roomToLevel(mini, { direction: dir, entry }, dist, 0);
  const swap = E.swapForHold({ spec, side, lots: 1, price: entry, nights: CFG.swingHoldNights, startMs: x.hours[e].t * 1000, quoteToAcct: 1, cfg: CFG });
  const rr = E.rewardRisk({ spec, side, entry, stop, target, lots: 1, quoteToAcct: 1, cfg: CFG, extraCost: Math.max(0, -swap.total) });
  const drv = ctx.driverAt(spec, d.date[i]);
  return E.scoreSetup({
    horizon: 'swing', dir, htf: f.longTerm, ttf: f.medium,
    driverState: drv ? spec.driver.sign * drv.medium.state : null,
    driverToday: null,
    driverLabel: spec.driver ? (spec.driver.symbol === 'DXY' ? 'Dollar index (DXY)' : 'USDJPY (yen)') : null,
    rsi: f.rsi,
    timing: E.volatilityQuality(f.atrPctile),
    dayOpenSide: null,
    stretchAtr: f.distEma20Atr,
    roomR: room.roomR, rrNet: rr.rrNet, stopAtr: dist / f.atr, spreadShare: rr.spreadShareOfStop,
  });
}

function swingTrade(x, ctx, i, dir, rule, { score = true, cache = null } = {}) {
  const e = entryBar(x, i + 1);
  if (e < 0) return null;
  const f = x.F[i];
  const entry = x.hours[e].o;
  const dist = rule.stopAtr * f.atr;
  if (blockedBySpread(x.spec, dist)) return null;
  const stop = entry - dir * dist;
  const target = rule.targetR ? entry + dir * rule.targetR * dist : null;
  const lastDay = i + rule.maxDays;
  const endDay = Math.min(lastDay, x.n - 1);
  const exitAt = rule.exitRule ? (h, b) => h === x.last[b.day] && rule.exitRule(b.day, dir) : null;
  const sim = walk(x.hours, e, x.last[endDay], dir, stop, target, { exitAt, slip: STOP_SLIP_SPREADS * x.spec.spread });
  if (sim.reason === 'time' && lastDay > x.n - 1) return null; // still open when the data ends
  const t = book(x, ctx, { strategy: rule.id, part: 'swing', dir, e, sim, entry, stop, target });
  if (score) {
    const key = `${i}|${dir}|${rule.stopAtr}|${rule.targetR}`;
    let sc = cache && cache.get(key);
    if (!sc) {
      sc = swingScore(x, ctx, i, dir, entry, stop, target, e);
      if (cache) cache.set(key, sc);
    }
    t.score = sc.score;
    t.grade = sc.grade;
  }
  return t;
}

function swingForInstrument(x, ctx, rng) {
  const trades = [];
  const cache = new Map();
  for (const rule of swingRules(x, rng)) {
    let busy = -1; // one position at a time per rule and instrument
    for (let i = WARMUP; i < x.n - 1; i++) {
      if (i <= busy) continue;
      const f = x.F[i];
      if (!f || !(f.atr > 0)) continue;
      const dir = rule.signal(i, f);
      if (!dir) continue;
      const t = swingTrade(x, ctx, i, dir, rule, { cache });
      if (!t) continue;
      busy = t._outDay;
      trades.push(t);
    }
  }
  const anyDay = { id: 'any_day', ...SWING };
  for (let i = WARMUP; i < x.n - 1; i++) {
    const f = x.F[i];
    if (!f || !(f.atr > 0)) continue;
    for (const dir of [1, -1]) {
      const t = swingTrade(x, ctx, i, dir, anyDay, { cache });
      if (t) trades.push(t);
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// Intraday
// ---------------------------------------------------------------------------

/** Per trading day: the Asian range, the 07:00 and 08:00 London bars and the last bar before 16:00 New York. */
function sessionSlots(x) {
  const H = x.hours;
  const slots = [];
  for (let j = INTRA_WARMUP; j < x.n; j++) {
    const a = x.first[j];
    const z = x.last[j];
    if (a < 0 || z - a < 12 || !x.F[j - 1]) continue; // short (holiday) sessions
    let h7 = -1;
    let hi = -Infinity;
    let lo = Infinity;
    let bars = 0;
    for (let h = a; h <= z; h++) {
      const b = H[h];
      if (b.ldn < LDN7 || b.ny >= 17 * 60) {
        if (b.h > hi) hi = b.h;
        if (b.l < lo) lo = b.l;
        bars++;
      } else { h7 = h; break; }
    }
    if (h7 < 0) continue;
    let hEnd = -1;
    for (let h = z; h >= h7; h--) if (H[h].ny <= INTRA.lastBarNy) { hEnd = h; break; }
    if (hEnd <= h7) continue;
    let h8 = -1;
    for (let h = h7; h <= hEnd; h++) if (H[h].ldn === LDN8) { h8 = h; break; }
    slots.push({ j, a, h7, h8, hEnd, dayOpen: H[a].o, asiaHigh: hi, asiaLow: lo, asiaBars: bars });
  }
  return slots;
}

/**
 * The live intraday score, approximated from hourly bars: the live check uses
 * 15-minute bars for the short-term trend and RSI, and the dollar's move on the
 * day, which hourly history here does not have.
 */
function intradayScore(x, ctx, s, m, e, dir, entry, stop, target) {
  const { spec, d, hours: H, h1 } = x;
  const j = s.j;
  const fPrev = x.F[j - 1];
  const dist = Math.abs(entry - stop);
  let hi = -Infinity;
  let lo = Infinity;
  for (let h = s.a; h <= m; h++) {
    if (H[h].h > hi) hi = H[h].h;
    if (H[h].l < lo) lo = H[h].l;
  }
  const mini = {
    pivots: E.pivotsFrom({ high: d.h[j - 1], low: d.l[j - 1], close: d.c[j - 1], date: d.date[j - 1] }),
    daily: { hi52: fPrev.hi52, lo52: fPrev.lo52 },
    swing: x.swingAt(j - 1),
    day: { isToday: true, high: hi, low: lo },
  };
  const room = E.roomToLevel(mini, { direction: dir, entry }, dist, 0);
  const rr = E.rewardRisk({ spec, side: dir === 1 ? 'long' : 'short', entry, stop, target, lots: 1, quoteToAcct: 1, cfg: CFG });
  const drv = ctx.driverAt(spec, d.date[j - 1]);
  const atr = h1.atr[m];
  return E.scoreSetup({
    horizon: 'intraday', dir, htf: fPrev.medium, ttf: E.intradayTrendAt(h1, m),
    driverState: drv ? spec.driver.sign * drv.medium.state : null,
    driverToday: null,
    driverLabel: spec.driver ? (spec.driver.symbol === 'DXY' ? 'Dollar index (DXY)' : 'USDJPY (yen)') : null,
    rsi: h1.rsi[m],
    timing: E.sessionQuality(spec, E.tradingPhase(H[e].t * 1000)),
    dayOpenSide: H[m].c >= s.dayOpen ? 1 : -1,
    stretchAtr: (H[m].c - h1.ema21[m]) / atr,
    roomR: room.roomR, rrNet: rr.rrNet, stopAtr: dist / atr, spreadShare: rr.spreadShareOfStop,
  });
}

function intradayForInstrument(x, ctx, rng) {
  const { hours: H, h1, spec } = x;
  const slip = STOP_SLIP_SPREADS * spec.spread;
  const trades = [];
  const add = (strategy, s, m, e, dir, stop, target) => {
    const entry = H[e].o;
    if (blockedBySpread(spec, Math.abs(entry - stop))) return;
    const sim = walk(H, e, s.hEnd, dir, stop, target, { slip });
    const t = book(x, ctx, { strategy, part: 'intraday', dir, e, sim, entry, stop, target });
    const sc = intradayScore(x, ctx, s, m, e, dir, entry, stop, target);
    t.score = sc.score;
    t.grade = sc.grade;
    trades.push(t);
  };
  for (const s of x.slots) {
    if (s.asiaBars >= 5 && s.asiaHigh > s.asiaLow) {
      for (let h = s.h7; h < s.hEnd; h++) {
        if (H[h].ldn >= LDN12) break;
        const dir = H[h].c > s.asiaHigh ? 1 : H[h].c < s.asiaLow ? -1 : 0;
        if (!dir) continue;
        const entry = H[h + 1].o;
        const stop = dir === 1 ? s.asiaLow : s.asiaHigh;
        const dist = (entry - stop) * dir;
        if (dist > 0) add('london_breakout', s, h, h + 1, dir, stop, entry + dir * INTRA.targetR * dist);
        break; // only the first breakout of the day
      }
    }
    if (s.h8 > s.a && s.h8 < s.hEnd) {
      const m = s.h8 - 1;
      const atr = h1.atr[m];
      if (m >= 25 && atr > 0) {
        const entry = H[s.h8].o;
        const hourly = E.intradayTrendAt(h1, m).state;
        const daily = x.F[s.j - 1].medium.state;
        const side = H[m].c >= s.dayOpen ? 1 : -1;
        const go = (strategy, dir) => add(strategy, s, m, s.h8, dir, entry - dir * INTRA.stopAtr * atr, entry + dir * INTRA.targetR * INTRA.stopAtr * atr);
        for (const dir of [1, -1]) if (daily * dir >= 1 && hourly * dir >= 1 && side === dir) go('session_trend', dir);
        go('random_session', rng() < 0.5 ? 1 : -1);
      }
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// Win rate vs target
// ---------------------------------------------------------------------------

function targetSweep(insts, ctx) {
  const rows = { swingAnyDay: [], swingPullback: [], intradayBoth: [] };
  for (const tR of TARGETS) {
    const any = [];
    const pull = [];
    const intra = [];
    for (const x of insts) {
      const pullRule = { ...swingRules(x, () => 1)[0], targetR: tR };
      const anyRule = { id: 'any_day', ...SWING, targetR: tR };
      let busy = -1;
      for (let i = WARMUP; i < x.n - 1; i++) {
        const f = x.F[i];
        if (!f || !(f.atr > 0)) continue;
        for (const dir of [1, -1]) {
          const t = swingTrade(x, ctx, i, dir, anyRule, { score: false });
          if (t) any.push(t);
        }
        if (i > busy) {
          const dir = pullRule.signal(i, f);
          const t = dir ? swingTrade(x, ctx, i, dir, pullRule, { score: false }) : null;
          if (t) { busy = t._outDay; pull.push(t); }
        }
      }
      for (const s of x.slots) {
        if (!(s.h8 > s.a && s.h8 < s.hEnd)) continue;
        const m = s.h8 - 1;
        const atr = x.h1.atr[m];
        if (!(m >= 25 && atr > 0)) continue;
        const entry = x.hours[s.h8].o;
        for (const dir of [1, -1]) {
          const stop = entry - dir * INTRA.stopAtr * atr;
          const target = entry + dir * tR * INTRA.stopAtr * atr;
          if (blockedBySpread(x.spec, INTRA.stopAtr * atr)) continue;
          const sim = walk(x.hours, s.h8, s.hEnd, dir, stop, target, { slip: STOP_SLIP_SPREADS * x.spec.spread });
          intra.push(book(x, ctx, { strategy: 'session_both', part: 'intraday', dir, e: s.h8, sim, entry, stop, target }));
        }
      }
    }
    const row = (ts) => {
      const s = summarize(ts);
      return { targetR: tR, n: s.n, winRatePct: s.winRatePct, expectancyR: s.expectancyR, ci95R: s.ci95R };
    };
    rows.swingAnyDay.push(row(any));
    rows.swingPullback.push(row(pull));
    rows.intradayBoth.push(row(intra));
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

/**
 * Win rate, average win and loss, expectancy before and after costs, and a 95%
 * interval from a bootstrap that resamples whole calendar months: trades in the
 * same month, and pairs that share the dollar, are not independent.
 */
export function summarize(trades, seed = 7) {
  const n = trades.length;
  if (!n) return { n: 0 };
  const R = trades.map((t) => t.netR);
  const mean = avg(R);
  const wins = trades.filter((t) => t.netR > 0);
  const losses = trades.filter((t) => t.netR <= 0);
  const blocks = new Map();
  for (const t of trades) {
    const k = t.entryDate.slice(0, 7);
    const b = blocks.get(k) || { s: 0, n: 0 };
    b.s += t.netR;
    b.n += 1;
    blocks.set(k, b);
  }
  const M = [...blocks.values()];
  const rng = mulberry32(seed);
  const means = new Float64Array(BOOT);
  for (let b = 0; b < BOOT; b++) {
    let s = 0;
    let c = 0;
    for (let k = 0; k < M.length; k++) {
      const blk = M[Math.floor(rng() * M.length)];
      s += blk.s;
      c += blk.n;
    }
    means[b] = c ? s / c : 0;
  }
  means.sort();
  let bm = 0;
  for (const x of means) bm += x / BOOT;
  let v = 0;
  for (const x of means) v += (x - bm) ** 2 / (BOOT - 1);
  const se = Math.sqrt(v);
  const sumW = wins.reduce((a, t) => a + t.netR, 0);
  const sumL = -losses.reduce((a, t) => a + t.netR, 0);
  let streak = 0;
  let worst = 0;
  for (const t of [...trades].sort((a, b) => (a.exitBar < b.exitBar ? -1 : a.exitBar > b.exitBar ? 1 : 0))) {
    if (t.netR <= 0) { streak++; worst = Math.max(worst, streak); } else streak = 0;
  }
  return {
    n,
    months: M.length,
    winRatePct: r2((100 * wins.length) / n),
    grossWinRatePct: r2((100 * trades.filter((t) => t.grossR > 0).length) / n),
    avgWinR: r2(avg(wins.map((t) => t.netR))),
    avgLossR: r2(avg(losses.map((t) => t.netR))),
    expectancyGrossR: r3(avg(trades.map((t) => t.grossR))),
    expectancyR: r3(mean),
    ci95R: [r3(means[Math.floor(0.025 * BOOT)]), r3(means[Math.floor(0.975 * BOOT)])],
    tStat: se > 0 ? r2(mean / se) : null,
    profitFactor: sumL > 0 ? r2(sumW / sumL) : null,
    avgCostR: r3(avg(trades.map((t) => t.costR))),
    avgSwapR: r3(avg(trades.map((t) => t.swapR))),
    avgHours: r2(avg(trades.map((t) => t.hours))),
    worstLosingStreak: worst,
  };
}

export function verdictOf(s) {
  if (!s || !s.n) return 'no trades';
  if (s.n < 100) return 'too few trades to judge';
  // A report tests many rules, so an interval that only just clears zero can be luck.
  if (s.ci95R[0] > 0 && s.ci95R[0] < 0.01) return `barely above zero after costs (95% interval starts at +${s.ci95R[0].toFixed(3)}R, which can be luck)`;
  if (s.ci95R[0] > 0) return 'positive after costs (95% interval above zero)';
  if (s.ci95R[1] < 0) return 'negative after costs (95% interval below zero)';
  return 'not distinguishable from zero after costs';
}

const lite = (s) => (s.n ? { n: s.n, winRatePct: s.winRatePct, expectancyR: s.expectancyR, ci95R: s.ci95R } : { n: 0 });

function strategyBlock(ts, mid, codes) {
  const all = summarize(ts);
  return {
    all: { ...all, verdict: verdictOf(all) },
    longs: summarize(ts.filter((t) => t.dir === 1)),
    shorts: summarize(ts.filter((t) => t.dir === -1)),
    firstHalf: summarize(ts.filter((t) => t.entryDate < mid)),
    secondHalf: summarize(ts.filter((t) => t.entryDate >= mid)),
    scoreAtLeast65: summarize(ts.filter((t) => t.score >= CFG.goScore)),
    scoreBelow65: summarize(ts.filter((t) => t.score < CFG.goScore)),
    byInstrument: Object.fromEntries(codes.map((c) => [c, lite(summarize(ts.filter((t) => t.symbol === c)))])),
  };
}

const BUCKETS = E.SCORE_BANDS.map(([lo, hi]) => [lo, hi + 1, E.scoreBand(lo)]);
const buckets = (arr) => BUCKETS.map(([lo, hi, label]) => ({ bucket: label, ...summarize(arr.filter((t) => t.score >= lo && t.score < hi)) }));

/** Share of signals whose smallest position fits the risk budget, by account size. */
function smallAccount(trades, codes) {
  const budget = (bal) => bal * (CFG.riskPerTradePct / 100) * (1 + CFG.riskTolerancePct / 100);
  const table = (ts) => Object.fromEntries(codes.map((c) => {
    const mine = ts.filter((t) => t.symbol === c && isNum(t.minLotRiskUsd));
    const takeable = {};
    for (const a of ACCOUNTS) takeable[a] = mine.length ? r2((100 * mine.filter((t) => t.minLotRiskUsd <= budget(a)).length) / mine.length) : null;
    return [c, {
      signals: mine.length,
      medianMinLotRiskUsd: r2(median(mine.map((t) => t.minLotRiskUsd))),
      medianMinLotMarginUsd: r2(median(mine.map((t) => t.minLotMarginUsd))),
      takeablePct: takeable,
    }];
  }));
  return {
    riskPerTradePct: CFG.riskPerTradePct,
    tolerancePct: CFG.riskTolerancePct,
    accounts: ACCOUNTS,
    swing: table(trades.filter((t) => SIGNAL_SWING.has(t.strategy))),
    intraday: table(trades.filter((t) => SIGNAL_INTRA.has(t.strategy))),
  };
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

/** Run every test on prepared instruments. Pure: no network, no files. */
export function analyse(insts, ctx, { part = 'all' } = {}) {
  const codes = insts.map((x) => x.spec.code);
  const swing = [];
  const intra = [];
  for (const x of insts) {
    x.slots = sessionSlots(x);
    const seed = seedFor(x.spec.code);
    if (part !== 'intraday') swing.push(...swingForInstrument(x, ctx, mulberry32(seed)));
    if (part !== 'swing') intra.push(...intradayForInstrument(x, ctx, mulberry32(seed + 1)));
  }
  const res = { swing: null, intraday: null, targets: null, smallAccount: null };
  if (swing.length) {
    const dates = swing.map((t) => t.entryDate).sort();
    const mid = dates[Math.floor(dates.length / 2)];
    res.swing = {
      window: { from: dates[0], to: dates[dates.length - 1], splitAt: mid },
      strategies: Object.fromEntries(SWING_IDS.map((id) => [id, strategyBlock(swing.filter((t) => t.strategy === id), mid, codes)])),
      scoreBucketsAnyDay: buckets(swing.filter((t) => t.strategy === 'any_day')),
      scoreBucketsSignalTrades: buckets(swing.filter((t) => SIGNAL_SWING.has(t.strategy))),
    };
  }
  if (intra.length) {
    const dates = intra.map((t) => t.entryDate).sort();
    const mid = dates[Math.floor(dates.length / 2)];
    res.intraday = {
      window: { from: dates[0], to: dates[dates.length - 1], splitAt: mid, sessions: new Set(dates).size },
      strategies: Object.fromEntries(INTRA_IDS.map((id) => [id, strategyBlock(intra.filter((t) => t.strategy === id), mid, codes)])),
      scoreBucketsRandom: buckets(intra.filter((t) => t.strategy === 'random_session')),
      scoreBucketsSignalTrades: buckets(intra.filter((t) => SIGNAL_INTRA.has(t.strategy))),
    };
  }
  if (part === 'all') res.targets = targetSweep(insts, ctx);
  res.smallAccount = smallAccount([...swing, ...intra], codes);
  return { res, trades: { swing, intraday: intra } };
}

function assumptions(insts) {
  const r = E.POLICY_RATES;
  return {
    spreads: Object.fromEntries(insts.map((x) => [x.spec.code, E.fmtDistance(x.spec, x.spec.spread)])),
    slippage: 'half a spread on every stop exit; a gap through the stop fills at the opening price; targets fill at the target, never better',
    swap: `estimated from policy rates (USD ${r.USD}%, EUR ${r.EUR}%, GBP ${r.GBP}%, JPY ${r.JPY}%; gold and silver ${r.XAU}%, oil and US30 ${r.WTI}%) minus a ${CFG.swapMarkupPct}% a year broker markup, charged at each 17:00 New York rollover, three times on Wednesdays (Fridays for oil and US30). Swap credits are not counted, as in the live checks`,
    commission: 'none (standard accounts build it into the spread)',
    blocked: `trades whose spread is ${CFG.spreadBlockPctOfStop}% or more of the stop distance are skipped, because the live check blocks them (in practice, London breakouts after a very narrow Asian range)`,
    swingEntry: 'the open of the 19:00 New York hourly bar after the signal close, once the rollover hours are over',
    intradayExit: 'the close of the 15:00 New York hourly bar (16:00), before the rollover',
    biases: [
      'The window is short: about two years of trades after a 220-day warm-up. It covers one interest-rate cycle and a long gold rally, and a short window can flatter or hide an edge.',
      'Gold, silver, oil and US30 are front-month futures. Contract rolls (gold every two months, oil every month, US30 every three) show up as small price jumps, and futures prices differ from broker CFD prices.',
      'The US30 spread is an estimate for a standard account.',
      "Swap uses today's policy rates for the whole period. Real swap rates moved with interest rates and differ by broker.",
      'Spreads widen around news, at the daily rollover and on holidays. The test charges the normal spread throughout, so real costs are somewhat higher (it does avoid entering during the rollover).',
      'Fills are at hourly opening prices, the target or the stop. Real fills vary, especially in fast markets.',
      'The intraday score is an approximation: it uses hourly bars where the live check uses 15-minute bars, and it leaves out the dollar index\'s move on the day.',
      "Yahoo's prices come from data vendors and differ slightly from any broker's quotes.",
    ],
  };
}

export async function run({ part = 'all', symbols, out, json = false, home = HOME, client, log = (m) => process.stderr.write(`${m}\n`) } = {}) {
  const started = Date.now();
  const codes = symbols
    ? [...new Set(String(symbols).split(',').map((s) => E.instrumentCode(s.trim())).filter(Boolean))]
    : [...E.DEFAULT_WATCHLIST];
  if (!codes.length) throw new Error('No known instruments in --symbols. Use codes like XAUUSD,EURUSD,USOIL.');
  if (!['all', 'swing', 'intraday'].includes(part)) throw new Error('--part must be all, swing or intraday');
  const c = client || E.createDataClient({
    cache: fileCache(join(home, 'cache')),
    ttlOverrideMs: 12 * 3600e3, // hourly history barely changes within a day
    timeoutMs: 45000, // about 1.5 MB per instrument
    log: (m) => log(`  [data] ${m}`),
  });
  log(`Backtest: ${codes.join(', ')}. Hourly prices from Yahoo (${RANGE}); the first run downloads about 1.5 MB per instrument, reruns within 12 hours use the cache.`);

  const specs = codes.map((code) => E.resolveInstrument(code, CFG));
  const need = [...codes];
  if (specs.some((s) => s.quote === 'JPY' || (s.driver && s.driver.symbol === 'USDJPY')) && !need.includes('USDJPY')) need.push('USDJPY');
  const failed = [];
  const insts = [];
  const data = [];
  let usdjpy = null;
  for (const code of need) {
    try {
      const spec = E.resolveInstrument(code, CFG);
      const raw = await c.candles(spec, { interval: '1h', range: RANGE });
      const x = prepareInstrument(spec, raw.bars);
      if (x.n <= WARMUP + 20) throw new Error(`only ${x.n} trading days of history`);
      if (code === 'USDJPY') usdjpy = x;
      if (codes.includes(code)) {
        insts.push(x);
        data.push({ code, yahoo: spec.yahoo, proxy: spec.proxy || null, firstDay: x.d.date[0], lastDay: x.d.date[x.n - 1], days: x.n, hourlyBars: x.hours.length, swingTestFrom: x.d.date[WARMUP] });
      }
      log(`  ${code.padEnd(7)} ${x.n} trading days, ${x.d.date[0]} to ${x.d.date[x.n - 1]}`);
    } catch (e) {
      failed.push(`${code}: ${e.message}`);
      log(`  ${code.padEnd(7)} skipped: ${e.message}`);
    }
  }
  if (!insts.length) throw new Error(`No data. ${failed.join('; ')}`);
  let dxyBars = null;
  try {
    dxyBars = (await c.candles(E.MARKET_SYMBOLS.DXY.yahoo, { interval: '1d', range: '5y' })).bars;
  } catch (e) {
    failed.push(`Dollar index: ${e.message} (scores run without the dollar backdrop)`);
  }
  const ctx = makeContext(dxyBars, usdjpy);
  log('  simulating trades hour by hour...');
  const { res: body, trades } = analyse(insts, ctx, { part });
  const res = {
    generatedAt: new Date().toISOString(),
    engineVersion: E.ENGINE_VERSION,
    rulesAsOf: E.RULES_AS_OF,
    data: { source: 'Yahoo Finance hourly bars, grouped into trading days ending 17:00 New York', range: RANGE, instruments: data },
    failed,
    assumptions: assumptions(insts),
    ...body,
    runtimeSec: Math.round((Date.now() - started) / 1000),
  };

  const dir = resolve(out || join(home, 'backtests'));
  mkdirSync(dir, { recursive: true });
  const stamp = res.generatedAt.slice(0, 10);
  writeFileSync(join(dir, `backtest-${stamp}.json`), `${JSON.stringify(res, null, 2)}\n`);
  writeFileSync(join(dir, `trades-${stamp}.json.gz`), gzipSync(JSON.stringify({ generatedAt: res.generatedAt, swing: trades.swing.map(slim), intraday: trades.intraday.map(slim) })));
  const md = toMarkdown(res);
  writeFileSync(join(dir, `backtest-${stamp}.md`), md);
  process.stdout.write(json ? `${JSON.stringify(res, null, 2)}\n` : `${md}\nSaved to ${dir}\n`);
  return res;
}

/** A trade for the saved list: rounded, without internal fields. */
function slim(t) {
  const o = {};
  for (const [k, v] of Object.entries(t)) {
    if (k.startsWith('_')) continue;
    o[k] = typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e5) / 1e5 : v;
  }
  return o;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

// A half rounds down, so a number that was already rounded once never looks better than it was.
const fmt = (x, d = 2) => {
  if (x == null || !isNum(x)) return '-';
  const v = Math.ceil(x * 10 ** d - 0.5 - 1e-9) / 10 ** d;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;
};
const HEAD = '| Test | Trades | Win rate | Avg win / loss (R) | Before costs (R) | After costs (R) | 95% interval (R) | Profit factor |\n|---|---|---|---|---|---|---|---|';

function row(label, s) {
  if (!s || !s.n) return `| ${label} | 0 | - | - | - | - | - | - |`;
  return `| ${label} | ${s.n.toLocaleString('en-US')} | ${s.winRatePct.toFixed(1)}% | ${fmt(s.avgWinR)} / ${fmt(s.avgLossR)} | ${fmt(s.expectancyGrossR)} | **${fmt(s.expectancyR)}** | ${fmt(s.ci95R[0])} to ${fmt(s.ci95R[1])} | ${s.profitFactor ?? '-'} |`;
}

function instrumentTable(L, strategies, ids, codes) {
  L.push(`| Rule | ${codes.join(' | ')} |`);
  L.push(`|---|${codes.map(() => '---').join('|')}|`);
  for (const id of ids) {
    const s = strategies[id];
    if (!s) continue;
    L.push(`| ${NAMES[id]} | ${codes.map((c) => { const b = s.byInstrument[c]; return b && b.n ? `${fmt(b.expectancyR)} (${b.n})` : '-'; }).join(' | ')} |`);
  }
}

export function toMarkdown(res) {
  const L = [];
  const codes = res.data.instruments.map((x) => x.code);
  const first = res.data.instruments.map((x) => x.firstDay).sort()[0];
  const last = res.data.instruments.map((x) => x.lastDay).sort().slice(-1)[0];
  L.push(`# Trade Guard FX backtest (${res.generatedAt.slice(0, 10)})`);
  L.push('');
  L.push(`${codes.join(', ')}: Yahoo hourly prices from ${first} to ${last}, grouped into trading days that end at 17:00 New York, as on MetaTrader. Every trade is walked hour by hour.`);
  L.push('');
  L.push('R is what you lose at the stop with the spread included, which is how Trade Guard sizes a trade. An expectancy of +0.10R means you make 10% of your risk per trade on average, and −0.10R means you lose it. The 95% intervals come from a bootstrap that resamples whole calendar months, because trades in the same month, and pairs that share the dollar, move together.');
  L.push('');
  if (res.swing) {
    const S = res.swing;
    L.push(`## Swing trades: daily signals, entries from ${S.window.from} to ${S.window.to}`);
    L.push('');
    L.push(HEAD);
    for (const id of SWING_IDS) if (S.strategies[id]) L.push(row(NAMES[id], S.strategies[id].all));
    L.push('');
    L.push(`Verdicts: ${SWING_IDS.filter((id) => S.strategies[id]).map((id) => `${NAMES[id]}: ${S.strategies[id].all.verdict}`).join('; ')}.`);
    L.push('');
    L.push('### Longs and shorts');
    L.push('');
    L.push(HEAD);
    for (const id of SWING_IDS) if (S.strategies[id]) { L.push(row(`${NAMES[id]}, longs`, S.strategies[id].longs)); L.push(row(`${NAMES[id]}, shorts`, S.strategies[id].shorts)); }
    L.push('');
    L.push('### By instrument: expectancy after costs in R (trades)');
    L.push('');
    instrumentTable(L, S.strategies, SWING_IDS, codes);
    L.push('');
    L.push(`### Stability: first half vs second half (split at ${S.window.splitAt})`);
    L.push('');
    L.push(HEAD);
    for (const id of SWING_IDS) if (S.strategies[id]) { L.push(row(`${NAMES[id]}, first half`, S.strategies[id].firstHalf)); L.push(row(`${NAMES[id]}, second half`, S.strategies[id].secondHalf)); }
    L.push('');
    L.push('### Does the setup score separate trades? Every day, both directions, same exits');
    L.push('');
    L.push(HEAD);
    for (const b of S.scoreBucketsAnyDay) L.push(row(`Score ${b.bucket}`, b));
    L.push('');
    L.push('### The same question on the signal trades (pullback, breakout, RSI-2)');
    L.push('');
    L.push(HEAD);
    for (const b of S.scoreBucketsSignalTrades) L.push(row(`Score ${b.bucket}`, b));
    L.push('');
    L.push('### Only trades that score 65 or more (the GO bar)');
    L.push('');
    L.push(HEAD);
    for (const id of SWING_IDS) if (S.strategies[id]) { L.push(row(`${NAMES[id]}, score 65+`, S.strategies[id].scoreAtLeast65)); L.push(row(`${NAMES[id]}, score under 65`, S.strategies[id].scoreBelow65)); }
    L.push('');
  }
  if (res.intraday) {
    const T = res.intraday;
    L.push(`## Intraday trades: hourly bars, flat by 16:00 New York, ${T.window.from} to ${T.window.to} (${T.window.sessions} trading days)`);
    L.push('');
    L.push(HEAD);
    for (const id of INTRA_IDS) if (T.strategies[id]) { L.push(row(NAMES[id], T.strategies[id].all)); L.push(row(`${NAMES[id]}, longs`, T.strategies[id].longs)); L.push(row(`${NAMES[id]}, shorts`, T.strategies[id].shorts)); }
    L.push('');
    L.push(`Verdicts: ${INTRA_IDS.filter((id) => T.strategies[id]).map((id) => `${NAMES[id]}: ${T.strategies[id].all.verdict}`).join('; ')}.`);
    L.push('');
    L.push('### By instrument: expectancy after costs in R (trades)');
    L.push('');
    instrumentTable(L, T.strategies, INTRA_IDS, codes);
    L.push('');
    L.push(`### Stability: first half vs second half (split at ${T.window.splitAt})`);
    L.push('');
    L.push(HEAD);
    for (const id of INTRA_IDS) if (T.strategies[id]) { L.push(row(`${NAMES[id]}, first half`, T.strategies[id].firstHalf)); L.push(row(`${NAMES[id]}, second half`, T.strategies[id].secondHalf)); }
    L.push('');
    L.push('### Does the setup score separate trades? Coin flips at 08:00 London (approximate intraday score)');
    L.push('');
    L.push(HEAD);
    for (const b of T.scoreBucketsRandom) L.push(row(`Score ${b.bucket}`, b));
    L.push('');
    L.push('### The same question on the signal trades (London breakout, with the trend)');
    L.push('');
    L.push(HEAD);
    for (const b of T.scoreBucketsSignalTrades) L.push(row(`Score ${b.bucket}`, b));
    L.push('');
  }
  if (res.targets) {
    const G = res.targets;
    L.push('## Win rate vs target: same entries and stop, only the target moves');
    L.push('');
    L.push('| Entries | Target | Trades | Win rate | After costs (R) | 95% interval (R) |');
    L.push('|---|---|---|---|---|---|');
    const block = (label, rows) => { for (const r of rows) L.push(`| ${label} | ${r.targetR}R | ${r.n.toLocaleString('en-US')} | ${r.winRatePct.toFixed(1)}% | ${fmt(r.expectancyR, 3)} | ${fmt(r.ci95R[0], 3)} to ${fmt(r.ci95R[1], 3)} |`); };
    block('Swing, every day, both directions', G.swingAnyDay);
    block('Swing, trend pullback', G.swingPullback);
    block('Intraday, 08:00 London, both directions', G.intradayBoth);
    L.push('');
    L.push('A closer target wins more often and pays less each time; after costs, moving the target does not turn a losing entry into a winning one.');
    L.push('');
  }
  if (res.smallAccount) {
    const A = res.smallAccount;
    const money = (a) => `$${a.toLocaleString('en-US')}`;
    L.push('## What a small account can take');
    L.push('');
    L.push(`At ${A.riskPerTradePct}% risk a trade, and up to ${A.tolerancePct}% over that, as Trade Guard allows, the smallest position (0.01 lot; 0.1 on US30) has to fit within the budget. The table shows the share of each rule's signals that fit, by account size.`);
    L.push('');
    for (const [label, tab] of [['Swing signals (pullback, breakout, RSI-2)', A.swing], ['Intraday signals (London breakout, with the trend)', A.intraday]]) {
      if (!Object.values(tab).some((v) => v.signals)) continue;
      L.push(`| ${label} | Signals | Smallest position risks (median) | ${A.accounts.map(money).join(' | ')} |`);
      L.push(`|---|---|---|${A.accounts.map(() => '---').join('|')}|`);
      for (const [code, v] of Object.entries(tab)) {
        if (!v.signals) continue;
        const risk = v.medianMinLotRiskUsd >= 100 ? money(Math.round(v.medianMinLotRiskUsd)) : `$${v.medianMinLotRiskUsd.toFixed(2)}`;
        L.push(`| ${code} | ${v.signals} | ${risk} | ${A.accounts.map((a) => `${Math.round(v.takeablePct[a])}%`).join(' | ')} |`);
      }
      L.push('');
    }
    const m = Object.entries(A.swing).filter(([, v]) => v.signals).map(([c, v]) => `${c} ${money(Math.round(v.medianMinLotMarginUsd))}`);
    if (m.length) L.push(`Margin for the smallest position at the default ESMA leverage (30:1 currencies, 20:1 gold and US30, 10:1 silver and oil), median: ${m.join(', ')}. Trade Guard keeps a new trade's margin under ${CFG.maxMarginUsePct}% of the balance; higher leverage shrinks margin but not the risk above.`);
    L.push('');
  }
  L.push('## Assumptions and biases');
  L.push('');
  const A = res.assumptions;
  L.push(`- Spread, charged once a round trip: ${Object.entries(A.spreads).map(([k, v]) => `${k} ${v}`).join(', ')}. Commission: ${A.commission}.`);
  L.push(`- Slippage: ${A.slippage}.`);
  L.push(`- Swap: ${A.swap}.`);
  L.push(`- Swing entries: ${A.swingEntry}. Intraday exits: ${A.intradayExit}.`);
  if (A.blocked) L.push(`- Skipped: ${A.blocked}.`);
  for (const b of A.biases) L.push(`- ${b}`);
  if (res.failed.length) L.push(`- Skipped: ${res.failed.join('; ')}`);
  L.push('');
  L.push('Past results do not predict future results. This is a research summary, not investment advice.');
  L.push('');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const { values: v } = parseArgs({
    options: {
      part: { type: 'string', default: 'all' },
      symbols: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (v.help) {
    process.stdout.write('Usage: node backtest.mjs [--part all|swing|intraday] [--symbols XAUUSD,EURUSD] [--out DIR] [--json]\n');
  } else {
    run({ part: v.part, symbols: v.symbols, out: v.out, json: v.json }).catch((e) => {
      process.stderr.write(`Backtest failed: ${e.message}\n`);
      process.exit(1);
    });
  }
}
