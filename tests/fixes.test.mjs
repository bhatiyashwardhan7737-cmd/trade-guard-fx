// The rules added in version 1.1, each on a hand-made market so the score and the
// situation are exact. The first block is the acceptance list the fixes were written to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';

const ny = (date, time) => E.zonedEpoch(date, time, E.NY);
const iso = (ms) => new Date(ms).toISOString();
const OVERLAP = ny('2026-12-08', '10:00'); // Tuesday: London and New York both open
const LONDON = ny('2026-12-08', '05:00'); // Tuesday: London only
const cfg = { balance: 100000, timeZone: 'America/New_York' };
const NO_NEWS = { calendar: { events: [] } };
const TREND = (state) => ({ state, label: E.TREND_LABELS[state] });
const news = (at, title = 'CPI m/m', currency = 'USD') => ({ extraEvents: [{ time: iso(at), title, currency, impact: 'high' }] });

/** A market with nothing in the way: no levels, calm VIX, no news. Override what a test is about. */
function market(symbol, price, o = {}) {
  const spec = E.resolveInstrument(symbol);
  const atr15 = o.atr15 ?? 9;
  return {
    spec, name: spec.name, horizon: 'intraday', nowMs: o.nowMs ?? OVERLAP, dataErrors: [], usdTo: { JPY: 160 }, price, basis: 0, dataTime: null, dayChangePct: 0.1, tags: [],
    daily: {
      medium: TREND(o.daily ?? 0), longTerm: TREND(o.longTerm ?? 0), rsi: 50, atr: atr15 * 10, atrPct: 2, atrPctile: 50, distEma20Atr: 0, hi52: NaN, lo52: NaN,
    },
    swing: { resistance: o.resistance ? [{ price: o.resistance }] : [], support: o.support ? [{ price: o.support }] : [] },
    pivots: {},
    day: { isToday: true, open: o.dayOpen ?? price - 1, high: NaN, low: NaN },
    m15: { trend: TREND(o.m15 ?? 0), rsi: o.rsi ?? 60, atr: atr15, ema21: price - (o.stretch ?? 0) * atr15 },
    h1: { trend: TREND(0), atr: atr15 * 1.6 },
    hours: o.hours || null,
    driver: spec.driver ? { label: spec.driver.symbol === 'DXY' ? 'Dollar index (DXY)' : 'USDJPY (yen)', price: 104, changePct: 0.1, trend: TREND(o.dollar ?? 0), bias: o.dollarToday ?? 0, sign: spec.driver.sign, symbol: spec.driver.symbol } : undefined,
    vix: { level: 15, label: 'normal', percentile1y: 40, changePct: 0, spike: false },
  };
}
const check = (plan, snapshot, { nowMs = OVERLAP, config = {}, ctx = NO_NEWS, ...rest } = {}) => E.evaluateTrade({ plan, snapshot, ctx, config: { ...cfg, ...config }, nowMs, ...rest });
const has = (r, status, re) => r.checks.some((c) => c.status === status && re.test(c.title));
const titles = (r) => `${r.verdict} ${r.score}: ${r.checks.map((c) => `[${c.status}] ${c.title}`).join(' | ')}`;

/** Hourly bars ending with the given [o, h, l, c] candles; the last one closes at `end`. Quiet bars first. */
function hoursUntil(end, candles, { quiet = 3762, atr = 14, forming = null } = {}) {
  const first = Array.from({ length: 30 }, () => [quiet, quiet + 4, quiet - 4, quiet]);
  const all = [...first, ...candles];
  const bars = all.map(([o, h, l, c], i) => ({ t: end / 1000 - (all.length - i) * 3600, o, h, l, c }));
  if (forming) bars.push({ t: end / 1000, o: forming[0], h: forming[1], l: forming[2], c: forming[3] });
  return { bars, atr: bars.map(() => atr), time: null };
}

// ---------------------------------------------------------------------------
// The acceptance list
// ---------------------------------------------------------------------------

const goldBuy = { symbol: 'XAUUSD', side: 'buy' };

test('1. gold buy, score 66, daily trend and dollar both against: NO TRADE', () => {
  const snap = market('XAUUSD', 3763, { daily: -1, m15: 2, dollar: 2, dollarToday: 2, resistance: 4000, atr15: 5 });
  const r = check({ ...goldBuy, entry: 3763, stop: 3760, target: 3775 }, snap);
  assert.equal(r.score, 66, titles(r));
  assert.equal(r.verdict, 'NO_TRADE', titles(r));
  assert.match(r.reason, /^Against the daily trend and the dollar/);
  assert.equal(r.sizing.suggestedLots, 0);
});

test('2. gold buy, score 66, daily trend against, dollar neutral: CAUTION at best', () => {
  const snap = market('XAUUSD', 3763, { daily: -1, m15: 2, dollar: 0, resistance: 4000, nowMs: LONDON });
  const r = check({ ...goldBuy, entry: 3763, stop: 3735, target: 3825 }, snap, { nowMs: LONDON });
  assert.equal(r.score, 66, titles(r));
  assert.equal(r.verdict, 'CAUTION', titles(r));
  assert.match(r.reason, /Against the daily trend \(downtrend\): CAUTION at best/);
  assert.equal(r.sizing.halved, true);
  // The same plan with the trend gone passes, so the trend is what held it back.
  const free = check({ ...goldBuy, entry: 3763, stop: 3735, target: 3825 }, market('XAUUSD', 3763, { daily: 1, m15: 2, dollar: 0, resistance: 4000, nowMs: LONDON }), { nowMs: LONDON });
  assert.equal(free.verdict, 'GO', titles(free));
});

const END = ny('2026-12-08', '10:00');
const sweepPlan = { symbol: 'XAUUSD', side: 'buy', setup: 'sweep', level: 3754, target: 3800 };
const withTrend = (price, hours) => market('XAUUSD', price, { daily: 1, m15: 2, dollar: -1, dollarToday: -1, hours });

test('3. sweep below 3,754, the hour closes at 3,734: not GO', () => {
  const r = check(sweepPlan, withTrend(3735, hoursUntil(END, [[3760, 3761, 3730, 3734]])), { nowMs: END + 2 * 60000 });
  assert.equal(r.verdict, 'NO_TRADE', titles(r)); // 20 dollars is over 1 ATR (14): a real break
  assert.match(r.reason, /closed 1\.4 ATR below 3,754\.00: a real break/);
  // With a wider ATR the same close is inside the limit: then it waits for the next candle.
  const w = check(sweepPlan, withTrend(3735, hoursUntil(END, [[3760, 3761, 3730, 3734]], { atr: 25 })), { nowMs: END + 2 * 60000 });
  assert.equal(w.verdict, 'WAIT', titles(w));
  assert.ok(w.hints.some((h) => /next 1-hour candle closes at 11:00/.test(h)), w.hints.join(' | '));
});

test('4. sweep below 3,754, the hour closes at 3,757, trend with it: confirmed, and the other checks decide', () => {
  const hours = hoursUntil(END, [[3760, 3761, 3745, 3757]]);
  const r = check(sweepPlan, withTrend(3758, hours), { nowMs: END + 2 * 60000 });
  assert.ok(has(r, 'pass', /^Sweep of 3,754\.00 confirmed: the 1-hour candle that closed at 10:00/), titles(r));
  assert.equal(r.plan.entry, 3758, 'entry is the current price');
  assert.equal(r.plan.stop, 3743.6, 'stop 0.1 ATR beyond the low of 3,745');
  assert.ok(Math.abs(r.rr.rr - 42 / 14.4) < 1e-9, 'reward:risk from the current price');
  assert.equal(r.verdict, 'GO', titles(r));
  // The other checks still decide: news in 20 minutes makes it WAIT.
  assert.equal(check(sweepPlan, withTrend(3758, hours), { nowMs: END + 2 * 60000, config: news(END + 22 * 60000) }).verdict, 'WAIT');
});

test('5. sell, score 88, stretched 3.5 ATR: WAIT', () => {
  const snap = market('EURUSD', 1.084, { daily: -2, m15: -2, dollar: 2, dollarToday: 2, rsi: 26, atr15: 0.0006, stretch: -3.5, dayOpen: 1.09 });
  const plan = { symbol: 'EURUSD', side: 'sell', entry: 1.084, stop: 1.085, target: 1.08212 };
  const r = check(plan, snap, {});
  assert.equal(r.score, 88, titles(r));
  assert.equal(r.verdict, 'WAIT', titles(r));
  assert.match(r.reason, /^Stretched on the 15-minute chart: price is 3\.5 ATR below/);
  assert.equal(check(plan, market('EURUSD', 1.084, { daily: -2, m15: -2, dollar: 2, dollarToday: 2, rsi: 26, atr15: 0.0006, stretch: -2.9, dayOpen: 1.09 })).verdict, 'GO');
});

test('6. open gold sell, CPI in 30 minutes: close or cancel, with the time', () => {
  const at = ny('2026-12-10', '08:30');
  const run = (kind, mins, stop = 3800) => E.manageTrade({ trade: { symbol: 'XAUUSD', side: 'sell', entry: 3790, stop, kind }, calendar: { events: [] }, config: { ...cfg, timeZone: 'Asia/Kolkata', ...news(at) }, nowMs: at - mins * 60000 });
  const m = run(null, 30);
  assert.equal(m.status, 'ACT');
  assert.match(m.title, /^Close this trade or cancel this order before 19:00/);
  assert.ok(m.notes.some((n) => /worse/.test(n)), 'warns that the stop can fill at a worse price');
  assert.match(run('trade', 60).title, /^Close this trade before 19:00/); // the first minute of the alert
  assert.match(run('order', 59).title, /^Cancel this order before 19:00/);
  assert.equal(run('trade', 61).status, 'OK');
  // After it: nothing new until one full 1-hour candle has closed, 10:00 New York = 20:30 in India.
  const after = run('trade', -20);
  assert.equal(after.status, 'WAIT');
  assert.match(after.title, /before 20:30/);
  assert.equal(run('trade', -90).status, 'OK');
  assert.ok(run('trade', -20, null).notes.some((n) => /no stop-loss/.test(n)));
  assert.match(E.formatManage([m]), /This tool never does\./);
});

test('7. no WAIT verdict mentions leaving a pending order', () => {
  const quiet = market('XAUUSD', 3763, { daily: 1, m15: 1, dollar: -1 });
  const plan = { ...goldBuy, entry: 3763, stop: 3753, target: 3785 };
  const loss = { id: 'a', symbol: 'EURUSD', side: 'long', entry: 1.09, stop: 1.088, lots: 0.1, entryTime: iso(OVERLAP - 40 * 60000), exitTime: iso(OVERLAP - 10 * 60000), exit: 1.088, pnl: -20 };
  const waits = {
    'away from the entry': check({ ...goldBuy, entry: 3735, stop: 3725, target: 3790 }, quiet),
    stretched: check(plan, market('XAUUSD', 3763, { daily: 1, m15: 1, stretch: 4 })),
    news: check(plan, quiet, { config: news(OVERLAP + 10 * 60000) }),
    rollover: check(plan, quiet, { nowMs: ny('2026-12-08', '16:57') }),
    closed: check(plan, quiet, { nowMs: ny('2026-12-12', '10:00') }),
    cooldown: check(plan, quiet, { journal: [loss] }),
    'unconfirmed sweep': check(sweepPlan, withTrend(3760, hoursUntil(END, [[3762, 3764, 3758, 3760]])), { nowMs: END + 60000 }),
  };
  for (const [name, r] of Object.entries(waits)) {
    assert.equal(r.verdict, 'WAIT', `${name}: ${titles(r)}`);
    const text = E.formatCheck(r, { verbose: true });
    assert.doesNotMatch(text.replace('Do not leave a limit order.', ''), /pending order|limit order|resting order/i, name);
    assert.match(text, /^Valid until /m, name);
  }
  const away = waits['away from the entry'].checks.find((c) => / ATR from your entry /.test(c.title));
  assert.equal(away.detail, 'Set a price alert and run the check again when it triggers. Do not leave a limit order.');
  // A swing trade checked while the market is shut used to be told about pending orders too.
  const shut = check({ ...plan, horizon: 'swing' }, { ...quiet, horizon: 'swing' }, { nowMs: ny('2026-12-12', '10:00') });
  assert.doesNotMatch(E.formatCheck(shut, { verbose: true }), /pending order/i);
});

test('8. US30 runs, with its own spread, contract, hours and no dollar driver', () => {
  const snap = market('US30', 49200, { daily: 1, m15: 1, atr15: 70 });
  const plan = { symbol: 'US30', side: 'buy', entry: 49200, stop: 49100, target: 49400 };
  const r = check(plan, snap);
  assert.ok(['GO', 'CAUTION'].includes(r.verdict), titles(r));
  assert.equal(r.spec.spread, 2.5);
  assert.equal(r.sizing.lots, 9.7, '1% of 100,000 at 102.5 points a lot, in steps of 0.1');
  assert.equal(r.components.find((c) => c.key === 'driver').detail, 'no single driver');
  const mine = check(plan, { ...snap, spec: E.resolveInstrument('US30', { instruments: { US30: { spread: 4, contractSize: 5 } } }) }, { config: { instruments: { US30: { spread: 4, contractSize: 5 } } } });
  assert.equal(mine.spec.spread, 4);
  assert.equal(mine.sizing.lots, 1.9);
  for (const name of ['US30', 'us30.cash', 'DJ30', 'WS30', 'Wall Street 30', 'YM1!', 'OANDA:US30_USD', 'DJI']) assert.equal(E.instrumentCode(name), 'US30', name);
  assert.equal(E.fmtDistance(snap.spec, 102.5), '103 points');
  const hints = check({ ...plan, side: 'sell', stop: 49300, target: 49000 }, snap).hints.join(' ');
  assert.match(hints, /Weak spots: daily trend/);
  assert.doesNotMatch(hints, /dollar/, 'US30 has no dollar driver, so the dollar is no weak spot');
  const note = (basis) => check(plan, { ...snap, basis }).checks.filter((c) => /your platform/i.test(c.title)).map((c) => `${c.title}. ${c.detail}`).join(' ');
  assert.match(note(0.2), /^Your platform and the chart data show the same price\./);
  assert.match(note(40), /^Levels converted to your platform's prices\. .* above your price by 40 points/);
});

// ---------------------------------------------------------------------------
// The rest of each fix
// ---------------------------------------------------------------------------

test('trend rule: the yen counts as the driver for GBPJPY; a swing trade answers to both trends', () => {
  const s = market('GBPJPY', 210, { daily: -2, dollar: -1, atr15: 0.1 }); // USDJPY falling: the yen is strong
  const r = check({ symbol: 'GBPJPY', side: 'buy', entry: 210, stop: 209.7, target: 210.8 }, s);
  assert.ok(has(r, 'block', /^Against the daily trend and the yen/), titles(r));
  const swing = { symbol: 'XAUUSD', side: 'buy', horizon: 'swing', entry: 3763, stop: 3660, target: 4100 };
  const long = check(swing, { ...market('XAUUSD', 3763, { longTerm: -1, daily: 1 }), horizon: 'swing' });
  assert.notEqual(long.verdict, 'GO');
  assert.ok(has(long, 'warn', /^Against the long-term trend \(downtrend\)/), titles(long));
  assert.equal(E.againstTrend(market('XAUUSD', 3763, { daily: 0, dollar: 2 }), 1, 'intraday'), null, 'no clear trend: the dollar alone does not block');
});

test('a high score cannot lift a counter-trend trade to GO', () => {
  for (const daily of [-1, -2]) {
    const r = check({ ...goldBuy, entry: 3763, stop: 3750, target: 3800 }, market('XAUUSD', 3763, { daily, m15: 2, dollar: -2, dollarToday: -2 }), { config: { goScore: 10, minScoreToTrade: 5, maxWarningsForGo: 99 } });
    assert.equal(r.verdict, 'CAUTION', titles(r));
  }
});

test('scan and analyze name the limit a check would put on each side', () => {
  const limit = (o, dir, horizon = 'intraday') => { const l = E.limitFor(market('XAUUSD', 3763, o), dir, horizon, E.resolveConfig(cfg)); return l && [l.verdict, l.why]; };
  assert.deepEqual(limit({ daily: -1, dollar: 2, dollarToday: 2 }, 1), ['NO_TRADE', 'against the daily trend and the dollar']);
  assert.deepEqual(limit({ daily: -1 }, 1), ['CAUTION', 'against the daily trend']);
  assert.equal(limit({ daily: -1, dollar: 2, dollarToday: 2 }, -1), null);
  assert.deepEqual(limit({ daily: 1, stretch: 3.2 }, 1), ['WAIT', 'stretched on the 15-minute chart']);
  assert.equal(limit({ daily: 1, stretch: 3.2 }, 1, 'swing'), null);
});

test('momentum: no points above RSI 75 for a buy or below 25 for a sell', () => {
  const pts = (dir, rsi) => E.scoreSetup({ horizon: 'intraday', dir, htf: TREND(0), ttf: TREND(0), driverState: null, rsi, timing: 5 }).components.find((c) => c.key === 'momentum').pts;
  assert.deepEqual([60, 72, 75, 75.1, 80].map((x) => pts(1, x)), [10, 6, 6, 0, 0]);
  assert.deepEqual([40, 28, 25, 24.9, 20].map((x) => pts(-1, x)), [10, 6, 6, 0, 0]);
});

test('a level before the target at under 1R is CAUTION at best', () => {
  const plan = { ...goldBuy, entry: 3763, stop: 3753, target: 3790 };
  const o = { daily: 2, m15: 2, dollar: -2, dollarToday: -2 };
  const near = check(plan, market('XAUUSD', 3763, { ...o, resistance: 3771 }));
  assert.equal(near.verdict, 'CAUTION', titles(near));
  assert.match(near.reason, /^Resistance at 3,771\.00 is only 0\.8R from entry/);
  assert.equal(check(plan, market('XAUUSD', 3763, { ...o, resistance: 3774 })).verdict, 'GO');
});

test('after high-impact news, entries wait for one full 1-hour candle', () => {
  const plan = { ...goldBuy, entry: 3763, stop: 3753, target: 3790 };
  const snap = market('XAUUSD', 3763, { daily: 1, m15: 1, dollar: -1 });
  const at = (release, now) => check(plan, snap, { nowMs: ny('2026-12-10', now), config: news(ny('2026-12-10', release)) });
  assert.equal(at('08:30', '08:50').verdict, 'WAIT'); // over 15 minutes after: version 1.0 allowed this
  const r = at('08:30', '09:59');
  assert.equal(r.verdict, 'WAIT');
  assert.ok(r.hints.some((h) => /Re-check after 10:00/.test(h)), r.hints.join(' | '));
  assert.notEqual(at('08:30', '10:00').verdict, 'WAIT');
  assert.equal(at('14:00', '14:59').verdict, 'WAIT');
  assert.notEqual(at('14:00', '15:00').verdict, 'WAIT'); // a release on the hour: that candle is the full one
});

test('every verdict expires: 30 minutes, the next news blackout, or the session end', () => {
  const plan = { ...goldBuy, entry: 3763, stop: 3753, target: 3790 };
  const snap = market('XAUUSD', 3763, { daily: 1 });
  const left = (time, config) => { const now = ny('2026-12-08', time); const r = check(plan, snap, { nowMs: now, config }); return [Math.round((r.expires.at - now) / 60000), r.expires.why]; };
  assert.deepEqual(left('10:00'), [30, '30 minutes']);
  assert.deepEqual(left('11:50'), [10, 'London closes']);
  assert.deepEqual(left('10:00', news(ny('2026-12-08', '10:45'))), [15, 'news blackout for USD CPI m/m']);
  for (const p of [{ ...plan, stop: undefined }, { ...plan, horizon: 'swing' }]) assert.ok(check(p, snap).expires.at > OVERLAP);
  assert.ok(E.evaluateTrade({ plan, snapshot: null, ctx: NO_NEWS, config: cfg, nowMs: OVERLAP }).expires, 'also without market data');
});

test('sweep: an open candle never confirms, and one that has closed but is still loading does not either', () => {
  const back = [3752, 3760, 3747, 3758];
  const closedBelow = [[3760, 3761, 3746, 3750]];
  const open = check(sweepPlan, withTrend(3758, hoursUntil(END, closedBelow, { forming: back })), { nowMs: END + 40 * 60000 });
  assert.equal(open.verdict, 'WAIT', titles(open));
  assert.match(open.reason, /^Not confirmed: the last 1-hour candle closed at 3,750\.00, below 3,754\.00/);
  const hours = hoursUntil(END, [...closedBelow, back]);
  assert.equal(E.sweepState({ hours: hours.bars, level: 3754, dir: 1, atr: 14, nowMs: END + 5 * 60000, dataMs: END - 8 * 60000 }).state, 'waiting', 'futures prices run ten minutes behind');
  const s = E.sweepState({ hours: hours.bars, level: 3754, dir: 1, atr: 14, nowMs: END + 5 * 60000 });
  assert.equal(s.state, 'confirmed');
  assert.equal(s.extreme, 3746, 'the low of the whole visit, not of the last candle');
});

test('sweep: stages', () => {
  const st = (candles, o = {}) => E.sweepState({ hours: hoursUntil(END, candles, o).bars, level: 3754, dir: 1, atr: 14, nowMs: (o.now ?? END) + 60000 });
  const hunt = [3760, 3761, 3745, 3757];
  const quiet = [3758, 3762, 3756, 3760];
  assert.equal(st([quiet]).state, 'untouched');
  assert.equal(st([quiet], { forming: [3758, 3759, 3750, 3751] }).throughNow, true);
  assert.equal(st([hunt, quiet, quiet]).state, 'confirmed');
  assert.equal(st([hunt, quiet, quiet, quiet, quiet]).state, 'late');
  assert.deepEqual([st([hunt], { forming: [3757, 3758, 3744, 3750] })].map((s) => [s.state, s.retaken, s.extreme]), [['waiting', true, 3744]], 'past the low again: start over');
  assert.equal(st([[3760, 3761, 3730, 3739], hunt]).state, 'broken', 'a close 1.1 ATR past stays a break, even if the next candle comes back');
  assert.equal(st(Array.from({ length: 24 }, () => [3753, 3756, 3750, 3755])).state, 'unclear');
  // The mirror, for a sell above a high.
  const sell = E.sweepState({ hours: hoursUntil(END, [[3762, 3776, 3761, 3766]]).bars, level: 3770, dir: -1, atr: 14, nowMs: END + 60000 });
  assert.deepEqual([sell.state, sell.extreme], ['confirmed', 3776]);
});

test('sweep: a wider stop of your own is kept, a tighter one is moved beyond the sweep', () => {
  const snap = withTrend(3758, hoursUntil(END, [[3760, 3761, 3745, 3757]]));
  assert.equal(check({ ...sweepPlan, stop: 3735 }, snap, { nowMs: END + 60000 }).plan.stop, 3735);
  assert.equal(check({ ...sweepPlan, stop: 3750 }, snap, { nowMs: END + 60000 }).plan.stop, 3743.6);
});

test('sweep: needs the level, and your platform\'s price for futures data; no data is WAIT, never GO', () => {
  assert.throws(() => E.normalizePlan({ symbol: 'XAUUSD', side: 'buy', setup: 'sweep' }), /needs the level/);
  const blind = check(sweepPlan, { ...withTrend(3758, hoursUntil(END, [[3760, 3761, 3745, 3757]])), basis: null }, { nowMs: END + 60000 });
  assert.equal(blind.verdict, 'WAIT', titles(blind));
  assert.match(blind.reason, /without your platform's price/);
  assert.equal(E.evaluateTrade({ plan: sweepPlan, snapshot: null, ctx: NO_NEWS, config: cfg, nowMs: END }).verdict, 'WAIT');
  // The level is the user's price; the candles are futures, 12 dollars higher here.
  const shifted = hoursUntil(END, [[3772, 3773, 3757, 3769]], { quiet: 3774 });
  const r = check(sweepPlan, { ...withTrend(3770, shifted), basis: 12 }, { nowMs: END + 60000 });
  assert.ok(has(r, 'pass', /confirmed/), titles(r));
  assert.deepEqual([r.plan.entry, r.plan.stop], [3758, 3743.6]);
});

test('the new rules are not settings: nothing in the config turns them off', () => {
  const snap = market('XAUUSD', 3763, { daily: -1, m15: 2, dollar: 2, dollarToday: 2 });
  const r = check({ ...goldBuy, entry: 3763, stop: 3753, target: 3800 }, snap, { config: { rules: { trend: false }, trend: false, RULES: {} } });
  assert.equal(r.verdict, 'NO_TRADE');
  assert.ok(Object.isFrozen(E.RULES));
  assert.deepEqual(Object.values(E.RULES), [true, true, true]);
  assert.ok(!('rules' in E.DEFAULT_CONFIG));
});

test('US30 trading hours: the usual break, or the broker\'s own', () => {
  const us30 = E.resolveInstrument('US30');
  const own = E.resolveInstrument('US30', { instruments: { US30: { hours: '09:30-16:00' } } });
  assert.equal(E.marketState(ny('2026-12-08', '17:30'), us30).state, 'daily-break');
  assert.equal(E.marketState(ny('2026-12-08', '09:00'), us30).open, true);
  const shut = E.marketState(ny('2026-12-08', '09:00'), own);
  assert.equal(shut.open, false);
  assert.equal(shut.reopensAt, ny('2026-12-08', '09:30'));
  assert.equal(E.marketState(ny('2026-12-11', '16:30'), own).reopensAt, ny('2026-12-14', '09:30'), 'Friday evening to Monday morning');
});

test('journal: followed and ignored trades are reported apart, in R', () => {
  const t = (id, verdictAtEntry, pnl, extra = {}) => ({ id, symbol: 'EURUSD', side: 'long', entry: 1.087, stop: 1.085, lots: 0.01, entryTime: iso(ny('2026-12-01', '09:00')), exitTime: iso(ny('2026-12-01', '11:00')), exit: 1.09, pnl, verdictAtEntry, ...extra });
  const s = E.journalStats([
    t('1', 'GO', 4, { scoreAtEntry: 80 }), t('2', 'CAUTION', -2, { scoreAtEntry: 66 }), t('3', 'WAIT', -2, { scoreAtEntry: 50 }), t('4', 'NO_TRADE', -2, { scoreAtEntry: 40 }),
    t('5', null, 2), t('6', 'GO', -2, { scoreAtEntry: 70, followedVerdict: false }), // the user's own answer wins
  ], { accountCurrency: 'USD', timeZone: 'America/New_York' });
  assert.deepEqual(s.skill, {
    followed: { trades: 2, winRate: 50, avgR: 0.5, pnl: 2 },
    ignored: { trades: 3, winRate: 0, avgR: -1, pnl: -6 },
    unchecked: { trades: 1, winRate: 100, avgR: 1, pnl: 2 },
  });
  assert.deepEqual(Object.fromEntries(s.byScore.map((g) => [g.key, g.trades])), { '75+': 1, '65-74': 2, '45-64': 1, 'under 45': 1, unknown: 1 });
  const text = E.formatStats(s);
  assert.match(text, /Followed the skill: 2 trades, 50% won, \+0\.5R average, \$2\.00 \| Ignored the skill: 3 trades, 0% won, -1R average, -\$6\.00 \| Not checked: 1 trade/);
});
