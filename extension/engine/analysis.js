// GENERATED COPY of engine/analysis.js - edit engine/ and run `npm run sync`.
// Turns candles into features: trend states, momentum, volatility, levels, the
// trading day's picture (FX day from 17:00 New York, Asian range) and the
// dollar and risk backdrop. Indicator arrays are computed once and read at any
// bar index, so live analysis and backtests share code. Currency data has no
// real volume, so nothing here depends on volume.

import * as I from './indicators.js';
import { zoneOffsetMinutes, fxDate, NY, LONDON } from './clock.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const round = (x, d = 2) => (isNum(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
/** 1st, 2nd, 3rd, 11th, 92nd... */
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

export const TREND_LABELS = { 2: 'strong uptrend', 1: 'uptrend', 0: 'sideways / mixed', '-1': 'downtrend', '-2': 'strong downtrend' };

export function cols(bars) {
  return {
    o: bars.map((b) => b.o), h: bars.map((b) => b.h), l: bars.map((b) => b.l), c: bars.map((b) => b.c),
    date: bars.map((b) => b.date), t: bars.map((b) => b.t),
  };
}

/** Combine four up/down votes into a -2..+2 trend state. */
function trendVote(votes, adxValue) {
  const raw = votes.reduce((a, b) => a + b, 0);
  const max = votes.length;
  let state = 0;
  if (raw === max) state = adxValue >= 20 ? 2 : 1;
  else if (raw === -max) state = adxValue >= 20 ? -2 : -1;
  else if (raw >= 2) state = 1;
  else if (raw <= -2) state = -1;
  return { state, raw, label: TREND_LABELS[state] };
}

// ---------------------------------------------------------------------------
// Daily
// ---------------------------------------------------------------------------

export function dailyIndicators(bars) {
  const s = cols(bars);
  const { adx } = I.adx(s.h, s.l, s.c, 14);
  const st = I.supertrend(s.h, s.l, s.c, 10, 3);
  const atr = I.atr(s.h, s.l, s.c, 14);
  return {
    ...s,
    n: bars.length,
    ema20: I.ema(s.c, 20),
    ema50: I.ema(s.c, 50),
    ema200: I.ema(s.c, 200),
    atr,
    atrPct: atr.map((a, k) => (a / s.c[k]) * 100),
    rsi: I.rsi(s.c, 14),
    rsi2: I.rsi(s.c, 2),
    adx,
    stDir: st.dir,
  };
}

/** Features at daily bar i (use i = n - 1 for "now"). */
export function dailyFeaturesAt(d, i) {
  if (i < 60) return null;
  const close = d.c[i];
  const back = (arr, k) => arr[Math.max(0, i - k)];
  const medium = trendVote([
    close > d.ema20[i] ? 1 : -1,
    d.ema20[i] > d.ema50[i] ? 1 : -1,
    d.ema20[i] > back(d.ema20, 5) ? 1 : -1,
    d.stDir[i] || 0,
  ], d.adx[i]);
  const hasLong = isNum(d.ema200[i]);
  const longTerm = hasLong
    ? trendVote([
      close > d.ema200[i] ? 1 : -1,
      d.ema50[i] > d.ema200[i] ? 1 : -1,
      d.ema200[i] > back(d.ema200, 20) ? 1 : -1,
      close > d.ema50[i] ? 1 : -1,
    ], d.adx[i])
    : trendVote([close > d.ema50[i] ? 1 : -1, d.ema50[i] > back(d.ema50, 10) ? 1 : -1, close > d.ema20[i] ? 1 : -1, d.ema20[i] > d.ema50[i] ? 1 : -1], d.adx[i]);
  const look = Math.min(252, i + 1);
  let hi52 = -Infinity; let lo52 = Infinity;
  const pcts = [];
  for (let k = i - look + 1; k <= i; k++) {
    if (d.h[k] > hi52) hi52 = d.h[k];
    if (d.l[k] < lo52) lo52 = d.l[k];
    if (isNum(d.atrPct[k])) pcts.push(d.atrPct[k]);
  }
  const atrPctile = pcts.length > 20 ? Math.round((pcts.filter((x) => x <= d.atrPct[i]).length / pcts.length) * 100) : null;
  return {
    i,
    date: d.date[i],
    close,
    medium,
    longTerm,
    aboveEma200: hasLong ? close > d.ema200[i] : null,
    ema20: d.ema20[i], ema50: d.ema50[i], ema200: d.ema200[i],
    atr: d.atr[i],
    atrPct: d.atrPct[i],
    atrPctile,
    rsi: d.rsi[i],
    rsi2: d.rsi2[i],
    adx: d.adx[i],
    distEma20Atr: (close - d.ema20[i]) / d.atr[i],
    hi20prev: I.highest(d.h, 20, i - 1),
    lo20prev: I.lowest(d.l, 20, i - 1),
    hi52, lo52,
    pctFromHi52: ((close - hi52) / hi52) * 100,
    pctFromLo52: ((close - lo52) / lo52) * 100,
  };
}

/** Nearest swing support/resistance from daily fractals, clustered by ATR. */
export function swingLevels(d, i, price, lookback = 150) {
  const start = Math.max(0, i - lookback);
  const sp = I.swingPoints(d.h.slice(start, i + 1), d.l.slice(start, i + 1), 2);
  const atr = d.atr[i] || price * 0.01;
  const pts = [...sp.highs.map((p) => p.price), ...sp.lows.map((p) => p.price)].sort((a, b) => a - b);
  const clusters = [];
  for (const p of pts) {
    const c = clusters[clusters.length - 1];
    if (c && p - c.max <= atr * 0.5) { c.max = p; c.sum += p; c.n += 1; }
    else clusters.push({ min: p, max: p, sum: p, n: 1 });
  }
  const levels = clusters.map((c) => ({ price: c.sum / c.n, touches: c.n }));
  const above = levels.filter((l) => l.price > price * 1.0005).sort((a, b) => a.price - b.price);
  const below = levels.filter((l) => l.price < price * 0.9995).sort((a, b) => b.price - a.price);
  return { resistance: above.slice(0, 3), support: below.slice(0, 3) };
}

/** Floor pivots from one day's high, low and close. */
export function pivotsFrom(day) {
  if (!day || !isNum(day.high) || !isNum(day.low) || !isNum(day.close)) return null;
  const p = I.pivots(day.high, day.low, day.close);
  return { ...p, pdh: day.high, pdl: day.low, pdc: day.close, from: day.date, basis: day.basis };
}

// ---------------------------------------------------------------------------
// Intraday
// ---------------------------------------------------------------------------

/**
 * Add New York and London minute-of-day and the FX trading date to intraday
 * bars. Zone offsets are looked up once per hour of data.
 */
export function stampBars(bars) {
  const offCache = new Map();
  const off = (tz, t) => {
    const k = `${tz}|${Math.floor(t / 3600)}`;
    if (!offCache.has(k)) offCache.set(k, zoneOffsetMinutes(tz, t * 1000));
    return offCache.get(k);
  };
  const minOf = (t, o) => ((Math.floor(t / 60) + o) % 1440 + 1440) % 1440;
  return bars.map((b) => {
    const nyOff = off(NY, b.t);
    const ny = minOf(b.t, nyOff);
    // FX date: the New York date seven hours later.
    const fx = new Date((b.t + nyOff * 60 + 7 * 3600) * 1000).toISOString().slice(0, 10);
    return { ...b, ny, ldn: minOf(b.t, off(LONDON, b.t)), fx };
  });
}

/** Aggregate intraday bars into N-minute bars aligned to the clock (UTC). */
export function resampleIntraday(bars, minutes = 15) {
  const out = [];
  let cur = null;
  const size = minutes * 60;
  for (const b of bars) {
    const bucket = Math.floor(b.t / size) * size;
    if (!cur || cur.t !== bucket) {
      if (cur) out.push(cur);
      cur = { ...b, t: bucket };
    } else {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v = (cur.v || 0) + (b.v || 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function intradayIndicators(bars) {
  const s = cols(bars);
  const st = I.supertrend(s.h, s.l, s.c, 10, 3);
  return {
    ...s,
    n: bars.length,
    ema9: I.ema(s.c, 9),
    ema21: I.ema(s.c, 21),
    atr: I.atr(s.h, s.l, s.c, 14),
    rsi: I.rsi(s.c, 14),
    adx: I.adx(s.h, s.l, s.c, 14).adx,
    stDir: st.dir,
  };
}

export function intradayTrendAt(x, i) {
  if (i < 25) return { state: 0, raw: 0, label: 'insufficient data' };
  return trendVote([
    x.c[i] > x.ema21[i] ? 1 : -1,
    x.ema9[i] > x.ema21[i] ? 1 : -1,
    x.ema21[i] > x.ema21[Math.max(0, i - 5)] ? 1 : -1,
    x.stDir[i] || 0,
  ], x.adx[i]);
}

/**
 * The current FX day (from 17:00 New York) and the one before it, from stamped
 * intraday bars: open, high, low, last, and the Asian range (00:00-07:00 London).
 */
export function fxDayPicture(stamped, nowMs = Date.now()) {
  if (!stamped.length) return null;
  const today = fxDate(nowMs);
  const days = [...new Set(stamped.map((b) => b.fx))];
  const todayBars = stamped.filter((b) => b.fx === today);
  // The previous day must be a real trading day, not a few Sunday-evening bars.
  const prevDate = [...days].reverse().find((d) => d < today && stamped.filter((b) => b.fx === d).length >= 24);
  const prevBars = prevDate ? stamped.filter((b) => b.fx === prevDate) : [];
  const span = (arr) => (arr.length ? { open: arr[0].o, high: Math.max(...arr.map((b) => b.h)), low: Math.min(...arr.map((b) => b.l)), close: arr[arr.length - 1].c } : null);
  const t = span(todayBars);
  const asia = todayBars.filter((b) => b.ldn < 7 * 60 || b.ny >= 17 * 60);
  const lastLdn = todayBars.length ? todayBars[todayBars.length - 1].ldn : null;
  const asiaDone = todayBars.some((b) => b.ldn >= 7 * 60 && b.ny < 17 * 60);
  const a = span(asia);
  return {
    date: today,
    isToday: todayBars.length > 0,
    open: t ? t.open : null,
    high: t ? t.high : null,
    low: t ? t.low : null,
    last: t ? t.close : null,
    bars: todayBars.length,
    asiaHigh: a ? a.high : null,
    asiaLow: a ? a.low : null,
    asiaComplete: asiaDone,
    lastLondonMinute: lastLdn,
    prev: prevBars.length ? { ...span(prevBars), date: prevDate, basis: 'FX day ending 17:00 New York' } : null,
  };
}

// ---------------------------------------------------------------------------
// Backdrop: the dollar, the yen and risk appetite
// ---------------------------------------------------------------------------

/** Trend and today's move of a driver series (dollar index, or USDJPY for yen crosses). */
export function driverPicture(series, label) {
  if (!series || series.bars.length < 80) return null;
  const d = dailyIndicators(series.bars);
  const i = d.n - 1;
  const f = dailyFeaturesAt(d, i);
  const price = isNum(series.meta.price) ? series.meta.price : d.c[i];
  // The reference close is the last completed bar before the live one.
  const liveIdx = series.meta.time && series.bars[i].t <= series.meta.time && series.meta.time - series.bars[i].t < 86400 ? i : i + 1;
  const prev = d.c[Math.max(0, liveIdx - 1)];
  const ch = ((price - prev) / prev) * 100;
  const atrPct = f ? f.atrPct : NaN;
  const z = isNum(atrPct) && atrPct > 0 ? ch / atrPct : 0;
  const bias = z >= 1 ? 2 : z >= 0.35 ? 1 : z <= -1 ? -2 : z <= -0.35 ? -1 : 0;
  return {
    label,
    price: round(price, 3),
    changePct: round(ch),
    trend: f ? f.medium : { state: 0, label: 'unknown' },
    longTerm: f ? f.longTerm : null,
    rsi: f ? round(f.rsi, 0) : null,
    bias,
    biasLabel: { 2: 'strongly up today', 1: 'up today', 0: 'flat today', '-1': 'down today', '-2': 'strongly down today' }[bias],
  };
}

/** US VIX: annualised over trading days, so a 1-sigma daily S&P move is about VIX / sqrt(252). */
export function vixPicture(vixDaily, liveLevel) {
  const closes = vixDaily.c.filter(isNum);
  const level = isNum(liveLevel) ? liveLevel : closes[closes.length - 1];
  const yr = closes.slice(-252);
  const below = yr.filter((v) => v <= level).length;
  const percentile = yr.length ? Math.round((below / yr.length) * 100) : null;
  const prev = closes.length > 1 ? closes[closes.length - 2] : NaN;
  const changePct = isNum(prev) ? ((level - prev) / prev) * 100 : NaN;
  let label = 'normal';
  if (percentile >= 90 || level >= 25) label = 'high';
  else if (percentile >= 75 || level >= 20) label = 'elevated';
  else if (percentile <= 20) label = 'calm';
  return {
    level: round(level),
    percentile1y: percentile,
    changePct: round(changePct),
    spike: changePct >= 15,
    label,
    expectedDailyMovePct: round(level / Math.sqrt(252)),
  };
}

/**
 * Session quality for an intraday trade, 0-10, by instrument and phase.
 * Liquidity and follow-through are best when London and New York overlap.
 */
export function sessionQuality(spec, phase) {
  const jpy = spec.base === 'JPY' || spec.quote === 'JPY';
  const oil = spec.code === 'USOIL';
  // Indices follow the New York stock market (09:30-16:00).
  const table = spec.kind === 'index'
    ? { overlap: 10, newyork: 9, london: 5, late: 4, asia: 2, rollover: 0, closed: 0 }
    : oil
    ? { overlap: 10, newyork: 10, london: 6, late: 4, asia: 2, rollover: 0, closed: 0 }
    : { overlap: 10, london: 8, newyork: 7, late: 3, asia: jpy ? 7 : 3, rollover: 0, closed: 0 };
  return table[phase] ?? 5;
}

/** Swing timing: calm or normal volatility scores best; a volatility spike scores worst. */
export function volatilityQuality(atrPctile) {
  if (!isNum(atrPctile)) return 5;
  if (atrPctile > 90) return 2;
  if (atrPctile > 80) return 6;
  if (atrPctile < 20) return 8;
  return 10;
}

/** Short descriptive tags for what the chart looks like right now. */
export function setupTags(f, day, spec) {
  const tags = [];
  if (!f) return tags;
  if (f.medium.state >= 1 && Math.abs(f.distEma20Atr) <= 1 && f.rsi >= 38 && f.rsi <= 58) tags.push('pullback in uptrend');
  if (f.medium.state <= -1 && Math.abs(f.distEma20Atr) <= 1 && f.rsi >= 42 && f.rsi <= 62) tags.push('pullback in downtrend');
  if (f.close > f.hi20prev) tags.push('above the 20-day high');
  if (f.close < f.lo20prev) tags.push('below the 20-day low');
  if (f.distEma20Atr >= 2.5) tags.push('stretched above EMA20');
  if (f.distEma20Atr <= -2.5) tags.push('stretched below EMA20');
  if (f.pctFromHi52 >= -2) tags.push('near 52-week high');
  if (f.pctFromLo52 <= 2) tags.push('near 52-week low');
  if (f.adx < 18) tags.push('weak trend / range');
  if (isNum(f.atrPctile) && f.atrPctile >= 90) tags.push('volatility spike');
  if (day && day.isToday && isNum(day.last)) {
    if (day.asiaComplete && isNum(day.asiaHigh)) {
      if (day.last > day.asiaHigh) tags.push('above the Asian range');
      else if (day.last < day.asiaLow) tags.push('below the Asian range');
      else tags.push('inside the Asian range');
    }
    if (day.prev) {
      if (day.last > day.prev.high) tags.push("above yesterday's high");
      if (day.last < day.prev.low) tags.push("below yesterday's low");
    }
    if (isNum(day.open)) tags.push(day.last >= day.open ? 'above the day open' : 'below the day open');
  }
  if (spec && spec.kind === 'fx' && day && day.isToday && isNum(day.high) && isNum(f.atr) && day.high - day.low >= f.atr * 1.2) tags.push("today's range already above average");
  return tags;
}

export { round, isNum, ordinal };
