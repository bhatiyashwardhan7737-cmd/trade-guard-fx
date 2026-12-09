import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';

const ny = (date, time) => E.zonedEpoch(date, time, E.NY);
const r2 = (x) => Number(x.toFixed(2));

test('instrument names from brokers and charts resolve to one code', () => {
  const cases = {
    GOLD: 'XAUUSD', 'OANDA:XAUUSD': 'XAUUSD', XAUUSDm: 'XAUUSD', 'XAUUSD.r': 'XAUUSD', GOLDM: 'XAUUSD',
    SILVER: 'XAGUSD', WTI: 'USOIL', XTIUSD: 'USOIL', USOUSD: 'USOIL', 'USOIL.cash': 'USOIL',
    'EUR/USD': 'EURUSD', 'EURUSD=X': 'EURUSD', 'FX:EURUSD': 'EURUSD', 'JPY=X': 'USDJPY', gbpjpy: 'GBPJPY', AUDUSD: 'AUDUSD',
  };
  for (const [input, code] of Object.entries(cases)) assert.equal(E.instrumentCode(input), code, input);
  assert.equal(E.instrumentCode('BTCUSD'), null);
  assert.equal(E.instrumentCode('UKOIL'), null);
  assert.throws(() => E.resolveInstrument('NOPE'), /Unknown instrument/);
  assert.equal(E.resolveInstrument('AUDUSD').generic, true);
});

test('leverage defaults follow the ESMA retail caps; the broker\'s value overrides', () => {
  assert.equal(E.resolveInstrument('EURUSD').leverage, 30);
  assert.equal(E.resolveInstrument('GBPJPY').leverage, 30);
  assert.equal(E.resolveInstrument('XAUUSD').leverage, 20);
  assert.equal(E.resolveInstrument('XAGUSD').leverage, 10);
  assert.equal(E.resolveInstrument('USOIL').leverage, 10);
  assert.equal(E.resolveInstrument('AUDNZD').leverage, 20);
  assert.equal(E.resolveInstrument('XAUUSD', { leverage: 500 }).leverage, 500);
  assert.equal(E.resolveInstrument('XAUUSD', { leverage: { gold: 100 } }).leverage, 100);
  assert.equal(E.resolveInstrument('EURUSD', { leverage: { gold: 100 } }).leverage, 30);
  assert.equal(E.resolveInstrument('XAUUSD', { leverage: { XAUUSD: 200 } }).leverage, 200);
});

test('distances read as pips for currencies and dollars for metals and oil', () => {
  assert.equal(E.fmtDistance(E.resolveInstrument('EURUSD'), 0.0020), '20 pips');
  assert.equal(E.fmtDistance(E.resolveInstrument('USDJPY'), 0.255), '25.5 pips');
  assert.equal(E.fmtDistance(E.resolveInstrument('XAUUSD'), 10), '$10.00');
  assert.equal(E.fmtDistance(E.resolveInstrument('XAGUSD'), 0.25), '$0.250');
  assert.equal(E.fmtMoney(-1234.5, 'USD'), '-$1,234.50');
  assert.equal(E.fmtMoney(12, 'AED'), 'AED 12.00');
});

test('$200 at 1%: gold at 0.01 lot with a $10 stop is too big, and the result says what would fit', () => {
  const s = E.positionLots({ balance: 200, riskPct: 1, entry: 3800, stop: 3790, spec: E.resolveInstrument('XAUUSD'), quoteToAcct: 1, tolerancePct: 10 });
  assert.equal(s.lots, 0);
  assert.equal(r2(s.minLotRisk), 10.3); // ($10 move + $0.30 spread) x 1 oz
  assert.equal(r2(s.fitStopDistance), 1.7);
  assert.equal(r2(s.fitStopDistanceMax), 1.9);
});

test('$200 at 1%: EURUSD with a 20-pip stop passes at 0.01 lot only with the tolerance', () => {
  const plan = { balance: 200, riskPct: 1, entry: 1.0870, stop: 1.0850, spec: E.resolveInstrument('EURUSD'), quoteToAcct: 1 };
  assert.equal(E.positionLots({ ...plan, tolerancePct: 0 }).lots, 0);
  const s = E.positionLots({ ...plan, tolerancePct: 10 });
  assert.equal(s.lots, 0.01);
  assert.equal(s.overBudget, true);
  assert.equal(r2(s.riskAmount), 2.12);
  assert.equal(r2(s.margin), 36.23); // 1,000 EUR x 1.087 / 30
  const wide = E.positionLots({ ...plan, stop: 1.0840, tolerancePct: 10 }); // 30 pips: $3.12, far over
  assert.equal(wide.lots, 0);
});

test('margin can bind before risk: gold at 20:1 needs about $190 for 0.01 lot', () => {
  const plan = { balance: 200, riskPct: 1, entry: 3800, stop: 3798.5, quoteToAcct: 1 };
  const s = E.positionLots({ ...plan, spec: E.resolveInstrument('XAUUSD') });
  assert.equal(s.lots, 0);
  assert.equal(r2(s.minLotMargin), 190);
  assert.match(s.notes[0], /margin/);
  assert.equal(E.positionLots({ ...plan, spec: E.resolveInstrument('XAUUSD', { leverage: 500 }) }).lots, 0.01);
});

test('lots are floored to the lot step and the loss includes the spread', () => {
  const s = E.positionLots({ balance: 10000, riskPct: 1, entry: 1.0870, stop: 1.0845, spec: E.resolveInstrument('EURUSD'), quoteToAcct: 1 });
  // 25 pips + 1.2 spread = $262 a lot -> $100 / 262 = 0.38 lots
  assert.equal(s.lots, 0.38);
  assert.ok(s.riskAmount <= 100);
  assert.equal(s.bindingConstraint, 'risk');
});

test('a yen-quoted pair converts its pip value into the account currency', () => {
  const uj = E.resolveInstrument('USDJPY');
  const k = E.conversion(uj, 'USD', { JPY: 160 }).quoteToAcct;
  assert.equal(k, 1 / 160);
  const s = E.positionLots({ balance: 10000, riskPct: 1, entry: 160, stop: 159.8, spec: uj, quoteToAcct: k });
  // 21.4 pips at $6.25 a pip per lot = $133.75 a lot -> 0.74 lots for $100
  assert.equal(r2(s.lossPerLot), 133.75);
  assert.equal(s.lots, 0.74);
  assert.equal(E.conversion(E.resolveInstrument('EURUSD'), 'EUR', { EUR: 0.92 }).quoteToAcct, 0.92);
  assert.ok(Number.isNaN(E.conversion(uj, 'USD', {}).quoteToAcct));
});

test('swap: estimate from interest rates, broker points when given, triple on Wednesday (Friday for oil)', () => {
  const mon = ny('2026-12-07', '12:00'); // Monday noon
  const cfg = E.resolveConfig({});
  const est = E.swapForHold({ spec: E.resolveInstrument('XAUUSD'), side: 'long', lots: 0.01, price: 3800, nights: 3, startMs: mon, quoteToAcct: 1, cfg });
  assert.equal(est.basis, 'estimate');
  assert.equal(est.annualPct, -5); // 0.5% gold rate - 4.0% dollar rate - 1.5% markup
  assert.equal(est.triple, 1); // Mon, Tue, Wed (x3)
  assert.equal(est.chargedNights, 5);
  assert.equal(Number(est.perNight.toFixed(4)), -0.5205); // 1 oz x 3,800 x 5% / 365
  const broker = E.swapForHold({ spec: E.resolveInstrument('XAUUSD', { instruments: { XAUUSD: { swapLong: -52 } } }), side: 'long', lots: 0.01, price: 3800, nights: 1, startMs: mon, quoteToAcct: 1 });
  assert.equal(broker.basis, 'broker');
  assert.equal(r2(broker.total), -0.52); // 52 points x 0.01 x 100 oz x 0.01 lot
  const oil = E.swapForHold({ spec: E.resolveInstrument('USOIL'), side: 'long', lots: 0.01, price: 80, nights: 5, startMs: mon, quoteToAcct: 1, cfg });
  assert.equal(oil.triple, 1); // the Friday rollover
  const costs = E.tradeCosts({ spec: E.resolveInstrument('XAUUSD'), side: 'long', lots: 0.01, price: 3800, nights: 3, startMs: mon, quoteToAcct: 1, cfg });
  assert.equal(r2(costs.total), r2(0.3 + 5 * 0.52055)); // spread + swap charges
});

test('reward:risk after costs and the break-even win rate', () => {
  const r = E.rewardRisk({ spec: E.resolveInstrument('EURUSD'), side: 'long', entry: 1.0870, stop: 1.0850, target: 1.0910, lots: 0.01, quoteToAcct: 1 });
  assert.equal(r2(r.rr), 2);
  assert.equal(Number(r.rrNet.toFixed(3)), Number((3.88 / 2.12).toFixed(3))); // $4.00 - $0.12 vs $2.00 + $0.12
  assert.equal(Math.round(r.breakevenWinRate), 35);
  assert.equal(r2(E.expectancyR(40, 2)), 0.2);
});
