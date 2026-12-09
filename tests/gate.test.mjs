import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';

const ny = (date, time) => E.zonedEpoch(date, time, E.NY);
const iso = (ms) => new Date(ms).toISOString();
const NOW = ny('2026-12-08', '10:00'); // Tuesday, London / New York overlap
const cfg = { balance: 10000, timeZone: 'America/New_York' };
const noNews = { calendar: { events: [] } };

// ---------------------------------------------------------------------------
// Verdict precedence without market data
// ---------------------------------------------------------------------------

const evalNoData = (plan, { nowMs = NOW, journal = [], config = cfg, ctx = noNews } = {}) =>
  E.evaluateTrade({ plan, snapshot: null, ctx, config, journal, nowMs });
const eurLong = { symbol: 'EURUSD', side: 'long', entry: 1.0870, stop: 1.0845, target: 1.0930 };

test('a missing or misplaced stop is NO TRADE', () => {
  assert.equal(evalNoData({ ...eurLong, stop: undefined }).verdict, 'NO_TRADE');
  assert.equal(evalNoData({ ...eurLong, stop: 1.0890 }).verdict, 'NO_TRADE');
  assert.equal(evalNoData({ ...eurLong, target: 1.0850 }).verdict, 'NO_TRADE');
  assert.equal(evalNoData({ ...eurLong, target: 1.0880 }).verdict, 'NO_TRADE'); // R:R under 1 after costs
  assert.equal(evalNoData({ ...eurLong, lots: 0.015 }).verdict, 'NO_TRADE'); // not a lot step
});

test('the discipline breaker outranks everything: STOP', () => {
  const loss = { id: 'a', symbol: 'EURUSD', side: 'long', entry: 1.09, stop: 1.08, lots: 1, entryTime: iso(ny('2026-12-08', '03:00')), exitTime: iso(ny('2026-12-08', '04:00')), exit: 1.087, pnl: -350 };
  const r = evalNoData({ ...eurLong, stop: undefined }, { journal: [loss] });
  assert.equal(r.verdict, 'STOP');
});

test('timing: rollover and weekend are WAIT for a day trade, not for a swing trade', () => {
  assert.equal(evalNoData(eurLong, { nowMs: ny('2026-12-08', '17:30') }).verdict, 'WAIT');
  const sat = ny('2026-12-12', '10:00');
  assert.equal(evalNoData(eurLong, { nowMs: sat }).verdict, 'WAIT');
  assert.notEqual(evalNoData({ ...eurLong, horizon: 'swing', stop: 1.0800, target: 1.1050 }, { nowMs: sat }).verdict, 'WAIT');
});

test('high-impact news in the next 30 minutes is WAIT; later in the day it is a warning with a countdown', () => {
  const soon = { extraEvents: [{ time: iso(NOW + 20 * 60000), title: 'Test CPI', currency: 'USD', impact: 'high' }] };
  const r = evalNoData(eurLong, { config: { ...cfg, ...soon } });
  assert.equal(r.verdict, 'WAIT');
  assert.match(r.reason, /Test CPI/);
  const later = { extraEvents: [{ time: iso(NOW + 4 * 3600e3), title: 'Test CPI', currency: 'USD', impact: 'high' }] };
  const r2 = evalNoData(eurLong, { config: { ...cfg, ...later } });
  assert.notEqual(r2.verdict, 'WAIT');
  assert.ok(r2.checks.some((c) => c.status === 'warn' && /^High-impact news in 4 h: USD Test CPI at /.test(c.title)), r2.checks.map((c) => c.title).join(' | '));
  // Dollar news matters for gold too, but it does not block a yen cross's euro neighbour.
  const jpyNews = { extraEvents: [{ time: iso(NOW + 20 * 60000), title: 'BOJ', currency: 'JPY', impact: 'high' }] };
  assert.notEqual(evalNoData(eurLong, { config: { ...cfg, ...jpyNews } }).verdict, 'WAIT');
});

test('the suggested target is the nearest one that meets your minimum R:R after costs', () => {
  // 25 pips at risk for 30 to gain: 1.2 before costs, under the 1.5 minimum.
  const r = evalNoData({ ...eurLong, target: 1.0900 });
  const hint = r.hints.find((h) => h.startsWith('For R:R 1.5 after costs'));
  assert.ok(hint, r.hints.join(' | '));
  const target = Number(hint.match(/\(([\d.]+)\)/)[1]);
  const short = (t) => evalNoData({ ...eurLong, target: t }).checks.some((c) => /below your minimum/.test(c.title));
  assert.equal(target, 1.09105); // 1.5 x 25 pips + 2.5 x the 1.2-pip spread = 40.5 pips
  assert.ok(!short(target), `${target} should meet the minimum`);
  assert.ok(short(1.09104), 'one tick closer should not');
  // With the stop inside the spread, the stop is what needs changing: no target is suggested.
  const tight = evalNoData({ ...eurLong, stop: 1.08695, target: 1.0873 });
  assert.equal(tight.verdict, 'NO_TRADE');
  assert.ok(!tight.hints.some((h) => h.startsWith('For R:R')), tight.hints.join(' | '));
});

test('$200 account: gold at 0.01 lot with a $10 stop is NO TRADE, with the stop that would fit', () => {
  const r = evalNoData({ symbol: 'XAUUSD', side: 'long', entry: 3800, stop: 3790, target: 3825 }, { config: { balance: 200 } });
  assert.equal(r.verdict, 'NO_TRADE');
  assert.match(r.reason, /smallest position \(0\.01 lot\) risks \$10\.30/);
  assert.match(r.checks.find((c) => c.status === 'block').detail, /within \$1\.90/);
  assert.equal(r.sizing.suggestedLots, 0);
});

test('$200 account: EURUSD with a 20-pip stop is allowed at 0.01 lot with an over-budget warning', () => {
  const r = evalNoData({ symbol: 'EURUSD', side: 'long', entry: 1.0870, stop: 1.0850, target: 1.0920 }, { config: { balance: 200 } });
  assert.equal(r.sizing.lots, 0.01);
  assert.ok(r.checks.some((c) => c.status === 'warn' && /a little over your \$2\.00 budget/.test(c.title)));
  assert.ok(['CAUTION', 'GO'].includes(r.verdict));
});

test('your own lot size is checked against the budget, with the same tolerance', () => {
  assert.equal(evalNoData({ ...eurLong, lots: 1 }).verdict, 'NO_TRADE'); // $262 risk vs $100
  const r = evalNoData({ ...eurLong, lots: 0.4 }); // $104.80: within 10%
  assert.notEqual(r.verdict, 'NO_TRADE');
  assert.ok(r.checks.some((c) => /a little over/.test(c.title)));
});

test('a valid plan without chart data is CAUTION, never GO, at half size', () => {
  const r = evalNoData(eurLong);
  assert.equal(r.verdict, 'CAUTION');
  assert.equal(r.sizing.lots, 0.38);
  assert.equal(r.sizing.suggestedLots, 0.19);
  assert.equal(r.sizing.halved, true);
});

test('swing: swap and the weekend are counted', () => {
  const r = evalNoData({ symbol: 'XAUUSD', side: 'long', horizon: 'swing', entry: 3800, stop: 3700, target: 4050, holdNights: 5 }, { nowMs: ny('2026-12-09', '10:00') });
  assert.ok(r.checks.some((c) => /^Swap for 5 nights \(incl\. 1 triple-swap night\)/.test(c.title)));
  assert.ok(r.checks.some((c) => /over a weekend/.test(c.title)));
  assert.ok(r.costs.swapCost > 0);
});

// ---------------------------------------------------------------------------
// Full run on a synthetic market
// ---------------------------------------------------------------------------

function fxDates(endDate, count) {
  const out = [];
  for (let d = endDate; out.length < count; d = E.addDays(d, -1)) {
    const wd = E.weekdayOf(d);
    if (wd >= 1 && wd <= 5) out.unshift(d);
  }
  return out;
}

/** Trading days with a steady drift and a 25-day wave, ending just after a pullback turns up. */
function dailySeries(dates, base, drift) {
  const px = (i) => base * Math.exp(drift * i) * (1 + 0.012 * Math.sin((2 * Math.PI * (i - 21.5)) / 25));
  const pad = base * 0.003;
  return dates.map((date, i) => {
    const o = px(i - 1);
    const c = px(i);
    return { t: Math.floor(E.fxDayStart(date) / 1000), o, h: Math.max(o, c) + pad, l: Math.min(o, c) - pad, c, v: 0, date };
  });
}

/** Five-minute bars for the last days, walking from each day's open to its close. */
function fiveMinute(daily, nowMs, days = 3) {
  const out = [];
  const n = 288;
  for (const d of daily.slice(-days)) {
    const start = E.fxDayStart(d.date);
    for (let j = 0; j < n && start + j * 300e3 < nowMs; j++) {
      const p0 = d.o + ((d.c - d.o) * j) / n;
      const p1 = d.o + ((d.c - d.o) * (j + 1)) / n;
      const w = d.o * 0.00012;
      out.push({ t: Math.floor((start + j * 300e3) / 1000), o: p0, h: Math.max(p0, p1) + w, l: Math.min(p0, p1) - w, c: p1, v: 0 });
    }
  }
  return out;
}

function syntheticContext(rawPlan, nowMs = NOW) {
  const plan = E.normalizePlan(rawPlan);
  const spec = E.resolveInstrument(plan.symbol);
  const today = E.fxDate(nowMs);
  const daily = dailySeries(fxDates(today, 320), 1.08, 0.0009);
  const intra = fiveMinute(daily, nowMs);
  const last = intra[intra.length - 1];
  const t = daily[daily.length - 1];
  t.c = last.c; // today's bar is still forming
  t.h = Math.max(t.h, ...intra.filter((b) => b.t * 1000 >= E.fxDayStart(today)).map((b) => b.h));
  t.l = Math.min(t.l, ...intra.filter((b) => b.t * 1000 >= E.fxDayStart(today)).map((b) => b.l));
  const meta = { price: last.c, time: last.t, gmtoffset: 0 };
  const dxy = dailySeries(fxDates(today, 260), 104, -0.0006); // the dollar falling: good for EURUSD longs
  const vix = fxDates(today, 260).map((date, i) => ({ t: Math.floor(E.fxDayStart(date) / 1000), o: 15, h: 15.5, l: 14.5, c: 15 + 0.3 * Math.sin(i / 7), v: 0, date }));
  return {
    plan, cfg: E.resolveConfig(cfg), spec, nowMs,
    daily: { meta, bars: daily },
    intra: { meta, bars: intra },
    driver: { meta: { price: dxy[dxy.length - 1].c, time: last.t }, bars: dxy },
    vix: { meta: { price: vix[vix.length - 1].c }, bars: vix },
    usdTo: {}, calendar: { events: [] }, errors: [],
  };
}

test('synthetic uptrend: a with-trend long passes; a short against it is flagged and scores lower', () => {
  const probe = syntheticContext({ symbol: 'EURUSD', side: 'long', entry: 1 });
  const snap = E.buildSnapshot(probe);
  assert.ok(snap.daily && snap.m15 && snap.day, 'snapshot has daily, 15-minute and today');
  assert.ok(snap.daily.medium.state >= 1, `daily trend ${snap.daily.medium.label}`);
  const price = snap.price;
  const atr = snap.m15.atr;
  const long = { symbol: 'EURUSD', side: 'long', entry: price, stop: price - 1.5 * atr, target: price + 4 * atr };
  const r = E.evaluateTrade({ plan: long, snapshot: snap, ctx: probe, config: cfg, nowMs: NOW });
  assert.ok(['GO', 'CAUTION'].includes(r.verdict), `${r.verdict}: ${r.reason}`);
  assert.ok(r.score >= 55, `score ${r.score}`);
  assert.ok(r.sizing.suggestedLots > 0);
  assert.ok(r.levels.pivots && r.timeframes.m15 && r.backdrop.driver);
  assert.equal(r.levels.terms, 'yours'); // a currency pair: chart prices are the broker's

  const short = { symbol: 'EURUSD', side: 'short', entry: price, stop: price + 1.5 * atr, target: price - 4 * atr };
  const s = E.evaluateTrade({ plan: short, snapshot: snap, ctx: probe, config: cfg, nowMs: NOW });
  assert.ok(s.score < r.score, `short ${s.score} vs long ${r.score}`);
  assert.notEqual(s.verdict, 'GO');
  if (snap.daily.medium.state >= 2) assert.ok(s.checks.some((c) => /Against the daily trend/.test(c.title)));

  const text = E.formatCheck(r, { verbose: true });
  assert.match(text, /VERDICT: (GO|CAUTION)/);
  assert.match(text, /not investment advice/);
});

test('chasing: price far from your entry is WAIT, and a target already passed is NO TRADE', () => {
  const probe = syntheticContext({ symbol: 'EURUSD', side: 'long', entry: 1 });
  const snap = E.buildSnapshot(probe);
  const p = snap.price;
  const atr = snap.m15.atr;
  const far = E.evaluateTrade({ plan: { symbol: 'EURUSD', side: 'long', entry: p - 2 * atr, stop: p - 4 * atr, target: p + 4 * atr }, snapshot: snap, ctx: probe, config: cfg, nowMs: NOW });
  assert.equal(far.verdict, 'WAIT');
  // Entry 100 pips under the market, 30-pip stop, 80-pip target: the target is already behind the price.
  const done = E.evaluateTrade({ plan: { symbol: 'EURUSD', side: 'long', entry: p - 0.0100, stop: p - 0.0130, target: p - 0.0020 }, snapshot: snap, ctx: probe, config: cfg, nowMs: NOW });
  assert.equal(done.verdict, 'NO_TRADE');
  assert.match(done.reason, /past your target/);
});

test('futures proxies: levels stay in futures terms until you give your platform\'s price', () => {
  const probe = syntheticContext({ symbol: 'XAUUSD', side: 'long', entry: 1 });
  const snap = E.buildSnapshot(probe);
  assert.equal(snap.basis, null);
  const withPrice = syntheticContext({ symbol: 'XAUUSD', side: 'long', entry: 1, brokerPrice: 1.0 });
  const snap2 = E.buildSnapshot(withPrice);
  assert.ok(Math.abs(snap2.basis - (snap2.price - 1.0)) < 1e-12);
});
