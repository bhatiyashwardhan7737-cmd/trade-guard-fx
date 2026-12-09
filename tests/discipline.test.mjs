import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';

const ny = (date, time) => E.zonedEpoch(date, time, E.NY);
const iso = (ms) => new Date(ms).toISOString();
const cfg = { balance: 1000, accountCurrency: 'USD', timeZone: 'America/New_York' };
const closed = (id, entryMs, exitMs, pnl, extra = {}) => ({
  id, symbol: 'EURUSD', side: 'long', horizon: 'intraday', entry: 1.087, stop: 1.085, lots: 0.01,
  entryTime: iso(entryMs), exitTime: iso(exitMs), exit: 1.085, pnl, ...extra,
});

test('daily loss limit: RED until the trading day rolls at 17:00 New York', () => {
  const j = [closed('a', ny('2026-12-08', '09:00'), ny('2026-12-08', '09:30'), -35)];
  const red = E.circuitBreaker(j, cfg, ny('2026-12-08', '16:30'));
  assert.equal(red.status, 'RED');
  assert.equal(red.allowedRisk, 0);
  assert.match(red.reasons[0].msg, /Daily loss limit/);
  const next = E.circuitBreaker(j, cfg, ny('2026-12-08', '17:30'));
  assert.equal(next.status, 'AMBER'); // new day, but over half of the weekly limit is used
  assert.equal(next.metrics.fxDate, '2026-12-09');
});

test('trade count: a trade opened after 17:00 New York counts for the next day', () => {
  const j = [
    closed('x', ny('2026-12-07', '18:30'), ny('2026-12-07', '19:00'), 1),
    closed('y', ny('2026-12-08', '03:00'), ny('2026-12-08', '03:20'), 1),
    closed('z', ny('2026-12-08', '09:00'), ny('2026-12-08', '09:20'), 1),
  ];
  assert.equal(E.circuitBreaker(j, cfg, ny('2026-12-08', '10:00')).status, 'RED');
  assert.equal(E.circuitBreaker(j, cfg, ny('2026-12-08', '18:00')).status, 'GREEN');
});

test('a loss starts a 30-minute cooldown', () => {
  const j = [closed('a', ny('2026-12-08', '09:00'), ny('2026-12-08', '09:30'), -5)];
  const b = E.circuitBreaker(j, cfg, ny('2026-12-08', '09:40'));
  assert.equal(b.status, 'WAIT');
  assert.match(b.reasons[0].msg, /until 10:00/);
  assert.equal(E.circuitBreaker(j, cfg, ny('2026-12-08', '10:05')).status, 'GREEN');
});

test('two losses in a row in a day: RED', () => {
  const j = [
    closed('a', ny('2026-12-08', '03:00'), ny('2026-12-08', '03:30'), -4),
    closed('b', ny('2026-12-08', '05:00'), ny('2026-12-08', '05:30'), -4),
  ];
  assert.equal(E.circuitBreaker(j, cfg, ny('2026-12-08', '09:00')).status, 'RED');
});

test('open risk counts against the limits and caps the next trade', () => {
  const open = { id: 'o', symbol: 'XAUUSD', side: 'long', entry: 3800, stop: 3780, lots: 0.01, entryTime: iso(ny('2026-12-08', '08:00')) };
  const b = E.circuitBreaker([open], cfg, ny('2026-12-08', '12:00'));
  assert.equal(b.metrics.openTrades, 1);
  assert.equal(b.metrics.openRisk, 20); // $20 x 1 oz
  assert.equal(b.allowedRisk, 10); // the 1% rule still binds
  const big = { ...open, id: 'p', stop: 3770 }; // another $30
  assert.equal(E.circuitBreaker([open, big], cfg, ny('2026-12-08', '12:00')).status, 'RED'); // $50 = 5% open risk
});

test('P&L is computed from prices when not given, with the yen converted', () => {
  const t = { symbol: 'USDJPY', side: 'long', entry: 160, exit: 160.5, lots: 0.1, entryTime: iso(ny('2026-12-08', '09:00')), exitTime: iso(ny('2026-12-08', '11:00')) };
  // 50 pips x 0.1 lot = 5,000 yen at 160.5 = $31.15
  assert.equal(Number(E.tradePnl(t, cfg).toFixed(2)), 31.15);
  assert.equal(Number(E.tradePnl({ ...t, quoteToAcct: 1 / 160 }, cfg).toFixed(2)), 31.25);
});

test('journal stats: win rate, expectancy in R and the breakdowns', () => {
  const d = (k) => ny('2026-12-0' + (1 + k), '09:00');
  const j = [
    closed('1', d(0), d(0) + 3600e3, 4, { setup: 'breakout' }),
    closed('2', d(1), d(1) + 3600e3, -2, { setup: 'breakout', mistakes: ['moved stop'] }),
    closed('3', d(2), d(2) + 3600e3, 4, { setup: 'pullback', followedPlan: true }),
    closed('4', d(3), d(3) + 3600e3, -2, { setup: 'pullback', followedPlan: false }),
  ];
  const s = E.journalStats(j, cfg);
  assert.equal(s.trades, 4);
  assert.equal(s.winRate, 50);
  assert.equal(s.netPnl, 4);
  assert.equal(s.payoff, 2);
  assert.equal(s.profitFactor, 2);
  assert.equal(s.expectancyR, 0.5); // risk $2 a trade: +2R, -1R, +2R, -1R
  assert.equal(s.maxDrawdown, 2);
  assert.equal(s.mistakes[0].mistake, 'moved stop');
  assert.ok(s.notes.some((n) => /too few/.test(n)));
});
