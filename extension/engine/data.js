// GENERATED COPY of engine/data.js - edit engine/ and run `npm run sync`.
// Market data: Yahoo Finance's chart API (free, unofficial, close to real time
// for currencies and futures) and the ForexFactory weekly calendar. Works in
// Node 18+ and in a Chrome extension (both have fetch). Yahoo rate-limits
// bursts hard, so every request goes through one paced queue with backoff, and
// responses are cached.

import { FF_THIS_WEEK, parseForexFactory } from './calendar.js';
import { zoned, NY, fxDate, weekdayOf, addDays } from './clock.js';

const YAHOO_HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timedOut = (e) => e && (e.name === 'TimeoutError' || e.name === 'AbortError');
const HISTORY_TTL_MS = 6 * 3600e3;
const HISTORY_TIMEOUT_MS = 40000; // two years of hourly bars is about 1 MB

/**
 * Trading days that end at 17:00 New York (the daily candle MetaTrader brokers
 * show), built from hourly bars. A bar belongs to the day it starts in; a
 * closing print stamped after Friday 17:00 goes to Friday. Days with fewer than
 * three hourly bars are data scraps and are dropped, except the day in progress.
 */
export function tradingDaysFromBars(bars) {
  const out = [];
  for (const b of bars) {
    let date = fxDate(b.t * 1000);
    const wd = weekdayOf(date);
    if (wd === 6) date = addDays(date, -1);
    else if (wd === 0) date = addDays(date, -2);
    const cur = out[out.length - 1];
    if (cur && cur.date === date) {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v += b.v || 0;
      cur.n++;
    } else if (!cur || date > cur.date) {
      out.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0, date, n: 1 });
    }
  }
  return out.filter((d, k) => d.n >= 3 || k === out.length - 1);
}

/** Simple in-memory TTL cache; the CLI swaps in a file-backed one. */
export function memoryCache() {
  const m = new Map();
  return {
    async get(key) {
      const e = m.get(key);
      if (!e) return undefined;
      if (e.expires < Date.now()) { m.delete(key); return undefined; }
      return e.value;
    },
    async set(key, value, ttlMs) { m.set(key, { value, expires: Date.now() + ttlMs }); },
  };
}

/** Currencies trade Sunday 17:00 to Friday 17:00 New York. */
function marketOpenNow() {
  const z = zoned(Date.now(), NY);
  if (z.weekday === 6) return false;
  if (z.weekday === 5 && z.minutes >= 17 * 60) return false;
  if (z.weekday === 0 && z.minutes < 17 * 60) return false;
  return true;
}

/** Yahoo limits: 1m=7d, 5m/15m/30m=60d, 1h=730d. */
function ttlFor(interval, open) {
  if (interval === '1m' || interval === '2m') return 30e3;
  if (interval.endsWith('m')) return open ? 55e3 : 30 * 60e3;
  if (interval === '1h' || interval === '60m') return open ? 120e3 : 60 * 60e3;
  return open ? 5 * 60e3 : 6 * 3600e3;
}

export function createDataClient({
  fetchImpl = globalThis.fetch,
  cache = memoryCache(),
  minIntervalMs = 700,
  maxRetries = 3,
  yahooBases = YAHOO_HOSTS,
  calendarUrl = FF_THIS_WEEK, // the dev server passes its own proxy URL
  // Identify honestly. Yahoo answers 429 to browser-looking requests that carry
  // no browser cookies, but serves plainly named clients (checked Dec 2026).
  // The extension cannot set this header from fetch(), so it sets it with a
  // declarativeNetRequest rule scoped to its own requests (see extension/background.js).
  userAgent = 'trade-guard-fx/1.0',
  isBrowser = typeof window !== 'undefined',
  ttlOverrideMs = null, // e.g. backtests keep history for a day
  timeoutMs = 15000, // a stalled server must not hang a check
  log = () => {},
} = {}) {
  let chain = Promise.resolve();
  let lastAt = 0;
  let hostIdx = 0;
  const headers = isBrowser ? {} : { 'User-Agent': userAgent, Accept: 'application/json,text/csv,*/*' };
  const init = (ms = timeoutMs) => ({ headers, ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(ms) } : {}) });

  // Callers that ask for the same thing at once share one request.
  const inflight = new Map();
  function shared(key, fn) {
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  // One request at a time, at least minIntervalMs apart.
  function paced(fn) {
    const run = chain.then(async () => {
      const wait = lastAt + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      try { return await fn(); } finally { lastAt = Date.now(); }
    });
    chain = run.catch(() => {});
    return run;
  }

  async function getWithRetry(urlFor, parse, ms = timeoutMs) {
    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const url = urlFor(hostIdx);
      try {
        const res = await paced(() => fetchImpl(url, init(ms)));
        if (res.status === 429 || res.status >= 500) {
          lastErr = new Error(`HTTP ${res.status}${res.status === 429 ? ' (rate limited by data provider)' : ''}`);
          hostIdx = (hostIdx + 1) % yahooBases.length;
          const backoff = [1500, 4000, 9000, 15000][attempt] || 15000;
          log(`retry in ${backoff}ms: ${lastErr.message}`);
          await sleep(backoff);
          continue;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await parse(res);
      } catch (e) {
        lastErr = timedOut(e) ? new Error(`Data request timed out after ${Math.round(ms / 1000)} s`) : e;
        if (/HTTP 4\d\d/.test(lastErr.message) && !/429/.test(lastErr.message)) break;
        if (timedOut(e)) { hostIdx = (hostIdx + 1) % yahooBases.length; if (attempt >= 1) break; continue; }
        await sleep(800 * (attempt + 1));
      }
    }
    throw lastErr || new Error('request failed');
  }

  /**
   * Candles from Yahoo for a Yahoo symbol (EURUSD=X, GC=F, DX-Y.NYB) or any
   * object with a `yahoo` field. Returns { symbol, meta, bars:[{t,o,h,l,c,v,date}] }.
   * `t` is epoch seconds; `date` is the bar's date on the exchange's own clock
   * (UTC days for currencies, New York days for futures). While the market is
   * open the last bar is still forming.
   */
  async function candles(sym, { interval = '1d', range = '1y' } = {}) {
    const yahoo = typeof sym === 'string' ? sym : sym.yahoo;
    if (!yahoo) throw new Error('No data symbol');
    const key = `yc:${yahoo}:${interval}:${range}`;
    return shared(key, () => fetchCandles(yahoo, typeof sym === 'string' ? sym : (sym.code || yahoo), interval, range, key));
  }

  // key = null: fetch without caching (the caller caches something smaller).
  async function fetchCandles(yahoo, label, interval, range, key, ms = timeoutMs) {
    if (key) {
      const cached = await cache.get(key);
      if (cached) return cached;
    }
    const path = `/v8/finance/chart/${encodeURIComponent(yahoo)}?interval=${interval}&range=${range}&includePrePost=false`;
    const data = await getWithRetry((h) => `${yahooBases[h % yahooBases.length]}${path}`, (r) => r.json(), ms);
    const result = data?.chart?.result?.[0];
    if (!result) {
      const msg = data?.chart?.error?.description || 'no data';
      throw new Error(`${label}: ${msg}`);
    }
    const meta = result.meta || {};
    const off = Number(meta.gmtoffset) || 0;
    // gmtoffset is the exchange's offset today. Dating bars with it puts every bar from
    // the other half of the year an hour out, and a bar stamped midnight a day early.
    const tz = meta.exchangeTimezoneName;
    const dateOf = (t) => {
      try { if (tz) return zoned(t * 1000, tz).date; } catch { /* a zone this system does not know */ }
      return new Date((t + off) * 1000).toISOString().slice(0, 10);
    };
    const q = result.indicators?.quote?.[0] || {};
    const ts = result.timestamp || [];
    const daily = /d|wk|mo/.test(interval.replace(/\d/g, ''));
    const bars = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i]; const h = q.high?.[i]; const l = q.low?.[i]; const c = q.close?.[i];
      if (![o, h, l, c].every((x) => typeof x === 'number' && Number.isFinite(x))) continue;
      bars.push({ t: ts[i], o, h, l, c, v: q.volume?.[i] || 0, date: dateOf(ts[i]) });
    }
    // Yahoo sometimes repeats the live bar; keep the last copy.
    const dedup = [];
    for (const b of bars) {
      const prev = dedup[dedup.length - 1];
      if (prev && (daily ? prev.date === b.date : prev.t === b.t)) dedup[dedup.length - 1] = b;
      else dedup.push(b);
    }
    const out = {
      symbol: yahoo,
      interval,
      range,
      fetchedAt: Date.now(),
      meta: {
        price: meta.regularMarketPrice,
        time: meta.regularMarketTime,
        dayHigh: meta.regularMarketDayHigh,
        dayLow: meta.regularMarketDayLow,
        name: meta.longName || meta.shortName || label,
        currency: meta.currency,
        exchange: meta.fullExchangeName || meta.exchangeName,
        gmtoffset: off,
        instrumentType: meta.instrumentType,
        fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh,
        fiftyTwoWeekLow: meta.fiftyTwoWeekLow,
      },
      bars: dedup,
    };
    if (key) await cache.set(key, out, ttlOverrideMs ?? ttlFor(interval, marketOpenNow()));
    return out;
  }

  /**
   * Daily bars as trading days ending 17:00 New York, built from hourly bars.
   * Yahoo's own daily bars are not usable here (checked Dec 2026): for currency
   * pairs the close is a copy of the open, and for silver futures many past days
   * are flat or partial. Two years of hourly bars (about 1 MB) are fetched at most
   * every 6 hours and only the small daily series is cached; every call tops it
   * up with the last 5 days. Same shape as candles(); `meta` is current.
   */
  async function dailyBars(sym) {
    const yahoo = typeof sym === 'string' ? sym : sym.yahoo;
    if (!yahoo) throw new Error('No data symbol');
    const label = typeof sym === 'string' ? sym : (sym.code || yahoo);
    const key = `fxd:${yahoo}`;
    return shared(key, async () => {
      let hist = await cache.get(key);
      if (!hist) {
        const raw = await fetchCandles(yahoo, label, '1h', '2y', null, Math.max(timeoutMs, HISTORY_TIMEOUT_MS));
        hist = { fetchedAt: raw.fetchedAt, days: tradingDaysFromBars(raw.bars) };
        await cache.set(key, hist, ttlOverrideMs ?? HISTORY_TTL_MS);
      }
      const recent = await candles(sym, { interval: '1h', range: '5d' });
      const recentDays = tradingDaysFromBars(recent.bars);
      // The first recent day may start mid-day; history has it whole.
      const cut = recentDays.length ? recentDays[0].date : '9999-12-31';
      const bars = [...hist.days.filter((d) => d.date <= cut), ...recentDays.filter((d) => d.date > cut)];
      return { symbol: yahoo, interval: '1d', range: '2y', source: 'hourly', fetchedAt: recent.fetchedAt, historyFetchedAt: hist.fetchedAt, meta: recent.meta, bars };
    });
  }

  /** This week's economic calendar (ForexFactory). Cached for an hour: the feed asks for gentle use. */
  async function calendar() {
    const key = 'ff:thisweek';
    return shared(key, async () => {
      const cached = await cache.get(key);
      if (cached) return cached;
      let res;
      try {
        res = await paced(() => fetchImpl(calendarUrl, init()));
      } catch (e) {
        throw timedOut(e) ? new Error(`Calendar request timed out after ${Math.round(timeoutMs / 1000)} s`) : e;
      }
      if (!res.ok) throw new Error(`Calendar HTTP ${res.status}${res.status === 429 ? ' (rate limited; try again later)' : ''}`);
      let json;
      try { json = await res.json(); } catch { throw new Error('Calendar feed did not return data (it may be rate limiting; try again later)'); }
      const out = { fetchedAt: Date.now(), source: 'ForexFactory', events: parseForexFactory(json) };
      await cache.set(key, out, 60 * 60e3);
      return out;
    });
  }

  return { candles, dailyBars, calendar };
}
