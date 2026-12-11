// Tests for the side panel's pure helpers: prices and money as traders read
// them, the symbol on the open tab, the price ladder and the session strip.
// No browser and no network. (extension/lib/platform.js is browser-only.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dealerPrice, cleanNum, money, moneySigned, pct, tidy, ordinal, distance, moveUnit } from '../extension/lib/format.js';
import { detectFromTab } from '../extension/lib/symbols.js';
import { ladderRows } from '../extension/lib/ladder.js';
import { sessionStrip } from '../extension/lib/sessions.js';

const SPECS = {
  EURUSD: { kind: 'fx', digits: 5, pip: 0.0001 },
  USDJPY: { kind: 'fx', digits: 3, pip: 0.01 },
  XAUUSD: { kind: 'metal', digits: 2, pip: 0.1 },
  XAGUSD: { kind: 'metal', digits: 3, pip: 0.01 },
  USOIL: { kind: 'energy', digits: 2, pip: 0.01 },
  US30: { kind: 'index', digits: 2, pip: 1 },
};

// The visible parts of a dealer price: big figure | pips | pipette.
const parts = (html) => [...html.matchAll(/<span class="dp-(big|pips|pt)" aria-hidden="true">([^<]*)<\/span>/g)].map((m) => m[2]);

test('prices split the way a dealing screen shows them, with the full price for screen readers', () => {
  assert.deepEqual(parts(dealerPrice(SPECS.EURUSD, 1.0872)), ['1.08', '72', '0']);
  assert.deepEqual(parts(dealerPrice(SPECS.USDJPY, 160.723)), ['160.', '72', '3']);
  assert.deepEqual(parts(dealerPrice(SPECS.XAUUSD, 3797.2)), ['3,79', '7.2', '0']);
  assert.deepEqual(parts(dealerPrice(SPECS.XAGUSD, 45.23)), ['45.', '23', '0']);
  assert.deepEqual(parts(dealerPrice(SPECS.USOIL, 81.82)), ['81.', '82']);
  assert.match(dealerPrice(SPECS.XAUUSD, 3797.2), /<span class="sr-only">3,797.20<\/span>/);
  assert.equal(dealerPrice(SPECS.EURUSD, NaN), '–');
});

test('typed numbers are read the way people type them', () => {
  assert.equal(cleanNum('3,794.50'), '3794.50');
  assert.equal(cleanNum('1,0870'), '1.0870', 'a decimal comma');
  assert.equal(cleanNum(' $1,234 '), '1234');
  assert.equal(cleanNum('−4.20'), '-4.20', 'a true minus');
  assert.equal(cleanNum('12'), '12');
});

test('money and percentages: currency signs, yen without decimals, a true minus', () => {
  assert.equal(money(1234.5, 'USD'), '$1,234.50');
  assert.equal(money(-400, 'EUR'), '−€400.00');
  assert.equal(money(1250, 'JPY'), '¥1,250');
  assert.equal(money(450, 'AED'), 'AED 450.00');
  assert.equal(moneySigned(12.4), '+$12.40');
  assert.equal(moneySigned(-8), '−$8.00');
  assert.equal(pct(0.4213), '+0.42%');
  assert.equal(tidy('Loss -$2.00 (-0.4%)'), 'Loss −$2.00 (−0.4%)');
  assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 22, 63, 92, 111].map(ordinal),
    ['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '22nd', '63rd', '92nd', '111th']);
});

test('US30 is counted in index points, never in pips or dollars', () => {
  assert.deepEqual(moveUnit(SPECS.US30), { size: 1, label: 'point' });
  assert.equal(distance(SPECS.US30, 142.4), '+142');
  assert.equal(distance(SPECS.US30, -1250), '−1,250');
  assert.equal(distance(SPECS.US30, -2.5), '−2.5', 'a spread keeps its decimal');
  assert.deepEqual(moveUnit({ ...SPECS.XAUUSD, code: 'XAUUSD' }), { size: 1, label: '$1 move' });
});

test('ladder distances: signed pips for currencies, signed dollars for metals and oil', () => {
  assert.equal(distance(SPECS.EURUSD, 0.002), '+20.0');
  assert.equal(distance(SPECS.EURUSD, 0.0123), '+123', 'whole pips from 100');
  assert.equal(distance(SPECS.USDJPY, -0.15), '−15.0');
  assert.equal(distance(SPECS.XAUUSD, -10), '−10.00');
});

test('the market on the open tab is found on common chart and quote sites', () => {
  const d = (url, title = '') => detectFromTab({ url, title });
  const tv = d('https://www.tradingview.com/chart/abc/?symbol=OANDA%3AXAUUSD', 'XAUUSD 3,791.20 ▲ +0.42% Unnamed');
  assert.equal(tv.symbol, 'XAUUSD');
  assert.equal(tv.source, 'TradingView');
  assert.equal(tv.price, 3791.2, 'the platform price from the tab title');
  assert.equal(d('https://www.tradingview.com/symbols/FX-EURUSD/').symbol, 'EURUSD');
  assert.equal(d('https://www.investing.com/currencies/gbp-jpy').symbol, 'GBPJPY');
  assert.equal(d('https://www.investing.com/commodities/crude-oil').symbol, 'USOIL');
  assert.equal(d('https://www.investing.com/indices/us-30').symbol, 'US30');
  assert.equal(d('https://www.investing.com/indices/us-spx-500'), null, 'an index it does not cover');
  assert.equal(d('https://www.tradingview.com/chart/abc/?symbol=TVC%3ADJI').symbol, 'US30');
  assert.equal(d('https://finance.yahoo.com/quote/GC=F/').symbol, 'XAUUSD');
  assert.equal(d('https://www.google.com/finance/quote/EUR-USD').symbol, 'EURUSD');
  assert.equal(d('https://www.fxstreet.com/rates-charts/usdjpy').symbol, 'USDJPY');
  const mt = d('https://trade.mql5.com/trade', 'XAGUSD, H1');
  assert.equal(mt.symbol, 'XAGUSD');
  assert.equal(mt.confidence, 'low', 'a window title is only a hint');
  assert.equal(d('https://example.com/', 'hello'), null);
});

// A EURUSD short, shaped like an evaluateTrade() result.
function eurusdShort(extra = {}) {
  return {
    price: 1.0861,
    brokerPrice: null,
    plan: { side: 'short', entry: 1.0858, stop: 1.0878, target: 1.0818 },
    levels: {
      terms: 'platform',
      pivots: { R2: 1.09018, R1: 1.08845, P: 1.0858, S1: 1.08444, S2: 1.0818, pdh: 1.0878, pdl: 1.08389, pdc: 1.08672 },
      swing: { resistance: [{ price: 1.08845, touches: 2 }], support: [{ price: 1.07956, touches: 1 }] },
      hi52: 1.12, lo52: 1.07956,
      day: { open: 1.08672, high: 1.08719, low: 1.0858, asiaHigh: 1.08719, asiaLow: 1.0858, asiaComplete: false },
      atr: { daily: 0.0057, m15: 0.0004 },
      nextLevelAgainst: 1.08444,
      ...extra,
    },
  };
}

test('the ladder: plan rows among the levels, highest first, levels on the plan merged into it', () => {
  const rows = ladderRows(eurusdShort());
  assert.deepEqual(rows.map((x) => x.price), [...rows.map((x) => x.price)].sort((a, b) => b - a));
  const kind = (k) => rows.find((x) => x.kind === k);
  assert.deepEqual(kind('stop').labels, ['Your stop', 'Previous day high']);
  assert.deepEqual(kind('entry').labels.slice(0, 2), ['Your entry', 'Pivot']);
  assert.deepEqual(kind('target').labels, ['Your target', 'S2']);
  assert.equal(kind('target').r.toFixed(2), '2.00', 'R counts in the trade\'s direction');
  assert.equal(kind('stop').r.toFixed(2), '-1.00');
  assert.ok(rows.some((x) => x.labels.join() === 'R1,Swing high, 2 touches'), 'levels at one price share a row');
  assert.ok(!rows.some((x) => x.price === 1.12), 'the 52-week high is far outside the window');
});

test('the ladder keeps the level a check names when rows are capped', () => {
  const rows = ladderRows(eurusdShort(), { maxRows: 8 });
  assert.equal(rows.length, 8);
  assert.ok(rows.some((x) => x.price === 1.08444), 'S1, the next level against the trade, stays');
  for (const k of ['target', 'entry', 'stop', 'now']) assert.ok(rows.some((x) => x.kind === k), `${k} stays`);
  assert.ok(!rows.some((x) => x.price === 1.09018), 'R2, beyond the stop, goes first');
});

test('the ladder is not drawn from futures prices', () => {
  assert.deepEqual(ladderRows(eurusdShort({ terms: 'futures' })), []);
});

const at = (iso) => Date.parse(iso);
const round = (segs) => segs.map((g) => [+g.left.toFixed(1), +g.width.toFixed(1)]);

test('session strip, Dubai on a Wednesday: London and New York open, rollover just before 02:00', () => {
  const s = sessionStrip(at('2026-12-09T13:30:00Z'), 'Asia/Dubai', {
    events: [{ at: at('2026-12-09T19:00:00Z'), title: 'FOMC Statement', currency: 'USD', impact: 'high' }],
  });
  assert.equal(s.date, '2026-12-09');
  assert.equal(+s.now.toFixed(1), 72.9);
  const row = (k) => s.rows.find((r) => r.key === k);
  assert.deepEqual(s.rows.filter((r) => r.open).map((r) => r.key), ['london', 'newyork']);
  assert.deepEqual(round(row('london').segs), [[50, 37.5]], '12:00 to 21:00');
  assert.deepEqual(round(row('newyork').segs), [[0, 8.3], [70.8, 29.2]], 'until 02:00, and from 17:00');
  assert.deepEqual(round(s.roll), [[8, 5.6]], '01:55 to 03:15');
  assert.deepEqual(s.marks.map((m) => +m.left.toFixed(1)), [95.8], 'FOMC at 23:00');
});

test('session strip: the Sunday reopen counts as rollover; Saturday has none', () => {
  const monday = sessionStrip(at('2026-12-14T06:00:00Z'), 'Asia/Dubai');
  assert.deepEqual(round(monday.roll), [[8.3, 5.2]], 'Sunday 17:00 to 18:15 New York');
  const saturday = sessionStrip(at('2026-12-12T06:00:00Z'), 'Asia/Dubai');
  assert.deepEqual(saturday.roll, []);
  assert.deepEqual(saturday.rows.filter((r) => r.segs.length).map((r) => r.key), ['newyork'], 'only Friday New York, until 02:00');
  assert.ok(saturday.rows.every((r) => !r.open));
});
