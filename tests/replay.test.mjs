// The replay: how it counts trades, what it calls a pass, and the guards that
// keep it from seeing the future. No network and no price files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';
import { PARTS, VERSIONS, RULESETS, summary, tradesOf, passes } from '../skills/trade-guard-fx/scripts/replay.mjs';
import { walkTrade, targetDistance, makeReferences, contextAt, prepareMarket } from '../skills/trade-guard-fx/scripts/lib/replay-market.mjs';

const version = (id) => VERSIONS.find((v) => v.id === id);

test('the parts of the history follow each other and never overlap', () => {
  const list = Object.values(PARTS);
  for (const [from, to] of list) assert.ok(from <= to, `${from} to ${to}`);
  for (let i = 1; i < list.length; i++) assert.equal(list[i][0], E.addDays(list[i - 1][1], 1), 'the next part starts the day after');
  assert.deepEqual(Object.keys(PARTS), ['build', 'choose', 'locked', 'fresh']);
});

test('only the replay can switch a rule off, and "all" switches none off', () => {
  assert.deepEqual(RULESETS.none, { trend: false, stretch: false, news: false });
  assert.deepEqual(RULESETS.all, { trend: true, stretch: true, news: true });
});

test('summary: share won, average R and a range that resamples whole weeks', () => {
  const trades = [];
  for (let w = 0; w < 30; w++) for (const R of [1, 1, -1]) trades.push({ R, date: E.addDays('2026-01-05', 7 * w) });
  const s = summary(trades);
  assert.equal(s.n, 90);
  assert.equal(s.winPct, 66.7);
  assert.equal(s.avgR, 0.333);
  assert.deepEqual([s.lo, s.hi], [0.333, 0.333], 'every week is the same, so resampling weeks changes nothing');
  assert.deepEqual(summary([]), { n: 0 });
});

test('one trade at a time per market, the best score first; markets do not block each other', () => {
  const row = (sym, e, exit, R, score, dir = 1) => ({ sym, e, dir, date: '2026-01-06', hold: [[R, exit, 'target']], flat: [[R, exit, 'target']], verdicts: { none: [[0, score]], all: [[0, score]] } });
  const rows = [
    row('EURUSD', 10, 14, 1, 70),
    row('EURUSD', 10, 12, -1, 80, -1), // same hour, higher score: this one is taken
    row('EURUSD', 12, 15, 1, 90), // the first is still open at 12
    row('EURUSD', 13, 16, 1, 66),
    row('XAUUSD', 11, 13, 1, 66),
  ];
  const taken = tradesOf(version('old'), rows, 0);
  assert.deepEqual(taken.map((t) => [t.sym, t.R]), [['EURUSD', -1], ['EURUSD', 1], ['XAUUSD', 1]]);
  // A verdict other than GO is not a trade, and a trade that would have to close before it opens is not one either.
  assert.equal(tradesOf(version('old'), [{ ...rows[0], verdicts: { none: [[1, 99]] } }], 0).length, 0);
  assert.equal(tradesOf(version('all'), [{ ...rows[0], flat: [null] }], 0).length, 0);
});

test('the pass marks: 60% won, the whole range above zero, 100 trades, better than random', () => {
  const random = { n: 5000, winPct: 45, avgR: -0.1, lo: -0.12, hi: -0.08 };
  const good = { n: 140, winPct: 61, avgR: 0.2, lo: 0.03, hi: 0.35 };
  const all = (s) => Object.values(passes(s, random)).every(Boolean);
  assert.equal(all(good), true);
  assert.equal(all({ ...good, winPct: 59.9 }), false);
  assert.equal(all({ ...good, lo: -0.01 }), false, 'a range that includes zero proves nothing');
  assert.equal(all({ ...good, n: 99 }), false);
  assert.equal(all({ ...good, avgR: -0.11 }), false);
  assert.equal(all({ n: 0 }), false);
});

const bar = (o, h, l, c) => ({ o, h, l, c });

test('a trade counts the stop first, fills gaps at the open, and pays exactly 1R at 1:1 after the spread', () => {
  const both = [bar(100, 106, 94, 101)];
  assert.deepEqual(walkTrade(both, 0, 0, 1, 95, 105, { slip: 0.5 }), { h: 0, px: 94.5, why: 'stop' });
  const gap = [bar(100, 101, 99, 100), bar(92, 93, 91, 92)];
  assert.deepEqual(walkTrade(gap, 0, 1, 1, 95, 105, { slip: 0.5 }), { h: 1, px: 92, why: 'stop (gap)' });
  const up = [bar(100, 101, 99, 100), bar(109, 110, 108, 109)];
  assert.equal(walkTrade(up, 0, 1, 1, 95, 105).px, 105, 'a gap past the target never pays more than the target');
  // A resting order that fills inside the hour cannot claim a target touched in that same hour.
  assert.equal(walkTrade([bar(103, 106, 99, 101)], 0, 0, 1, 95, 105, { filledInside: true }).why, 'time');
  const [dist, spread] = [10, 0.35];
  assert.ok(Math.abs((targetDistance(1, dist, spread) - spread) / (dist + spread) - 1) < 1e-12);
});

// Two weeks of hourly bars on FX hours.
function hourly(days, p0 = 1.1) {
  const bars = [];
  for (let t = Date.parse('2026-06-01T04:00:00Z'); bars.length < days * 24; t += 3600e3) {
    const z = E.zoned(t, E.NY);
    if ((z.weekday === 5 && z.minutes >= 1020) || z.weekday === 6 || (z.weekday === 0 && z.minutes < 1020)) continue;
    const c = p0 + 0.001 * Math.sin(bars.length / 9);
    bars.push({ t: t / 1000, o: c, h: c + 0.0004, l: c - 0.0004, c, v: 0 });
  }
  return bars;
}

test('no look-ahead: the check sees closed candles only, and the price is the next open', () => {
  const spec = E.resolveInstrument('EURUSD');
  const x = prepareMarket(E, spec, hourly(20));
  const refs = { dollar: () => null, yen: () => null, vix: () => null };
  const m = 200;
  const ctx = contextAt(x, m, refs, null);
  const now = ctx.nowMs / 1000;
  assert.equal(now, x.hours[m].t + 3600);
  assert.ok(ctx.intra.bars.every((b) => b.t + 3600 <= now), 'every hourly candle has closed');
  assert.equal(ctx.daily.meta.price, x.hours[m + 1].o);
  const today = ctx.daily.bars.at(-1);
  assert.equal(today.c, x.hours[m].c, 'today\'s bar stops at the last closed hour');
  const later = { ...x, hours: x.hours.map((b, i) => (i > m + 1 ? { ...b, o: 9, h: 9, l: 9, c: 9 } : b)) };
  assert.deepEqual(contextAt(later, m, refs, null), ctx, 'changing the future changes nothing');
});

test('no look-ahead: the replay refuses a daily bar dated a day early', () => {
  const midnight = (date) => E.zonedEpoch(date, '00:00', E.NY) / 1000;
  const good = { t: midnight('2026-07-07'), date: '2026-07-07', o: 1, h: 1, l: 1, c: 1 };
  assert.doesNotThrow(() => makeReferences(E, { dxyDaily: [good], vixDaily: [good] }));
  assert.throws(() => makeReferences(E, { dxyDaily: [{ ...good, date: '2026-07-06' }], vixDaily: [good] }), /dated 2026-07-06 but starts on 2026-07-07/);
});
