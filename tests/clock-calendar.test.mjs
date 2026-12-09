import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';

const ny = (date, time) => E.zonedEpoch(date, time, E.NY);
const utc = (ms) => new Date(ms).toISOString();

test('the trading day rolls at 17:00 New York, in winter and in summer', () => {
  assert.equal(E.fxDate(ny('2026-12-08', '16:59')), '2026-12-08');
  assert.equal(E.fxDate(ny('2026-12-08', '17:00')), '2026-12-09');
  assert.equal(E.fxDate(ny('2027-07-07', '16:59')), '2027-07-07');
  assert.equal(E.fxDate(ny('2027-07-07', '17:00')), '2027-07-08');
  assert.equal(utc(ny('2026-12-08', '17:00')), '2026-12-08T22:00:00.000Z');
  assert.equal(utc(ny('2027-07-07', '17:00')), '2027-07-07T21:00:00.000Z');
  assert.equal(utc(E.fxDayStart('2026-12-09')), '2026-12-08T22:00:00.000Z');
});

test('market state: weekend, Sunday open, rollover and the metals daily break', () => {
  const gold = E.resolveInstrument('XAUUSD');
  const eur = E.resolveInstrument('EURUSD');
  assert.equal(E.marketState(ny('2026-12-12', '12:00'), eur).state, 'weekend'); // Saturday
  assert.equal(E.marketState(ny('2026-12-11', '17:05'), eur).state, 'weekend'); // Friday after the close
  assert.equal(E.marketState(ny('2026-12-13', '16:00'), eur).state, 'weekend'); // Sunday before the open
  assert.equal(E.marketState(ny('2026-12-13', '19:00'), eur).state, 'open');
  assert.equal(E.marketState(ny('2026-12-08', '17:30'), eur).state, 'rollover');
  assert.equal(E.marketState(ny('2026-12-08', '17:30'), gold).state, 'daily-break');
  assert.equal(E.marketState(ny('2026-12-08', '18:05'), gold).state, 'rollover');
  assert.equal(E.marketState(ny('2026-12-08', '19:00'), gold).state, 'open');
  assert.equal(E.marketState(ny('2026-12-11', '15:30'), eur).minutesToWeekClose, 90);
  assert.equal(utc(E.marketState(ny('2026-12-12', '12:00'), eur).reopensAt), '2026-12-13T22:00:00.000Z');
  assert.equal(utc(E.marketState(ny('2026-12-12', '12:00'), gold).reopensAt), '2026-12-13T23:00:00.000Z');
});

test('holidays: Christmas closes the market from 17:00 New York on the 24th', () => {
  const eur = E.resolveInstrument('EURUSD');
  const eve = E.marketState(ny('2026-12-24', '10:00'), eur);
  assert.equal(eve.state, 'open');
  assert.equal(eve.holiday.type, 'early');
  const xmas = E.marketState(ny('2026-12-24', '18:00'), eur);
  assert.equal(xmas.state, 'holiday');
  // 26 Dec 2026 is a Saturday, so the market reopens Sunday the 27th at 17:00 New York.
  assert.equal(utc(xmas.reopensAt), '2026-12-27T22:00:00.000Z');
  assert.equal(E.marketState(ny('2026-12-24', '18:00'), eur, { '2026-12-25': 'Broker closed' }).holiday.name, 'Broker closed');
});

test('sessions follow each city\'s own clock through daylight saving', () => {
  // 15 Mar 2027: New York is on summer time, London is not yet; London opens 04:00 New York that week.
  assert.ok(E.openSessions(ny('2027-03-15', '04:30')).includes('london'));
  assert.ok(!E.openSessions(ny('2026-12-08', '02:30')).includes('london'));
  assert.equal(E.tradingPhase(ny('2026-12-08', '04:00')), 'london');
  assert.equal(E.tradingPhase(ny('2026-12-08', '09:00')), 'overlap');
  assert.equal(E.tradingPhase(ny('2026-12-08', '13:00')), 'newyork');
  assert.equal(E.tradingPhase(ny('2026-12-08', '15:30')), 'late');
  assert.equal(E.tradingPhase(ny('2026-12-08', '17:30')), 'rollover');
  assert.equal(E.tradingPhase(ny('2026-12-08', '20:00')), 'asia');
});

test('rollovers: one per weekday at 17:00 New York, none at weekends', () => {
  const r = E.rolloversAfter(ny('2026-12-10', '12:00'), 3); // Thursday noon
  assert.deepEqual(r.map((x) => x.nyDate), ['2026-12-10', '2026-12-11', '2026-12-14']);
});

test('local times read in the user\'s zone, with the day when it is not today', () => {
  const now = ny('2026-12-08', '10:00');
  assert.equal(E.localStamp(ny('2026-12-08', '14:00'), 'America/New_York', now), '14:00 EST');
  assert.match(E.localStamp(ny('2026-12-09', '14:00'), 'Asia/Dubai', now), /^Wed 9 Dec 23:00/);
});

test('ForexFactory rows parse; rows without a usable time are dropped', () => {
  const ev = E.parseForexFactory([
    { title: 'CPI m/m', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High', forecast: '-0.1%', previous: '0.4%' },
    { title: 'Bank Holiday', country: 'JPY', date: '2026-12-23T00:00:00-05:00', impact: 'Holiday' },
    { title: 'Broken', country: 'USD', date: 'soon', impact: 'High' },
  ]);
  assert.equal(ev.length, 2);
  assert.equal(ev[0].impact, 'high');
  assert.equal(utc(ev[0].at), '2026-12-10T13:30:00.000Z');
  assert.equal(ev[1].impact, 'holiday');
});

test('event impact depends on the instrument', () => {
  const gold = E.resolveInstrument('XAUUSD');
  const gj = E.resolveInstrument('GBPJPY');
  const oil = E.resolveInstrument('USOIL');
  const eur = E.resolveInstrument('EURUSD');
  const cpi = { title: 'CPI m/m', currency: 'USD', impact: 'high' };
  const boj = { title: 'BOJ Policy Rate', currency: 'JPY', impact: 'high' };
  const crude = { title: 'Crude Oil Inventories', currency: 'USD', impact: 'medium' };
  assert.equal(E.impactFor(cpi, gold), 'high');
  assert.equal(E.impactFor(cpi, gj), 'medium'); // dollar news moves crosses less
  assert.equal(E.impactFor(boj, gj), 'high');
  assert.equal(E.impactFor(boj, eur), null);
  assert.equal(E.impactFor(crude, oil), 'high');
  assert.equal(E.impactFor(crude, eur), 'low');
});

test('built-in events: Fed decisions, the jobs report and oil inventories on their usual days', () => {
  const ev = E.builtInEvents(ny('2027-01-01', '00:00'), ny('2027-01-31', '23:59'));
  const day = (e) => E.zoned(e.at, E.NY).date;
  // 1 Jan 2027 is a Friday (holiday), so the jobs report moves to the 8th.
  assert.deepEqual(ev.filter((e) => /non-farm/.test(e.title)).map(day), ['2027-01-08']);
  assert.equal(utc(ev.find((e) => e.centralBank === 'Fed').at), '2027-01-27T19:00:00.000Z');
  const eia = ev.filter((e) => e.oil).map(day);
  assert.ok(eia.includes('2027-01-13'));
  assert.ok(eia.includes('2027-01-21')); // Thursday, after Martin Luther King Day
  assert.ok(!eia.includes('2027-01-20'));
});

test('the live feed replaces built-in events inside its week only', () => {
  const live = { events: [{ title: 'Non-Farm Employment Change', currency: 'USD', at: ny('2026-12-11', '08:30'), impact: 'high' }] };
  const ev = E.eventsBetween(ny('2026-12-07', '00:00'), ny('2027-01-09', '00:00'), { live });
  assert.equal(ev.filter((e) => /non-farm/i.test(e.title) && e.source === 'built-in').length, 1); // January only
  assert.ok(ev.some((e) => e.title === 'Non-Farm Employment Change'));
  const cov = E.liveCoverage(live);
  assert.equal(E.zoned(cov.from, E.NY).date, '2026-12-06');
});

test('releases at the same minute group into one event', () => {
  const t = ny('2026-12-09', '14:00');
  const g = E.groupEvents([
    { title: 'Federal Funds Rate', currency: 'USD', at: t, impact: 'high' },
    { title: 'FOMC Statement', currency: 'USD', at: t, impact: 'high' },
    { title: 'FOMC Economic Projections', currency: 'USD', at: t, impact: 'high' },
    { title: 'FOMC Press Conference', currency: 'USD', at: t + 30 * 60000, impact: 'high' },
    { title: 'Retail Sales', currency: 'EUR', at: t, impact: 'medium' },
  ]);
  assert.equal(g.length, 3);
  assert.equal(g[0].count, 3);
  assert.equal(g[0].title, 'FOMC Statement (+2 more)');
  assert.equal(g[2].title, 'FOMC Press Conference');
});
