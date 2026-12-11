// GENERATED COPY of engine/gate.js - edit engine/ and run `npm run sync`.
// The pre-trade gate. gatherContext() fetches data; buildSnapshot() turns it
// into features; evaluateTrade() applies the rules and returns one verdict:
//
//   STOP      discipline breaker tripped: no new trades for now
//   NO_TRADE  this trade breaks a hard rule, or the setup is low quality
//   WAIT      not yet: market closed, rollover, news, cooldown, price not at your entry or
//             stretched, or a stop hunt that no closed 1-hour candle has confirmed
//   CAUTION   allowed, but the score is below your GO bar, the trade goes against the main
//             trend, a level is in the way, or there are several warnings: half size suggested
//   GO        every check passed and the setup scores well
//
// The verdict applies the user's own rules to live data. It is not advice.

import { resolveInstrument, fmtDistance, fmtPrice, exposures, SPECS_AS_OF, MARKET_SYMBOLS } from './instruments.js';
import {
  marketState, fxDate, fxDayStart, zoned, zonedEpoch, NY, toMinutes, localStamp, userZone, shortDate, addDays,
  tradingPhase, PHASE_LABELS, rolloversAfter, HOLIDAYS_COMPLETE_THROUGH, nextSessionEdge, fullHourAfter,
} from './clock.js';
import { eventsBetween, impactFor, liveCoverage, groupEvents, CENTRAL_BANKS_THROUGH } from './calendar.js';
import {
  dailyIndicators, dailyFeaturesAt, stampBars, resampleIntraday, intradayIndicators, intradayTrendAt,
  fxDayPicture, swingLevels, pivotsFrom, driverPicture, vixPicture, sessionQuality, volatilityQuality,
  setupTags, cols, round, isNum, ordinal,
} from './analysis.js';
import { conversion, tradeCosts, fmtMoney } from './costs.js';
import { positionLots, rewardRisk, riskForLots, marginPerLot } from './risk.js';
import { circuitBreaker, isOpen, tradeRisk } from './discipline.js';
import { resolveConfig, normalizePlan } from './config.js';
import { completedHours, sweepState } from './sweep.js';
import { trackRecordFor } from './track-record.js';

export const RULES_AS_OF = SPECS_AS_OF;

/**
 * The rules added in version 1.1, always on. Only the replay test (scripts/replay.mjs)
 * switches them off, to measure each one on its own. They are not settings.
 *   trend:   against the main trend is CAUTION at best; with the dollar or yen against it too, NO TRADE
 *   stretch: 3 ATR from the 15-minute average is WAIT; no momentum points past RSI 75/25; a level under 1R away is CAUTION at best
 *   news:    after high-impact news, entries wait for one full 1-hour candle
 */
export const RULES = Object.freeze({ trend: true, stretch: true, news: true });

export const VERDICTS = {
  STOP: { label: 'STOP', title: 'Stop: no new trades', rank: 5 },
  NO_TRADE: { label: 'NO TRADE', title: 'Do not take this trade', rank: 4 },
  WAIT: { label: 'WAIT', title: 'Not yet', rank: 3 },
  CAUTION: { label: 'CAUTION', title: 'Allowed, at reduced size', rank: 2 },
  GO: { label: 'GO', title: 'Checklist passed', rank: 1 },
};

const stepFloor = (x, step) => Number((Math.floor(x / step + 1e-9) * step).toFixed(Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))));

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/** USD -> currency rate that an instrument's own price gives (EURUSD gives EUR, USDJPY gives JPY). */
function rateFromInstrument(spec, series, c) {
  const p = series && (isNum(series.meta.price) ? series.meta.price : series.bars.length ? series.bars[series.bars.length - 1].c : NaN);
  if (!isNum(p)) return null;
  if (spec.base === 'USD' && spec.quote === c) return p;
  if (spec.quote === 'USD' && spec.base === c) return 1 / p;
  return null;
}

const lastPrice = (s) => (s ? (isNum(s.meta.price) ? s.meta.price : s.bars.length ? s.bars[s.bars.length - 1].c : NaN) : NaN);

export async function gatherContext(client, rawPlan, nowMs = Date.now(), userConfig = {}, { withCalendar = true } = {}) {
  const plan = normalizePlan(rawPlan);
  const cfg = resolveConfig(userConfig);
  const spec = resolveInstrument(plan.symbol, cfg);
  const intraday = plan.horizon === 'intraday';
  const errors = [];
  const get = async (label, fn) => {
    try { return await fn(); } catch (e) { errors.push(`${label}: ${e.message}`); return null; }
  };
  // Sequential on purpose: the client paces requests and later calls hit the cache.
  const daily = await get(`${spec.code} daily`, () => client.dailyBars(spec));
  const intra = intraday || plan.setup === 'sweep' ? await get(`${spec.code} 5-min`, () => client.candles(spec, { interval: '5m', range: '5d' })) : null;
  let driver = null;
  if (spec.driver) {
    // The dollar index has real daily closes on Yahoo; USDJPY's are rebuilt from hourly bars.
    driver = spec.driver.symbol === 'DXY'
      ? await get('Dollar index', () => client.candles(MARKET_SYMBOLS.DXY.yahoo, { interval: '1d', range: '1y' }))
      : await get('USDJPY', () => client.dailyBars('JPY=X'));
  }
  const vix = await get('VIX', () => client.candles(MARKET_SYMBOLS.VIX.yahoo, { interval: '1d', range: '1y' }));
  const usdTo = {};
  for (const c of [...new Set([spec.quote, cfg.accountCurrency])].filter((x) => x !== 'USD')) {
    const own = rateFromInstrument(spec, daily, c);
    if (own) { usdTo[c] = own; continue; }
    if (c === 'JPY' && driver && spec.driver.symbol === 'USDJPY') { usdTo.JPY = lastPrice(driver); continue; }
    const r = await get(`${c} exchange rate`, () => client.candles(`${c}=X`, { interval: '1d', range: '5d' }));
    if (r) usdTo[c] = lastPrice(r);
  }
  const calendar = withCalendar ? await get('economic calendar', () => client.calendar()) : null;
  return { plan, cfg, spec, nowMs, daily, intra, driver, vix, usdTo, calendar, errors };
}

// ---------------------------------------------------------------------------
// Snapshot: everything the rules need, as plain numbers
// ---------------------------------------------------------------------------

export function buildSnapshot(ctx) {
  const { plan, spec, nowMs } = ctx;
  const snap = { spec, horizon: plan.horizon, nowMs, dataErrors: [...ctx.errors], usdTo: { ...ctx.usdTo } };
  if (!ctx.daily || ctx.daily.bars.length < 80) {
    snap.dataErrors.push(`Not enough daily history for ${spec.code}`);
    return snap;
  }
  const d = dailyIndicators(ctx.daily.bars);
  const i = d.n - 1;
  const meta = ctx.daily.meta;
  // Daily bars are trading days ending 17:00 New York, dated like fxDate().
  const lastIsToday = d.date[i] >= fxDate(nowMs);
  const completed = lastIsToday ? i - 1 : i;
  const f = dailyFeaturesAt(d, i);
  const price = isNum(meta.price) ? meta.price : d.c[i];
  snap.price = price;
  snap.name = spec.name;
  snap.dataTime = meta.time ? meta.time * 1000 : null;
  // Change since the last completed day (on a weekend: the last session's change).
  snap.prevClose = d.c[lastIsToday || !marketState(nowMs, spec).open ? Math.max(0, i - 1) : i];
  snap.dayChangePct = round(((price - snap.prevClose) / snap.prevClose) * 100);
  snap.daily = f;
  snap.swing = swingLevels(d, i, price);
  snap.dailyPrev = { high: d.h[completed], low: d.l[completed], close: d.c[completed], date: d.date[completed], basis: 'previous daily bar' };

  if (ctx.intra && ctx.intra.bars.length > 30) {
    const st = stampBars(ctx.intra.bars);
    snap.day = fxDayPicture(st, nowMs);
    const m15 = intradayIndicators(resampleIntraday(st, 15));
    const k = m15.n - 1;
    snap.m15 = { trend: intradayTrendAt(m15, k), rsi: m15.rsi[k], atr: m15.atr[k], ema21: m15.ema21[k] };
    const hours = resampleIntraday(st, 60);
    const h1 = intradayIndicators(hours);
    snap.h1 = { trend: intradayTrendAt(h1, h1.n - 1), atr: h1.atr[h1.n - 1] };
    // For stop hunts: the 1-hour candles with their ATR, and how far the data reaches.
    snap.hours = { bars: hours, atr: h1.atr, time: ctx.intra.meta.time ? ctx.intra.meta.time * 1000 : nowMs };
    const m5 = intradayIndicators(st);
    snap.m5 = { trend: intradayTrendAt(m5, m5.n - 1), atr: m5.atr[m5.n - 1] };
  }
  snap.pivots = pivotsFrom(snap.day && snap.day.prev ? snap.day.prev : snap.dailyPrev);

  if (ctx.driver) {
    const dp = driverPicture(ctx.driver, spec.driver.symbol === 'DXY' ? 'Dollar index (DXY)' : 'USDJPY (yen)');
    if (dp) snap.driver = { ...dp, sign: spec.driver.sign, symbol: spec.driver.symbol };
  }
  if (ctx.vix && ctx.vix.bars.length) snap.vix = vixPicture(cols(ctx.vix.bars), ctx.vix.meta.price);

  // Chart price minus broker price. Known when the user gives their platform's
  // price; assumed zero for currencies (Yahoo's quotes are spot); unknown for
  // futures proxies.
  if (isNum(plan.brokerPrice)) snap.basis = price - plan.brokerPrice;
  else snap.basis = spec.proxy ? null : 0;
  snap.tags = setupTags(f, snap.day, spec);
  return snap;
}

// ---------------------------------------------------------------------------
// Setup score (0-100). Shared with the backtester.
// ---------------------------------------------------------------------------

/**
 * f = { horizon, dir, htf:{state,label}, ttf:{state,label}, driverState|null,
 *       driverToday|null, driverLabel, rsi, timing (0-10), timingLabel,
 *       dayOpenSide|null, stretchAtr, roomR, rrNet, stopAtr, spreadShare }
 */
export function scoreSetup(f, rules = RULES) {
  const comps = [];
  const intraday = f.horizon === 'intraday';
  const add = (key, label, pts, max, detail) => comps.push({ key, label, pts: Math.max(0, Math.round(pts)), max, detail });
  const dir = f.dir;

  add('htf', intraday ? 'Daily trend' : 'Long-term trend', { 2: 20, 1: 15, 0: 8, '-1': 2, '-2': 0 }[dir * f.htf.state], 20, f.htf.label);
  add('ttf', intraday ? '15-min trend' : 'Daily trend', { 2: 20, 1: 15, 0: 7, '-1': 2, '-2': 0 }[dir * f.ttf.state], 20, f.ttf.label);

  const yen = String(f.driverLabel || '').startsWith('USDJPY');
  if (f.driverState == null) add('driver', 'Dollar backdrop', 7, 15, 'no single driver');
  else {
    let m = dir * f.driverState;
    if (intraday && f.driverToday != null) m = 0.4 * m + 0.6 * dir * f.driverToday;
    add('driver', yen ? 'Yen backdrop' : 'Dollar backdrop', m >= 1.5 ? 15 : m >= 0.5 ? 11 : m > -0.5 ? 7 : m > -1.5 ? 2 : 0, 15,
      m >= 0.5 ? 'with you' : m > -0.5 ? 'neutral' : 'against you');
  }

  const r = isNum(f.rsi) ? (dir === 1 ? f.rsi : 100 - f.rsi) : NaN;
  let mPts = 5;
  if (isNum(r)) mPts = r >= 50 && r <= 70 ? 10 : r > 70 && r <= 78 ? 6 : r >= 40 && r < 50 ? 5 : r > 78 ? 2 : 0;
  if (rules.stretch && r > 75) mPts = 0; // above 75 for a buy, below 25 for a sell: the move is late, no credit
  add('momentum', 'Momentum (RSI)', mPts, 10, isNum(f.rsi) ? `RSI ${f.rsi.toFixed(0)}` : 'n/a');

  add('timing', intraday ? 'Session' : 'Volatility', isNum(f.timing) ? f.timing : 5, 10, f.timingLabel || '');

  let lPts = 0;
  const bits = [];
  if (intraday) {
    if (f.dayOpenSide == null) { lPts += 2; bits.push('day open n/a'); } else if (f.dayOpenSide === dir) { lPts += 5; bits.push(dir === 1 ? 'above the day open' : 'below the day open'); } else bits.push(dir === 1 ? 'below the day open' : 'above the day open');
  } else {
    const x = dir * (f.stretchAtr ?? 0);
    if (x >= -0.5 && x <= 2.5) { lPts += 5; bits.push('near trend support'); } else bits.push(x > 2.5 ? 'stretched' : 'below trend');
  }
  if (!isNum(f.roomR)) { lPts += 2; } else if (f.roomR >= 1) { lPts += 5; bits.push('room to target'); } else bits.push(`level ${f.roomR.toFixed(1)}R away`);
  add('location', 'Location', lPts, 10, bits.join(', '));

  let pPts = 0;
  if (isNum(f.rrNet)) pPts += f.rrNet >= 2.5 ? 9 : f.rrNet >= 2 ? 7 : f.rrNet >= 1.5 ? 5 : f.rrNet >= 1.2 ? 2 : 0;
  if (!isNum(f.stopAtr)) pPts += 2; else if (f.stopAtr >= 0.5 && f.stopAtr <= 3) pPts += 4;
  if (!isNum(f.spreadShare)) pPts += 1; else if (f.spreadShare < 10) pPts += 2; else if (f.spreadShare < 20) pPts += 1;
  add('plan', 'Plan quality', pPts, 15, `R:R ${isNum(f.rrNet) ? f.rrNet.toFixed(2) : 'n/a'}${isNum(f.stopAtr) ? `, stop ${f.stopAtr.toFixed(1)} ATR` : ''}${isNum(f.spreadShare) ? `, spread ${f.spreadShare.toFixed(0)}% of stop` : ''}`);

  const score = comps.reduce((a, c) => a + c.pts, 0);
  const grade = score >= 75 ? 'A' : score >= 60 ? 'B' : score >= 45 ? 'C' : 'D';
  return { score, grade, components: comps };
}

const TIMING_LABELS = (q) => (q >= 10 ? 'best liquidity' : q >= 7 ? 'good liquidity' : q >= 4 ? 'thinner' : 'thin');
const VOL_LABELS = (p) => (!isNum(p) ? 'n/a' : p > 90 ? `volatility spike (${p}th pct)` : p > 80 ? `high volatility (${p}th pct)` : p < 20 ? `quiet (${p}th pct)` : `normal (${p}th pct)`);

/** Score inputs from a live snapshot (plan-dependent parts passed in `extra`). */
export function featuresFromSnapshot(snap, plan, extra = {}) {
  const intraday = plan.horizon === 'intraday';
  const m15 = intraday && snap.m15 ? snap.m15 : null;
  const drv = snap.driver;
  const phase = extra.phase ?? tradingPhase(snap.nowMs ?? Date.now());
  const q = intraday ? sessionQuality(snap.spec, phase) : volatilityQuality(snap.daily.atrPctile);
  return {
    horizon: plan.horizon,
    dir: plan.direction,
    htf: intraday ? snap.daily.medium : snap.daily.longTerm,
    ttf: m15 ? m15.trend : snap.daily.medium,
    driverState: drv ? drv.sign * drv.trend.state : null,
    driverToday: intraday && drv ? drv.sign * drv.bias : null,
    driverLabel: drv ? drv.label : null,
    rsi: m15 ? m15.rsi : snap.daily.rsi,
    timing: q,
    timingLabel: intraday ? `${PHASE_LABELS[phase] || phase}, ${TIMING_LABELS(q)}` : VOL_LABELS(snap.daily.atrPctile),
    dayOpenSide: intraday && snap.day && snap.day.isToday && isNum(snap.day.open) ? (snap.price >= snap.day.open ? 1 : -1) : null,
    stretchAtr: m15 && isNum(m15.atr) && m15.atr > 0 ? (snap.price - m15.ema21) / m15.atr : snap.daily.distEma20Atr,
    roomR: extra.roomR ?? NaN,
    rrNet: extra.rrNet ?? NaN,
    stopAtr: extra.stopAtr ?? NaN,
    spreadShare: extra.spreadShare ?? NaN,
  };
}

/**
 * Score a hypothetical trade at the current price (for scanning a watchlist):
 * stop 1 ATR(15m) away intraday or 1.5 ATR(daily) for swing, target 2R.
 */
export function quickScore(snap, direction, horizon, cfg = {}) {
  if (!snap || !snap.daily) return null;
  const intraday = horizon === 'intraday';
  const atr = intraday ? snap.m15 && snap.m15.atr : snap.daily.atr;
  if (!isNum(atr) || !isNum(snap.price)) return null;
  const entry = snap.price;
  const stop = entry - direction * atr * (intraday ? 1 : 1.5);
  const target = entry + direction * 2 * Math.abs(entry - stop);
  const side = direction === 1 ? 'long' : 'short';
  const plan = { symbol: snap.spec.code, side, direction, horizon, entry, stop, target };
  const k = conversion(snap.spec, cfg.accountCurrency || 'USD', snap.usdTo || {}).quoteToAcct;
  const rr = rewardRisk({ spec: snap.spec, side, entry, stop, target, lots: 1, quoteToAcct: isNum(k) ? k : 1, cfg });
  const room = roomToLevel(snap, plan, Math.abs(entry - stop), 0);
  return scoreSetup(featuresFromSnapshot(snap, plan, { rrNet: rr.rrNet, roomR: room.roomR, stopAtr: intraday ? 1 : 1.5, spreadShare: rr.spreadShareOfStop }));
}

/**
 * Nearest level against the trade, in R from entry. Levels are in chart terms;
 * `basis` (chart minus broker) converts the user's entry. Unknown basis: no answer.
 */
export function roomToLevel(snap, plan, risk, basis = 0) {
  if (basis == null || !(risk > 0)) return { roomR: NaN, level: null };
  const dir = plan.direction;
  const ref = plan.entry + basis;
  const cands = [];
  const p = snap.pivots || {};
  const push = (x) => { if (isNum(x)) cands.push(x); };
  const today = snap.day && snap.day.isToday ? snap.day : null;
  if (dir === 1) {
    push(p.pdh); push(p.R1); push(p.R2); push(snap.daily && snap.daily.hi52);
    for (const l of snap.swing?.resistance || []) push(l.price);
    if (today) push(today.high);
  } else {
    push(p.pdl); push(p.S1); push(p.S2); push(snap.daily && snap.daily.lo52);
    for (const l of snap.swing?.support || []) push(l.price);
    if (today) push(today.low);
  }
  const ahead = cands.filter((x) => (x - ref) * dir > risk * 0.15).sort((a, b) => (a - b) * dir);
  if (!ahead.length) return { roomR: NaN, level: null };
  return { roomR: Math.abs(ahead[0] - ref) / risk, level: ahead[0] - basis };
}

/**
 * Is a trade against the main trend? Null when it is not. Otherwise which trend,
 * and whether the dollar (or yen) is against the trade too. The main trend is the
 * daily one for a day trade; a swing trade answers to the long-term and the daily trend.
 */
export function againstTrend(snap, dir, horizon) {
  if (!snap || !snap.daily) return null;
  const intraday = horizon === 'intraday';
  const trends = intraday
    ? [['daily', snap.daily.medium]]
    : [['long-term', snap.daily.longTerm], ['daily', snap.daily.medium]];
  const hit = trends.find(([, t]) => t && t.state * dir < 0);
  if (!hit) return null;
  const dv = snap.driver;
  const name = dv && dv.symbol !== 'DXY' ? 'yen' : 'dollar';
  let driver = null;
  if (dv) {
    // Against you by its daily trend, or by the trend and today's move together (as the score reads it).
    const daily = dv.sign * dv.trend.state * dir;
    const mix = intraday ? 0.4 * daily + 0.6 * dv.sign * dv.bias * dir : daily;
    if (daily < 0 || mix <= -0.5) driver = { name, label: dv.label, trend: dv.trend.label, changePct: dv.changePct };
  }
  return { which: hit[0], label: hit[1].label, driver };
}

/**
 * A stop hunt at the user's level, read from closed 1-hour candles only
 * (see sweep.js). Prices come back in the user's platform terms.
 */
function readSweep(snap, plan, cfg, nowMs) {
  const base = { level: plan.level, nextCloseAt: fullHourAfter(nowMs) - 3600e3, dataReadyAt: null };
  if (base.nextCloseAt <= nowMs) base.nextCloseAt += 3600e3;
  if (!snap || !snap.hours) return { ...base, state: 'no-data' };
  if (snap.basis == null) return { ...base, state: 'no-price' };
  const { bars, atr } = snap.hours;
  const time = snap.hours.time ?? nowMs;
  const done = completedHours(bars, nowMs, time);
  const s = sweepState({
    hours: bars, level: plan.level + snap.basis, dir: plan.direction, atr: atr[done.length - 1], nowMs, dataMs: time,
    breakAtr: cfg.sweepBreakAtr, maxAgeHours: cfg.sweepMaxAgeHours,
  });
  const mine = (x) => (isNum(x) ? x - snap.basis : x);
  return { ...s, level: plan.level, extreme: mine(s.extreme), close: mine(s.close) };
}

/** The words for each stage of a stop hunt. */
function sweepText({ sweep, spec, cfg, dir, px, dist, at }) {
  const lvl = px(sweep.level);
  const [past, back, tip] = dir === 1 ? ['below', 'above', 'low'] : ['above', 'below', 'high'];
  const close = at(sweep.nextCloseAt);
  const next = `${sweep.dataReadyAt ? `The last 1-hour candle is still loading (its data arrives by about ${at(sweep.dataReadyAt)}); the next one closes at ${close}.` : `The next 1-hour candle closes at ${close}.`} Run the check again then: an open candle never counts.`;
  const say = (title, detail = '', hint = next) => ({ title, detail, next: hint, tip });
  switch (sweep.state) {
    case 'confirmed': return say(`Sweep of ${lvl} confirmed: the 1-hour candle that closed at ${at(sweep.confirmedAt)} is back ${back} it`);
    case 'broken': return say(`A 1-hour candle closed ${sweep.pastAtr.toFixed(1)} ATR ${past} ${lvl}: a real break, not a stop hunt`, `The limit is ${cfg.sweepBreakAtr} ATR (${dist(cfg.sweepBreakAtr * sweep.atr)}). The level did not hold.`, null);
    case 'untouched': return sweep.throughNow
      ? say(`Price is ${past} ${lvl}, but that 1-hour candle is still open`, `It has to close back ${back} the level.`)
      : say(`No sweep yet: price has not traded ${past} ${lvl} in the last 24 hours`, `A ${dir === 1 ? 'buy' : 'sell'} needs price to trade ${past} the level, then a 1-hour candle that closes back ${back} it.`);
    case 'waiting': return sweep.retaken
      ? say(`Price has gone past the sweep's ${tip} again: the earlier confirmation no longer counts`, `It needs a new 1-hour close back ${back} ${lvl}.`)
      : say(`Not confirmed: the last 1-hour candle closed at ${px(sweep.close)}, ${past} ${lvl}`, `It has to close back ${back} the level. A close more than ${cfg.sweepBreakAtr} ATR past it would be a real break.`);
    case 'late': return say(`The sweep of ${lvl} was confirmed at ${at(sweep.confirmedAt)}: too long ago to enter now`, `A confirmation counts for ${cfg.sweepMaxAgeHours} hours. Wait for a new sweep.`);
    case 'unclear': return say(`No clean sweep: price has traded through ${lvl} for 24 hours`, 'A stop hunt goes through a level that was holding, and comes straight back.');
    case 'no-price': return say('The sweep cannot be confirmed without your platform\'s price', `The candles are ${spec.proxy}, which trades at a different price. Give the price your platform shows now.`, null);
    default: return say('The sweep cannot be confirmed: no 1-hour candles', 'The price data did not load. Try again in a minute.', null);
  }
}

/**
 * How long a verdict may be used: 30 minutes, or less if the news blackout
 * starts or the trading session changes first. After that, check again.
 */
function verdictExpiry({ nowMs, spec, ms, cfg, high }) {
  const before = cfg.newsBlackoutBeforeMin * 60000;
  const ends = [{ at: nowMs + cfg.verdictExpiryMin * 60000, why: `${cfg.verdictExpiryMin} minutes` }];
  const next = high.find((e) => e.at - before > nowMs);
  if (next) ends.push({ at: next.at - before, why: `news blackout for ${next.currency} ${next.title}` });
  if (ms.open) { const edge = nextSessionEdge(nowMs, spec); ends.push({ at: edge.at, why: edge.label }); }
  return ends.reduce((a, b) => (b.at < a.at ? b : a));
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

export function evaluateTrade({ plan: rawPlan, snapshot: snap, ctx = {}, config: userConfig = {}, journal = [], nowMs = Date.now(), rules = RULES }) {
  const plan = normalizePlan(rawPlan);
  const cfg = resolveConfig(userConfig);
  const spec = (snap && snap.spec) || resolveInstrument(plan.symbol, cfg);
  const tz = userZone(cfg);
  const ms = marketState(nowMs, spec, cfg.extraHolidays);
  const checks = [];
  const hints = [];
  const add = (group, status, title, detail = '') => checks.push({ group, status, title, detail });
  const dir = plan.direction;
  const intraday = plan.horizon === 'intraday';
  const hasData = !!(snap && snap.daily);
  const ccy = cfg.accountCurrency;
  const money = (x) => fmtMoney(x, ccy);
  const px = (x) => fmtPrice(spec, x);
  const dist = (x) => fmtDistance(spec, x);
  const at = (t) => localStamp(t, tz, nowMs);
  const caps = []; // reasons this trade can be CAUTION at best, whatever it scores
  const nights = intraday ? 0 : Math.max(0, Math.round(plan.holdNights ?? cfg.swingHoldNights));

  const usdTo = { ...((snap && snap.usdTo) || ctx.usdTo || {}) };
  const q2a = conversion(spec, ccy, usdTo).quoteToAcct;
  if (!isNum(q2a)) add('Data', 'warn', `No ${spec.quote} to ${ccy} exchange rate`, 'Money amounts cannot be converted, so sizing is skipped. Try again in a minute.');

  // ---- Discipline ---------------------------------------------------------
  const jcfg = { ...cfg, _usdTo: usdTo };
  const br = circuitBreaker(journal, jcfg, nowMs);
  for (const r of br.reasons) add('Discipline', r.level === 'stop' ? 'stop' : r.level === 'wait' ? 'wait' : 'warn', r.msg);
  if (br.status === 'GREEN') add('Discipline', 'pass', `Within your limits (${br.metrics.tradesToday}/${br.metrics.maxTradesPerDay} trades today, P&L ${money(br.metrics.pnlToday)})`);
  if (br.cooldownUntil) hints.push(`Cooldown ends at ${at(Date.parse(br.cooldownUntil))}.`);

  // Correlated positions: open trades on the same side of a currency.
  const open = journal.filter(isOpen);
  let openMargin = 0;
  if (open.length) {
    const mine = exposures(spec, plan.side);
    const byCcy = {};
    for (const t of open) {
      let s2;
      try { s2 = resolveInstrument(t.symbol, cfg); } catch { continue; }
      const ex = exposures(s2, t.side);
      if (isNum(q2a)) openMargin += marginPerLot({ spec: s2, price: Number(t.entry), quoteToAcct: conversion(s2, ccy, usdTo).quoteToAcct || 0 }) * Number(t.lots ?? t.qty ?? 0) || 0;
      for (const [c, v] of Object.entries(mine)) {
        if (c === 'WTI' || ex[c] !== v) continue;
        (byCcy[c] = byCcy[c] || []).push(t);
      }
    }
    const top = Object.entries(byCcy).sort((a, b) => b[1].length - a[1].length)[0];
    if (top) {
      const [c, list] = top;
      const word = `${mine[c] > 0 ? 'long' : 'short'} ${c}`;
      const riskSum = list.reduce((a, t) => a + (tradeRisk(t, jcfg) || 0), 0);
      const names = list.map((t) => `${String(t.symbol).toUpperCase()} ${t.side}`).join(', ');
      if (list.length >= cfg.maxSameDirectionTrades) add('Discipline', 'warn', `This would be trade number ${list.length + 1} that is ${word}`, `Already open: ${names} (risk ${money(riskSum)}). One ${c} move hits them all at once; treat them as one big position.`);
      else add('Discipline', 'info', `You already have ${list.length} open trade${list.length === 1 ? '' : 's'} ${word}`, `${names}. Their risk adds up if ${c} moves against you.`);
    }
  }

  // ---- Stop hunt: only a closed 1-hour candle confirms one -------------------
  const sweep = plan.setup === 'sweep' ? readSweep(snap, plan, cfg, nowMs) : null;
  const pending = !!sweep && sweep.state !== 'confirmed'; // no entry or stop yet
  if (sweep) {
    const t = sweepText({ sweep, spec, cfg, dir, px, dist, at });
    if (sweep.state === 'confirmed') {
      // The plan is redrawn from here: entry at the current price, stop beyond the sweep.
      const digits = spec.digits ?? 5;
      const tick = 10 ** -digits;
      const beyond = sweep.extreme - dir * Math.max(cfg.sweepStopBufferAtr * sweep.atr, spec.spread);
      const stop = Number((dir === 1 ? Math.floor(beyond / tick + 1e-6) * tick : Math.ceil(beyond / tick - 1e-6) * tick).toFixed(digits));
      const own = isNum(plan.stop) && (stop - plan.stop) * dir >= 0; // theirs is already further out
      plan.entry = Number((snap.price - snap.basis).toFixed(digits));
      if (!own) plan.stop = stop;
      add('Plan', 'pass', t.title);
      add('Plan', 'info', `Entry is the current price ${px(plan.entry)}, stop ${px(plan.stop)}`, `${own ? 'Your stop is already beyond' : 'The stop goes beyond'} the sweep's ${t.tip} (${px(sweep.extreme)}). Reward:risk is worked out from the current price, not from the level.`);
      if (spec.proxy) add('Plan', 'info', 'Confirm the candle on your own platform', `It was read from ${spec.proxy}. Your broker's 1-hour candle can close on the other side of the level.`);
    } else {
      add('Plan', sweep.state === 'broken' ? 'block' : 'wait', t.title, t.detail);
      if (t.next) hints.push(t.next);
    }
  }

  // ---- Plan basics --------------------------------------------------------
  let planOk = true;
  if (pending) {
    planOk = false; // entry and stop are set once a candle has confirmed the sweep
    if (plan.target != null && (plan.target - plan.level) * dir <= 0) add('Plan', 'block', 'Target is on the wrong side of the level');
  } else if (plan.stop == null) { add('Plan', 'block', 'No stop-loss', 'Decide where you are wrong before you enter. Every trade needs a stop, placed with the order.'); planOk = false; }
  else if ((plan.entry - plan.stop) * dir <= 0) { add('Plan', 'block', 'Stop-loss is on the wrong side of entry', plan.side === 'long' ? 'For a buy, the stop must be below entry.' : 'For a sell, the stop must be above entry.'); planOk = false; }
  if (pending) { /* the target is checked against the level above */ } else if (plan.target == null) add('Plan', 'warn', 'No target set', 'Without a target the reward:risk cannot be checked.');
  else if ((plan.target - plan.entry) * dir <= 0) { add('Plan', 'block', 'Target is on the wrong side of entry'); planOk = false; }
  if (spec.generic) add('Plan', 'info', `${spec.code} uses generic settings`, `Assumed spread ${dist(spec.spread)}, ${spec.contractSize.toLocaleString('en-US')} units a lot, ${spec.leverage}:1 leverage. Enter your broker's values in settings.`);
  if (plan.lots != null) {
    const steps = plan.lots / spec.lotStep;
    if (plan.lots < spec.minLot || Math.abs(steps - Math.round(steps)) > 1e-6) add('Plan', 'block', `Lot size must be at least ${spec.minLot}, in steps of ${spec.lotStep}`);
  }

  // Spread vs stop: a stop inside the spread's noise is a coin toss.
  const stopDist = planOk ? Math.abs(plan.entry - plan.stop) : NaN;
  const spreadShare = planOk ? (spec.spread / stopDist) * 100 : NaN;
  if (isNum(spreadShare)) {
    if (spreadShare >= cfg.spreadBlockPctOfStop) add('Plan', 'block', `The spread is ${spreadShare.toFixed(0)}% of your stop distance`, `Spread about ${dist(spec.spread)} against a ${dist(stopDist)} stop: you start the trade most of the way to your stop. Use a wider stop at a real level, with a smaller size.`);
    else if (spreadShare >= cfg.spreadWarnPctOfStop) add('Plan', 'warn', `The spread is ${spreadShare.toFixed(0)}% of your stop distance`, `Spread about ${dist(spec.spread)} against a ${dist(stopDist)} stop. Spreads also widen around news and rollover.`);
  }

  // Position size (first, so costs below are for the size you would trade)
  let sizing = null;
  if (planOk && isNum(q2a)) {
    sizing = positionLots({
      balance: cfg.balance, riskPct: cfg.riskPerTradePct, allowedRisk: br.allowedRisk,
      entry: plan.entry, stop: plan.stop, spec, quoteToAcct: q2a, cfg, maxMarginUsePct: cfg.maxMarginUsePct, openMargin,
      tolerancePct: cfg.riskTolerancePct,
    });
    if (sizing.error) add('Plan', cfg.balance ? 'block' : 'warn', sizing.error, cfg.balance ? '' : 'Sizing, margin and loss limits need your balance.');
    else if (sizing.lots === 0) {
      if (sizing.minLotRisk > sizing.riskBudget) {
        add('Plan', 'block', `The smallest position (${spec.minLot} lot) risks ${money(sizing.minLotRisk)}, ${sizing.minLotRiskPct.toFixed(1)}% of your account`,
          `Your budget is ${money(sizing.riskBudget)} (the ${cfg.riskPerTradePct}% rule). At ${spec.minLot} lot the stop would have to be within ${dist(sizing.fitStopDistanceMax)} of entry, and only if the chart has a real level there. Otherwise skip it, or trade it on an account with smaller lots (cent or micro).`);
      } else {
        add('Plan', 'block', `Not enough margin for ${spec.minLot} lot`, `It needs ${money(sizing.minLotMargin)} at ${spec.leverage}:1 leverage: more than your ${cfg.maxMarginUsePct}% cap on margin use.`);
      }
    } else if (sizing.overBudget && !plan.lots) {
      add('Plan', 'warn', `${spec.minLot} lot risks ${money(sizing.riskAmount)} (${sizing.riskPctOfBalance.toFixed(2)}%), a little over your ${money(sizing.riskBudget)} budget`,
        `Allowed by your ${cfg.riskTolerancePct}% tolerance, because ${spec.minLot} lot is the smallest size. A stop within ${dist(sizing.fitStopDistance)} of entry would keep it inside the budget.`);
    }
    if (plan.lots && sizing && !sizing.error) {
      const userRisk = riskForLots({ spec, entry: plan.entry, stop: plan.stop, lots: plan.lots, quoteToAcct: q2a, cfg });
      const m = plan.lots * sizing.marginPerLot;
      if (userRisk > sizing.riskBudget * (1 + cfg.riskTolerancePct / 100)) add('Plan', 'block', `${plan.lots} lots risks ${money(userRisk)} (${((100 * userRisk) / cfg.balance).toFixed(2)}% of your account)`, `Your allowed risk right now is ${money(sizing.riskBudget)}. Max size: ${sizing.lots} lots.`);
      else if (userRisk > sizing.riskBudget) add('Plan', 'warn', `${plan.lots} lots risks ${money(userRisk)}, a little over your ${money(sizing.riskBudget)} budget`, `Within your ${cfg.riskTolerancePct}% tolerance.`);
      else add('Plan', 'pass', `Risk ${money(userRisk)} is within your ${money(sizing.riskBudget)} budget`);
      if (m + openMargin > cfg.balance) add('Plan', 'block', `Not enough margin: ${plan.lots} lots needs ${money(m)}`, `At ${spec.leverage}:1 leverage, with ${money(openMargin)} already in use. A margin call would close it for you.`);
      else if (m + openMargin > (cfg.balance * cfg.maxMarginUsePct) / 100) add('Plan', 'warn', `Margin ${money(m + openMargin)} is over ${cfg.maxMarginUsePct}% of your balance`, 'A normal swing against you could bring a margin call.');
    } else if (sizing && sizing.lots > 0 && !sizing.overBudget) {
      add('Plan', 'pass', `Size: ${sizing.lots} lots risks ${money(sizing.riskAmount)} (${sizing.riskPctOfBalance.toFixed(2)}% of your account) incl. spread`,
        sizing.bindingConstraint === 'margin' ? `Capped by margin: ${money(sizing.margin)} at ${spec.leverage}:1 (your cap is ${cfg.maxMarginUsePct}% of the balance).` : `Margin ${money(sizing.margin)} at ${spec.leverage}:1.`);
    }
  }

  // Reward:risk and costs, for your size, else the suggested size, else the minimum lot
  let rr = null;
  let costs = null;
  if (planOk && isNum(q2a)) {
    const lotsForCosts = plan.lots || (sizing && sizing.lots) || spec.minLot;
    costs = tradeCosts({ spec, side: plan.side, lots: lotsForCosts, price: plan.entry, nights, startMs: nowMs, quoteToAcct: q2a, cfg });
    costs.lots = lotsForCosts;
    if (plan.target != null) {
      rr = rewardRisk({ spec, side: plan.side, entry: plan.entry, stop: plan.stop, target: plan.target, lots: lotsForCosts, quoteToAcct: q2a, cfg, extraCost: costs.swapCost });
      rr.lotsBasis = plan.lots ? 'your size' : sizing && sizing.lots ? 'suggested size' : `${spec.minLot} lot`;
      // A hair of slack, so a target that meets a minimum exactly is not failed by rounding.
      const under = (x, min) => x < min - 1e-9;
      if (under(rr.rrNet, 1)) add('Plan', 'block', `Reward:risk ${rr.rrNet.toFixed(2)} after costs is below 1`, 'You would risk more than you can make. Rework the target or the stop.');
      else if (under(rr.rrNet, cfg.minRewardRisk)) add('Plan', 'warn', `Reward:risk ${rr.rrNet.toFixed(2)} after costs is below your minimum ${cfg.minRewardRisk}`, `Break-even win rate is ${rr.breakevenWinRate.toFixed(0)}%.`);
      else add('Plan', 'pass', `Reward:risk ${rr.rrNet.toFixed(2)} after costs`, `You need to win more than ${rr.breakevenWinRate.toFixed(0)}% of trades like this to profit.`);
      if (isNum(rr.costShareOfReward) && rr.costShareOfReward > 25) add('Plan', 'warn', `Costs eat ${rr.costShareOfReward.toFixed(0)}% of the reward`, 'The target is small next to the spread and other costs. Aim for bigger moves or fewer trades.');
      // The nearest target that meets your minimum after costs, worked back from
      // rrNet = (reward - costs) / (risk + costs). Not offered when the stop sits
      // inside the spread: there the stop is the problem, not the target.
      if (under(rr.rrNet, cfg.minRewardRisk) && !(spreadShare >= cfg.spreadBlockPctOfStop)) {
        const m = cfg.minRewardRisk;
        const perPoint = (rr.netRisk - rr.costs) / rr.risk; // account currency per unit of price, at this size
        const rrAt = (d) => (d * perPoint - rr.costs) / rr.netRisk;
        const tick = 10 ** -(spec.digits ?? 5);
        let need = Math.ceil((m * rr.risk + ((m + 1) * rr.costs) / perPoint) / tick - 1e-6) * tick;
        for (let i = 0; i < 3 && under(rrAt(need), m); i++) need += tick; // in case rounding left it a tick short
        hints.push(`For R:R ${m} after costs, the target has to be ${dist(need)} or more from entry (${px(plan.entry + dir * need)}), and only where the chart has room for it.`);
      }
    }
    if (nights > 0) {
      const s = costs.swap;
      const line = `Swap for ${s.nights} night${s.nights === 1 ? '' : 's'}${s.triple ? ` (incl. ${s.triple} triple-swap night)` : ''}: ${s.total >= 0 ? '+' : ''}${money(s.total)}`;
      const how = s.basis === 'broker' ? 'From the swap rates in your settings.' : `Estimate from interest rates (${s.annualPct >= 0 ? '+' : ''}${s.annualPct.toFixed(1)}% a year on ${money(lotsForCosts * spec.contractSize * plan.entry * q2a)}). Enter your broker's swap from the contract specification for exact numbers.`;
      const heavy = rr && s.total < 0 && -s.total >= 0.25 * rr.netRisk;
      add('Costs', heavy ? 'warn' : 'info', heavy ? `${line}: over a quarter of your risk` : line, how);
    }
  }

  // ---- Timing -------------------------------------------------------------
  if (!ms.open) {
    const reopen = ms.reopensAt ? at(ms.reopensAt) : 'later';
    if (intraday) {
      add('Timing', 'wait', ms.label, `Reopens ${reopen}. Spreads are wide for the first minutes.`);
      hints.push(`Re-check after the market reopens (${reopen}).`);
    } else add('Timing', 'info', ms.label, `Reopens ${reopen}, and prices can gap over the break. Run the check again after the open.`);
  } else {
    if (ms.state === 'rollover') {
      const end = zonedEpoch(ms.nyDate, '18:15', NY);
      add('Timing', 'wait', 'Rollover: spreads are often several times normal', `Wait until about 18:15 New York (${at(end)}).`);
      hints.push(`Re-check after ${at(end)}.`);
    }
    if (ms.holiday) add('Timing', ['early', 'us'].includes(ms.holiday.type) ? 'warn' : 'info', `${ms.holiday.name}: thin trading`, spec.dailyBreak && ['early', 'us'].includes(ms.holiday.type) ? `US ${spec.kind === 'index' ? 'stocks and index futures' : 'metals and oil'} close early or stay shut; spreads widen.` : 'Liquidity is thin: spreads widen and moves can be erratic.');
    if (intraday) {
      const nyMin = toMinutes(ms.nyTime);
      if (ms.minutesToWeekClose != null && ms.minutesToWeekClose <= 120) {
        add('Timing', ms.minutesToWeekClose <= 60 ? 'block' : 'warn', `${ms.minutesToWeekClose} minutes to the weekly close`, 'An intraday trade has little time left to work, and anything still open then carries the weekend gap risk.');
      } else if (nyMin >= toMinutes(cfg.lateEntryNy) && nyMin < toMinutes('16:55')) {
        add('Timing', 'warn', `Late in the New York day (${ms.nyTime} New York)`, 'Liquidity thins into the 17:00 rollover; a trade still open then pays swap and faces wide spreads.');
      }
      const jpy = spec.base === 'JPY' || spec.quote === 'JPY';
      if (ms.phase === 'asia' && !jpy && ms.state === 'open') add('Timing', 'info', 'Asian session: quieter for this market', 'Ranges are narrower and breakouts fail more often until London opens.');
    }
  }
  if (!intraday && nights > 0) {
    const rolls = rolloversAfter(nowMs, nights);
    if (rolls.some((r) => r.weekday === 5)) {
      const ny = zoned(nowMs, NY);
      const late = ny.weekday === 5 || (ny.weekday === 4 && ny.minutes >= toMinutes('12:00'));
      add('Timing', late ? 'warn' : 'info', 'You would hold over a weekend', 'Prices can open on Sunday well past your stop (a gap); the stop then fills at the worse price. Size for that, or close before Friday 17:00 New York.');
    }
  }

  // Scheduled events
  const holdEnd = intraday
    ? fxDayStart(addDays(ms.fxDate, 1))
    : (nights > 0 ? (rolloversAfter(nowMs, nights).slice(-1)[0] || { at: nowMs + 7 * 86400000 }).at : nowMs + 86400000);
  const before = cfg.newsBlackoutBeforeMin;
  const after = cfg.newsBlackoutAfterMin;
  // After a release, new entries wait for one full 1-hour candle (and at least `after` minutes).
  const clearAt = (e) => Math.max(e.at + after * 60000, rules.news ? fullHourAfter(e.at) : 0);
  const inBlackout = (e) => e.at - nowMs <= before * 60000 && (nowMs <= e.at + after * 60000 || (rules.news && nowMs < fullHourAfter(e.at)));
  const evs = eventsBetween(nowMs - Math.max(after, rules.news ? 120 : 0) * 60000, Math.max(holdEnd, nowMs + before * 60000), { live: ctx.calendar, extraEvents: cfg.extraEvents })
    .map((e) => ({ ...e, eff: impactFor(e, spec) }))
    .filter((e) => e.eff && e.eff !== 'low');
  if (!ctx.calendar) add('Data', 'warn', 'Live economic calendar unavailable', 'Only central bank decisions, US jobs reports and oil inventories (usual dates) were checked. Check the week\'s calendar on forexfactory.com before trading.');
  for (const e of groupEvents(evs.filter((x) => x.eff === 'high' && inBlackout(x)))) {
    const clear = at(clearAt(e));
    add('Timing', 'wait', `${e.title} (${e.currency}) at ${at(e.at)}${e.approxTime ? ' (time approximate)' : ''}`,
      `High-impact news: spreads widen and price can jump through stops. Wait until ${rules.news ? `the first full 1-hour candle after it has closed (${clear})` : `${after} minutes after it`}.`);
    hints.push(`Re-check after ${clear}.`);
  }
  for (const e of evs) {
    const diff = (e.at - nowMs) / 60000;
    if (e.eff === 'holiday') {
      if (diff > -720 && diff < 1440) add('Timing', 'info', `${e.currency} bank holiday: ${e.title}`, 'Thinner trading in that currency.');
      continue;
    }
    if (e.eff === 'medium' && diff <= 15 && diff >= -5) {
      add('Timing', 'warn', `${e.title} (${e.currency}) at ${at(e.at)}`, 'Medium-impact news: expect a quick spike.');
    }
  }
  // Releases at the same minute count as one event (an FOMC decision is four lines on the calendar).
  const ahead = groupEvents(evs.filter((e) => e.eff === 'high' && e.at - nowMs > before * 60000));
  if (ahead.length) {
    const fmtE = (e) => `${e.currency} ${e.title} at ${at(e.at)}`;
    const more = (n) => (n > 0 ? `, and ${n} more` : '');
    // A countdown rather than "later today": the trading day ends at 17:00 New York, after midnight in Asia.
    const until = (t) => { const m = Math.max(0, Math.round((t - nowMs) / 60000)); const h = Math.floor(m / 60); return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };
    if (intraday) {
      add('Timing', 'warn', `High-impact news in ${until(ahead[0].at)}: ${fmtE(ahead[0])}`, ahead.length > 1 ? `Also ${ahead.slice(1, 4).map(fmtE).join('; ')}${more(ahead.length - 4)}. Be flat or protected before them.` : 'Expect a volatility spike then: be flat or protected before it.');
    } else {
      add('Timing', 'warn', `${ahead.length} high-impact event${ahead.length === 1 ? '' : 's'} while you hold`, `${ahead.slice(0, 4).map(fmtE).join('; ')}${more(ahead.length - 4)}. Each can gap price through a stop.`);
    }
  }
  if (!intraday && ctx.calendar) {
    const cov = liveCoverage(ctx.calendar);
    if (cov && holdEnd > cov.to) add('Timing', 'info', 'The live calendar covers this week only', `After ${shortDate(zoned(cov.to, NY).date)}, only central bank decisions, US jobs reports and oil inventories (usual dates) are checked.`);
  }
  const lastDay = zoned(holdEnd, NY).date;
  if (lastDay > HOLIDAYS_COMPLETE_THROUGH || lastDay > CENTRAL_BANKS_THROUGH) add('Timing', 'info', 'Holiday and central bank dates are loaded through 2027 only', 'Update engine/clock.js and engine/calendar.js for later years.');

  // ---- Market and chart (need data) -----------------------------------------
  let scoreRes = null;
  let room = { roomR: NaN, level: null };
  const basis = snap ? snap.basis : null;
  const lv = (x) => (isNum(x) ? (basis == null ? x : x - basis) : x); // chart price to the user's platform
  let atrT = NaN;
  if (!hasData) {
    add('Data', 'warn', 'Market data unavailable: chart checks skipped', (snap?.dataErrors || []).join('; ') || 'Could not fetch prices.');
  } else {
    const price = snap.price;
    for (const e of snap.dataErrors || []) add('Data', 'info', e);
    if (ms.open && snap.dataTime && nowMs - snap.dataTime > 15 * 60000) add('Data', 'warn', `Price data is ${Math.round((nowMs - snap.dataTime) / 60000)} min old`, 'The data source may be delayed. Check the price on your platform.');
    if (spec.proxy) {
      if (basis == null) add('Data', 'info', `Chart data is ${spec.proxy}`, `It trades at a different price from your broker's ${spec.code}${spec.feed === 'futures' ? ' (the futures "basis", often a few dollars)' : ''}. Trends and volatility carry over; levels are in ${spec.feed} terms and the price-distance checks are skipped. Enter your platform's current price to convert them.`);
      else if (Math.abs(basis) < spec.pip / 2) add('Data', 'info', 'Your platform and the chart data show the same price', `The chart data is ${spec.proxy}; no level had to be shifted.`);
      else add('Data', 'info', 'Levels converted to your platform\'s prices', `${spec.proxy} is ${basis >= 0 ? 'above' : 'below'} your price by ${dist(Math.abs(basis))}; every level is shifted by that.`);
    }
    if (isNum(plan.brokerPrice) && Math.abs(price - plan.brokerPrice) > price * (spec.proxy ? 0.03 : 0.005)) add('Data', 'warn', `Your platform price ${px(plan.brokerPrice)} is far from the market data (${px(price)})`, 'Check the instrument and the price you entered.');

    const brokerNow = basis == null ? null : price - basis;
    atrT = intraday ? (snap.m15 && snap.m15.atr) : snap.daily.atr;
    if (planOk && isNum(atrT)) {
      if (isNum(brokerNow)) {
        const distAtr = Math.abs(brokerNow - plan.entry) / atrT;
        if (plan.target != null && (brokerNow - plan.target) * dir >= 0) add('Plan', 'block', `Price ${px(brokerNow)} is already past your target`, 'The move has happened. Do not chase it.');
        else if ((brokerNow - plan.stop) * dir <= 0) add('Plan', 'block', `Price ${px(brokerNow)} is already through your stop`, 'The idea is invalid at current prices.');
        else if (ms.open && distAtr > cfg.maxEntryDistanceAtr) {
          add('Plan', 'wait', `Price ${px(brokerNow)} is ${distAtr.toFixed(1)} ATR from your entry ${px(plan.entry)}`, 'Set a price alert and run the check again when it triggers. Do not leave a limit order.');
          hints.push(`Wait for price near ${px(plan.entry)} (now ${px(brokerNow)}).`);
        }
      }
      const stopAtr = stopDist / atrT;
      if (stopAtr < 0.35) add('Plan', 'warn', `Stop is only ${stopAtr.toFixed(2)} ATR away`, `Normal ${intraday ? '15-minute' : 'daily'} noise (ATR ${dist(atrT)}) can hit it. Place it beyond a real level instead.`);
      else if (stopAtr > 3.5) add('Plan', 'warn', `Stop is ${stopAtr.toFixed(1)} ATR away`, 'A very wide stop forces a small position. Check that this is really where the idea fails.');
    }

    // Backdrop
    if (snap.driver) {
      const dv = snap.driver;
      const with_ = dv.sign * dv.trend.state * dir;
      const what = dv.symbol === 'DXY' ? 'dollar' : 'yen';
      const line = `${dv.label}: ${dv.trend.label}, ${dv.changePct >= 0 ? '+' : ''}${dv.changePct}% today`;
      add('Market', with_ < 0 ? 'warn' : 'pass', line, with_ < 0 ? `This trade bets against the ${what}'s daily trend.` : with_ > 0 ? `The ${what}'s trend is on your side.` : '');
    }
    if (snap.vix) {
      const v = snap.vix;
      const line = `VIX ${v.level}${isNum(v.percentile1y) ? ` (${ordinal(v.percentile1y)} percentile of the year)` : ''}`;
      const safeHaven = spec.code === 'XAUUSD' || spec.base === 'JPY' || spec.quote === 'JPY';
      if (v.label === 'high') add('Market', 'warn', `Risk-off: ${line}`, safeHaven ? 'Fear drives sharp moves in the yen and gold. Use smaller size, or sit out.' : 'Markets are nervous: expect wider swings and gaps.');
      else add('Market', 'pass', `${line}: ${v.label}`);
      if (v.spike) add('Market', 'warn', `VIX jumped ${v.changePct}% today`, 'Fear is rising fast; fresh positions face bigger swings.');
    }
    const ch = snap.dayChangePct;
    const atrPct = snap.daily.atrPct;
    if (ms.open && isNum(ch) && isNum(atrPct) && atrPct > 0) {
      const z = Math.abs(ch) / atrPct;
      if (z >= 2) add('Market', 'wait', `${spec.code} has moved ${ch}% today, ${z.toFixed(1)} times its normal daily range`, 'Extreme day: let it settle before new positions.');
      else if (z >= 1.3) add('Market', 'warn', `Big day: ${spec.code} ${ch >= 0 ? '+' : ''}${ch}% (${z.toFixed(1)} times its normal range)`, 'Expect wide swings.');
    }

    // Chart
    const big = intraday ? snap.daily.medium : snap.daily.longTerm;
    const against = rules.trend ? againstTrend(snap, dir, plan.horizon) : null;
    if (against && against.driver) {
      const { name, label, trend, changePct } = against.driver;
      add('Chart', 'block', `Against the ${against.which} trend and the ${name}`, `The ${against.which} trend is a ${against.label}, and the ${label} (${trend}, ${changePct >= 0 ? '+' : ''}${changePct}% today) is against a ${dir === 1 ? 'buy' : 'sell'} too. A high score does not change this rule.`);
    } else if (against) {
      add('Chart', 'warn', `Against the ${against.which} trend (${against.label})`, 'CAUTION at best, whatever the score. Take it only on a clear reversal at a real level.');
      caps.push(`Against the ${against.which} trend (${against.label}): CAUTION at best, whatever the score`);
    } else if (!rules.trend && big && big.state * dir <= -2) add('Chart', 'warn', `Against the ${intraday ? 'daily' : 'long-term'} trend (${big.label})`);
    const ext = dir * snap.daily.distEma20Atr;
    if (ext >= 3) add('Chart', 'warn', `Chasing: price is ${ext.toFixed(1)} ATR ${dir === 1 ? 'above' : 'below'} its 20-day average`, 'Late entries after a big run have poor reward:risk. Wait for a pullback.');
    if (intraday && snap.m15 && isNum(snap.m15.atr) && snap.m15.atr > 0) {
      const e15 = (dir * (price - snap.m15.ema21)) / snap.m15.atr;
      const far = cfg.stretchWaitAtr;
      if (e15 >= far) {
        add('Chart', rules.stretch ? 'wait' : 'warn', `Stretched on the 15-minute chart: price is ${e15.toFixed(1)} ATR ${dir === 1 ? 'above' : 'below'} its 21-bar average`, `Entering now is chasing. Wait until it is less than ${far} ATR away.`);
        if (rules.stretch) hints.push(`Re-check once price is back within ${far} ATR (${dist(far * snap.m15.atr)}) of its 15-minute average, near ${px(lv(snap.m15.ema21 + dir * far * snap.m15.atr))}.`);
      }
    }
    const rsiD = snap.daily.rsi;
    if ((dir === 1 && rsiD >= 80) || (dir === -1 && rsiD <= 20)) add('Chart', 'warn', `Daily RSI ${rsiD.toFixed(0)}: ${dir === 1 ? 'overbought' : 'oversold'}`, 'Momentum is stretched; the next move is often a pause.');

    // Score
    room = roomToLevel(snap, plan, stopDist, basis);
    scoreRes = scoreSetup(featuresFromSnapshot(snap, plan, {
      rrNet: rr ? rr.rrNet : NaN,
      roomR: room.roomR,
      stopAtr: planOk && isNum(atrT) ? stopDist / atrT : NaN,
      spreadShare,
    }), rules);
    if (isNum(room.roomR) && room.roomR < 1 && plan.target != null) {
      const line = `${dir === 1 ? 'Resistance' : 'Support'} at ${px(room.level)} is only ${room.roomR.toFixed(1)}R from entry`;
      add('Chart', 'warn', line, 'Price may stall before your target: CAUTION at best.');
      if (rules.stretch) caps.push(`${line}, before your target`);
    }
  }

  // ---- Verdict --------------------------------------------------------------
  const count = (s) => checks.filter((c) => c.status === s).length;
  const warnings = count('warn');
  let verdict;
  let reason;
  if (count('stop')) { verdict = 'STOP'; reason = checks.find((c) => c.status === 'stop').title; }
  else if (count('block')) { verdict = 'NO_TRADE'; reason = checks.find((c) => c.status === 'block').title; }
  else if (scoreRes && !pending && scoreRes.score < cfg.minScoreToTrade) { verdict = 'NO_TRADE'; reason = `Low-quality setup (score ${scoreRes.score}/100). Most losses come from marginal trades like this.`; }
  else if (count('wait')) { verdict = 'WAIT'; reason = checks.find((c) => c.status === 'wait').title; }
  else if (!scoreRes) { verdict = 'CAUTION'; reason = 'Chart conditions could not be checked'; }
  else if (scoreRes.score < cfg.goScore || caps.length || warnings > cfg.maxWarningsForGo) {
    verdict = 'CAUTION';
    const trendCap = caps.find((c) => c.startsWith('Against the '));
    reason = trendCap || (scoreRes.score < cfg.goScore
      ? `Grade ${scoreRes.grade} setup (score ${scoreRes.score}/100; your GO bar is ${cfg.goScore})`
      : caps[0] || `${warnings} warnings to respect`);
  } else { verdict = 'GO'; reason = `All checks passed, setup score ${scoreRes.score}/100`; }

  let suggestedLots = sizing && sizing.lots ? sizing.lots : 0;
  // A WAIT on a setup that would then be CAUTION gets the CAUTION size, so the
  // number shown is the one that applies once the wait is over.
  const cautionLater = verdict === 'WAIT' && (!scoreRes || scoreRes.score < cfg.goScore || caps.length > 0 || warnings > cfg.maxWarningsForGo);
  let halved = false;
  if ((verdict === 'CAUTION' || cautionLater) && suggestedLots) {
    const half = stepFloor(suggestedLots / 2, spec.lotStep);
    if (half >= spec.minLot) { suggestedLots = half; halved = true; } else hints.push(`Half size is below the ${spec.minLot} minimum lot: at ${spec.minLot} you take full risk on a CAUTION setup.`);
  }
  if (['STOP', 'NO_TRADE'].includes(verdict)) suggestedLots = 0;
  if (scoreRes && scoreRes.score < cfg.goScore && verdict !== 'STOP') {
    // A market with no dollar or yen driver (US30, EURGBP) has nothing weak there.
    const weak = scoreRes.components.filter((c) => c.pts < c.max * 0.5 && !(pending && c.key === 'plan') && c.detail !== 'no single driver').map((c) => c.label.charAt(0).toLowerCase() + c.label.slice(1));
    if (weak.length) hints.push(`Weak spots: ${weak.join(', ')}.`);
  }

  const expiry = verdictExpiry({ nowMs, spec, ms, cfg, high: ahead });
  const lvPivots = snap && snap.pivots ? Object.fromEntries(Object.entries(snap.pivots).map(([k, v]) => [k, typeof v === 'number' && !['cprWidthPct'].includes(k) ? lv(v) : v])) : null;
  const day = snap && snap.day && snap.day.isToday ? snap.day : null;
  return {
    verdict,
    verdictLabel: VERDICTS[verdict].label,
    verdictTitle: VERDICTS[verdict].title,
    reason,
    expires: { at: expiry.at, local: at(expiry.at), why: expiry.why },
    trackRecord: trackRecordFor({ verdict, horizon: plan.horizon, rrNet: rr ? rr.rrNet : null }),
    caps,
    plan,
    sweep: sweep ? { ...sweep, pending } : null,
    symbol: { code: spec.code, name: spec.name, kind: spec.kind, proxy: spec.proxy || null },
    spec: { contractSize: spec.contractSize, unit: spec.unit, digits: spec.digits, pip: spec.pip, spread: spec.spread, leverage: spec.leverage, minLot: spec.minLot, lotStep: spec.lotStep, kind: spec.kind, quote: spec.quote, base: spec.base, feed: spec.feed },
    name: spec.name,
    price: snap?.price,
    brokerPrice: hasData && basis != null ? snap.price - basis : null,
    basis,
    dayChangePct: snap?.dayChangePct,
    account: { currency: ccy, balance: cfg.balance, quoteToAcct: q2a },
    asOf: { epochMs: nowMs, local: localStamp(nowMs, tz, nowMs), tz, ny: ms.nyTime, fxDate: ms.fxDate },
    session: ms,
    score: scoreRes ? scoreRes.score : null,
    grade: scoreRes ? scoreRes.grade : null,
    components: scoreRes ? scoreRes.components : [],
    checks,
    sizing: sizing ? { ...sizing, suggestedLots, halved } : null,
    rr,
    costs,
    discipline: br,
    levels: hasData ? {
      terms: basis == null ? 'futures' : 'yours',
      pivots: lvPivots,
      swing: { resistance: snap.swing.resistance.map((l) => ({ ...l, price: lv(l.price) })), support: snap.swing.support.map((l) => ({ ...l, price: lv(l.price) })) },
      day: day ? { ...day, open: lv(day.open), high: lv(day.high), low: lv(day.low), last: lv(day.last), asiaHigh: lv(day.asiaHigh), asiaLow: lv(day.asiaLow), prev: null } : null,
      hi52: lv(snap.daily.hi52),
      lo52: lv(snap.daily.lo52),
      atr: { daily: snap.daily.atr, m15: snap.m15 ? snap.m15.atr : null },
      nextLevelAgainst: room.level,
    } : null,
    timeframes: hasData ? {
      longTerm: snap.daily.longTerm.label,
      daily: snap.daily.medium.label,
      h1: snap.h1 ? snap.h1.trend.label : null,
      m15: snap.m15 ? snap.m15.trend.label : null,
      m5: snap.m5 ? snap.m5.trend.label : null,
    } : null,
    backdrop: hasData ? { driver: snap.driver || null, vix: snap.vix || null } : null,
    events: evs.filter((e) => e.eff === 'high' || e.eff === 'medium').map((e) => ({ title: e.title, currency: e.currency, at: e.at, impact: e.eff, source: e.source, approxTime: !!e.approxTime, forecast: e.forecast, previous: e.previous })),
    tags: hasData ? snap.tags : [],
    hints: [...new Set(hints)],
    rulesAsOf: RULES_AS_OF,
  };
}

/** Fetch, analyse and evaluate in one call. */
export async function checkTrade(client, { plan, config, journal, nowMs = Date.now() }) {
  const ctx = await gatherContext(client, plan, nowMs, config);
  const snapshot = buildSnapshot(ctx);
  return evaluateTrade({ plan, snapshot, ctx, config, journal, nowMs });
}
