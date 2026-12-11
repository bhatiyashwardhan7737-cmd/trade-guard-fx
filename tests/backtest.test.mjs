// The backtester's mechanics: how a trade is walked, what it costs, how results
// are summarised, and a full run on synthetic hourly prices.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';
import {
  walk, nightsBetween, swapPerNight, summarize, verdictOf, prepareInstrument, makeContext, entryBar, analyse, toMarkdown, mulberry32,
} from '../skills/trade-guard-fx/scripts/backtest.mjs';

const bar = (o, h, l, c) => ({ o, h, l, c });

test('walk: the stop counts first when one hour touches both', () => {
  const hours = [bar(100, 101, 99, 100), bar(100, 105, 97, 101), bar(101, 102, 100, 101)];
  const r = walk(hours, 0, 2, 1, 98, 104, { slip: 0.5 });
  assert.equal(r.reason, 'stop');
  assert.equal(r.h, 1);
  assert.equal(r.px, 98);
  assert.equal(r.slip, 0.5);
  const s = walk(hours, 0, 2, -1, 102, 96);
  assert.equal(s.reason, 'stop'); // short: the high reached 105 first, same hour as the low
  assert.equal(s.px, 102);
});

test('walk: gaps fill at the open through a stop, at the target through a target', () => {
  const gapDown = [bar(100, 100.5, 99.5, 100), bar(97, 97.5, 96, 97)];
  const a = walk(gapDown, 0, 1, 1, 98, 104, { slip: 0.5 });
  assert.deepEqual([a.reason, a.px, a.slip], ['stop (gap)', 97, 0]);
  const gapUp = [bar(100, 100.5, 99.5, 100), bar(106, 107, 105, 106)];
  const b = walk(gapUp, 0, 1, 1, 98, 104);
  assert.deepEqual([b.reason, b.px], ['target (gap)', 104]);
  const flat = [bar(100, 100.5, 99.5, 100), bar(100, 100.4, 99.6, 100.2)];
  const c = walk(flat, 0, 1, 1, 98, 104);
  assert.deepEqual([c.reason, c.px, c.h], ['time', 100.2, 1]);
  const exit = walk(flat, 0, 1, 1, 98, 104, { exitAt: (h) => h === 0 });
  assert.deepEqual([exit.reason, exit.px], ['exit rule', 100]);
});

test('swap: nights, the triple-swap day, and the same estimate as the live checks', () => {
  // Mon..Fri, Mon, Tue: entered Monday, out the next Monday = 5 nights, Wednesday counted three times.
  assert.deepEqual(nightsBetween([1, 2, 3, 4, 5, 1, 2], 0, 5, 3), { nights: 5, triple: 1, charged: 7 });
  assert.deepEqual(nightsBetween([1, 2, 3, 4, 5, 1, 2], 4, 5, 5), { nights: 1, triple: 1, charged: 3 }); // oil: Friday
  assert.deepEqual(nightsBetween([1, 2], 1, 1, 3), { nights: 0, triple: 0, charged: 0 });
  const spec = E.resolveInstrument('EURUSD');
  const per = swapPerNight(spec, 1, 1.1);
  assert.ok(Math.abs(per - (1.1 * (2.0 - 4.0 - 1.5)) / 36500) < 1e-12);
  const live = E.swapForHold({ spec, side: 'long', lots: 1, price: 1.1, nights: 1, startMs: Date.parse('2026-12-07T15:00:00Z'), quoteToAcct: 1, cfg: E.resolveConfig({}) });
  assert.ok(Math.abs(live.perNight / spec.contractSize - per) < 1e-12);
});

test('summarize: win rate, expectancy, profit factor and a month-block interval', () => {
  const t = (netR, month, k) => ({ netR, grossR: netR + 0.1, costR: 0.1, swapR: 0, hours: 5, entryDate: `2026-${month}-10`, exitBar: `2026-${month}-1${k}T00:00:00Z` });
  const trades = [];
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    trades.push(t(2, mm, 1), t(-1, mm, 2), t(-1, mm, 3));
  }
  const s = summarize(trades);
  assert.equal(s.n, 36);
  assert.equal(s.months, 12);
  assert.equal(s.winRatePct, 33.33);
  assert.equal(s.expectancyR, 0);
  assert.equal(s.profitFactor, 1);
  assert.equal(s.worstLosingStreak, 2);
  // Every month is identical, so resampling months cannot move the mean.
  assert.deepEqual(s.ci95R, [0, 0]);
  assert.equal(verdictOf(s), 'too few trades to judge');
  assert.equal(verdictOf({ n: 150, ci95R: [0.01, 0.2] }), 'positive after costs (95% interval above zero)');
  assert.equal(verdictOf({ n: 150, ci95R: [0.001, 0.2] }), 'barely above zero after costs (95% interval starts at +0.001R, which can be luck)');
  assert.equal(verdictOf({ n: 150, ci95R: [-0.2, -0.01] }), 'negative after costs (95% interval below zero)');
  assert.deepEqual(summarize([]), { n: 0 });
});

// ---------------------------------------------------------------------------
// A full run on synthetic hourly prices
// ---------------------------------------------------------------------------

/** Hourly bars on FX trading hours (Sunday 17:00 to Friday 17:00 New York), trending in waves. */
function syntheticHours(days, { start = Date.parse('2025-01-05T22:00:00Z'), p0 = 1.1, vol = 0.0012, seed = 11 } = {}) {
  const rng = mulberry32(seed);
  const bars = [];
  let p = p0;
  let k = 0;
  for (let t = start; bars.length < days * 24; t += 3600e3) {
    const z = E.zoned(t, E.NY);
    if ((z.weekday === 5 && z.minutes >= 17 * 60) || z.weekday === 6 || (z.weekday === 0 && z.minutes < 17 * 60)) continue;
    const drift = 0.0002 * Math.sin((2 * Math.PI * k) / (24 * 90)); // trends that turn every few weeks, with pullbacks
    const o = p;
    const c = o * (1 + drift + vol * (rng() - 0.5) * 2);
    const h = Math.max(o, c) * (1 + vol * rng() * 0.6);
    const l = Math.min(o, c) * (1 - vol * rng() * 0.6);
    bars.push({ t: Math.floor(t / 1000), o, h, l, c, v: 0 });
    p = c;
    k++;
  }
  return bars;
}

test('a full run on synthetic prices produces sane trades and a complete report', () => {
  const spec = E.resolveInstrument('EURUSD');
  const x = prepareInstrument(spec, syntheticHours(420));
  assert.ok(x.n >= 410 && x.n <= 421, `trading days: ${x.n}`);
  // Each trading day's close is its last hourly close.
  for (const k of [100, 200, 300]) assert.equal(x.d.c[k], x.hours[x.last[k]].c);
  // Swing entries wait out the rollover hours: 19:00 New York.
  assert.equal(x.hours[entryBar(x, 250)].ny, 19 * 60);

  const ctx = makeContext(null, null);
  const { res, trades } = analyse([x], ctx);
  const S = res.swing.strategies;
  for (const id of ['trend_pullback', 'breakout_20d', 'rsi2_meanrev', 'random_entry', 'any_day']) assert.ok(S[id].all.n > 0, `${id} has trades`);
  assert.ok(S.any_day.all.n > 300);
  for (const id of ['london_breakout', 'session_trend', 'random_session']) assert.ok(res.intraday.strategies[id].all.n > 0, `${id} has trades`);
  for (const t of [...trades.swing, ...trades.intraday]) {
    assert.ok(Number.isFinite(t.netR) && Number.isFinite(t.grossR), `${t.strategy} R is finite`);
    assert.ok(t.costR > 0 && t.score >= 0 && t.score <= 100);
    if (t.part === 'intraday') assert.equal(t.nights, 0);
  }
  // A stop-out costs about 1R once the spread is in R; a 2R target nets less than 2R.
  const stopped = trades.swing.find((t) => t.reason === 'stop' && t.strategy === 'any_day' && t.swapR === 0);
  assert.ok(stopped && stopped.netR < -1 && stopped.netR > -1.1);
  const won = trades.swing.find((t) => t.reason === 'target' && t.strategy === 'any_day');
  assert.ok(won && won.netR < 2 && won.netR > 1.7);
  // A closer target wins more often.
  const sweep = res.targets.swingAnyDay;
  assert.ok(sweep[0].winRatePct > sweep[sweep.length - 1].winRatePct);
  // Deterministic.
  const again = analyse([prepareInstrument(spec, syntheticHours(420))], ctx).res;
  assert.equal(again.swing.strategies.random_entry.all.expectancyR, S.random_entry.all.expectancyR);

  const md = toMarkdown({
    generatedAt: '2026-12-08T00:00:00Z', data: { instruments: [{ code: 'EURUSD', firstDay: x.d.date[0], lastDay: x.d.date[x.n - 1] }] },
    failed: [], assumptions: { spreads: { EURUSD: '1.2 pips' }, commission: 'none', slippage: 'x', swap: 'y', swingEntry: 'z', intradayExit: 'w', biases: [] }, ...res,
  });
  for (const h of ['## Swing trades', '## Intraday trades', '## Win rate vs target', '## What a small account can take', '## Assumptions and biases']) assert.ok(md.includes(h), h);
  assert.ok(!/NaN|undefined/.test(md), 'no NaN or undefined in the report');
});
