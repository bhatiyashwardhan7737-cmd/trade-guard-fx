import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine/index.js';

const ny = (date, time) => E.zonedEpoch(date, time, E.NY);
const sec = (ms) => Math.floor(ms / 1000);

/** Hourly bars between two instants, price rising 0.0001 an hour. */
function hourly(fromMs, toMs, start = 1.08) {
  const out = [];
  for (let t = fromMs, k = 0; t < toMs; t += 3600e3, k++) {
    const o = start + k * 0.0001;
    out.push({ t: sec(t), o, h: o + 0.0003, l: o - 0.0002, c: o + 0.0001, v: 0 });
  }
  return out;
}

function chartJson(bars, meta = {}) {
  return {
    chart: {
      result: [{
        meta: { regularMarketPrice: bars[bars.length - 1].c, regularMarketTime: bars[bars.length - 1].t, gmtoffset: 0, currency: 'USD', ...meta },
        timestamp: bars.map((b) => b.t),
        indicators: { quote: [{ open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v) }] },
      }],
      error: null,
    },
  };
}

const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('daily bars are dated on the exchange\'s own clock, summer and winter', async () => {
  // Midnight New York is 04:00 UTC in summer and 05:00 UTC in winter. Yahoo gives one
  // offset for the whole answer, today's, so in winter the summer bars came out a day early.
  const bar = (date) => ({ t: sec(ny(date, '00:00')), o: 1, h: 2, l: 1, c: 1.5, v: 0 });
  const dates = ['2026-06-15', '2026-06-16', '2026-10-30', '2026-11-02', '2026-12-08'];
  const read = async (gmtoffset) => {
    const client = E.createDataClient({ fetchImpl: async () => reply(200, chartJson(dates.map(bar), { gmtoffset, exchangeTimezoneName: 'America/New_York' })), cache: E.memoryCache(), minIntervalMs: 0 });
    return (await client.candles('DX-Y.NYB', { interval: '1d', range: '1y' })).bars.map((b) => b.date);
  };
  assert.deepEqual(await read(-18000), dates); // asked in winter
  assert.deepEqual(await read(-14400), dates); // asked in summer
});

test('hourly bars become trading days that end at 17:00 New York', () => {
  // Monday 00:00 UTC to Wednesday 00:00 UTC in December (17:00 New York = 22:00 UTC).
  const bars = hourly(Date.UTC(2026, 11, 7, 0), Date.UTC(2026, 11, 9, 0));
  const days = E.tradingDaysFromBars(bars);
  assert.deepEqual(days.map((d) => d.date), ['2026-12-07', '2026-12-08', '2026-12-09']);
  assert.equal(days[0].n, 22); // 00:00-21:00 UTC
  assert.equal(days[1].n, 24); // 22:00 Monday to 21:00 Tuesday
  assert.equal(days[1].o, bars[22].o);
  assert.equal(days[1].c, bars[45].c);
  assert.equal(days[2].n, 2); // the day in progress is kept even when short
});

test('a closing print after Friday 17:00 belongs to Friday; scraps of a day are dropped', () => {
  const fri = hourly(Date.UTC(2026, 11, 11, 10), Date.UTC(2026, 11, 11, 23)); // to 22:00 UTC Friday
  const mon = hourly(Date.UTC(2026, 11, 14, 0), Date.UTC(2026, 11, 14, 5), 1.09);
  const days = E.tradingDaysFromBars([...fri, ...mon]);
  assert.deepEqual(days.map((d) => d.date), ['2026-12-11', '2026-12-14']);
  assert.equal(days[0].c, fri[fri.length - 1].c);
  const scrap = E.tradingDaysFromBars([...hourly(Date.UTC(2026, 11, 7, 20), Date.UTC(2026, 11, 7, 21)), ...mon]);
  assert.deepEqual(scrap.map((d) => d.date), ['2026-12-14']);
});

test('dailyBars: history from two years of hourly bars, topped up with the last five days, cached', async () => {
  const end = ny('2026-12-08', '10:00');
  const hist = hourly(Date.UTC(2026, 9, 1, 0), end - 3 * 86400e3, 0.9); // stale by three days; stays under 1.1
  const recent = hourly(Date.UTC(2026, 11, 3, 0), end, 1.2); // different prices: easy to tell apart
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (/range=2y/.test(url)) return reply(200, chartJson(hist));
    if (/range=5d/.test(url)) return reply(200, chartJson(recent));
    return reply(404, {});
  };
  const client = E.createDataClient({ fetchImpl, minIntervalMs: 0 });
  const d = await client.dailyBars('EURUSD=X');
  const dates = d.bars.map((b) => b.date);
  assert.equal(new Set(dates).size, dates.length, 'no duplicate days');
  assert.ok(dates.every((x, k) => k === 0 || x > dates[k - 1]), 'in order');
  // The first recent day (3 Dec, starting mid-day) comes from history; later days from the fresh data.
  assert.ok(d.bars.find((b) => b.date === '2026-12-03').o < 1.2);
  assert.ok(d.bars.find((b) => b.date === '2026-12-07').o >= 1.2);
  assert.equal(d.bars[d.bars.length - 1].date, '2026-12-08');
  assert.equal(d.meta.price, recent[recent.length - 1].c);
  await client.dailyBars('EURUSD=X');
  assert.equal(calls.filter((u) => /range=2y/.test(u)).length, 1, 'history fetched once');
});

test('the data client retries a rate-limited request on the other host', async () => {
  const bars = hourly(Date.UTC(2026, 11, 7, 0), Date.UTC(2026, 11, 8, 0));
  const hosts = [];
  let n = 0;
  const fetchImpl = async (url) => {
    hosts.push(new URL(url).host);
    n++;
    return n === 1 ? reply(429, {}) : reply(200, chartJson(bars));
  };
  const client = E.createDataClient({ fetchImpl, minIntervalMs: 0 });
  const r = await client.candles('EURUSD=X', { interval: '1h', range: '5d' });
  assert.equal(r.bars.length, bars.length);
  assert.deepEqual(hosts, ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']);
});

test('an unknown symbol fails with the provider\'s message, without retrying', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return reply(200, { chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } }); };
  const client = E.createDataClient({ fetchImpl, minIntervalMs: 0 });
  await assert.rejects(client.candles('NOPE=X'), /delisted/);
  assert.equal(n, 1);
});

test('the calendar is fetched once an hour and parsed', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return reply(200, [{ title: 'CPI m/m', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High' }]); };
  const client = E.createDataClient({ fetchImpl, minIntervalMs: 0 });
  const c = await client.calendar();
  await client.calendar();
  assert.equal(n, 1);
  assert.equal(c.events.length, 1);
  assert.equal(c.source, 'ForexFactory');
});
