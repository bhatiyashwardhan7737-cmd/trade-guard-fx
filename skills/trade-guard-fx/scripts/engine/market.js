// GENERATED COPY of engine/market.js - edit engine/ and run `npm run sync`.
// Market brief: is now a time to trade at all? Sessions, the dollar, yields,
// risk appetite, each instrument's trend and volatility, and the news ahead.

import { resolveInstrument, fmtDistance, fmtPrice, MARKET_SYMBOLS, SPECS_AS_OF } from './instruments.js';
import {
  marketState, openSessions, nextSessionOpens, localStamp, userZone, zoned, zonedEpoch, addDays, fxDate, MARKET_HOLIDAYS, NY, SESSIONS,
} from './clock.js';
import { eventsBetween, groupEvents, CENTRAL_BANKS, impactFor } from './calendar.js';
import { dailyIndicators, dailyFeaturesAt, driverPicture, vixPicture, setupTags, cols, round, isNum, ordinal } from './analysis.js';
import { resolveConfig } from './config.js';

function instrumentView(spec, daily, nowMs) {
  const d = dailyIndicators(daily.bars);
  const i = d.n - 1;
  const f = dailyFeaturesAt(d, i);
  if (!f) return null;
  const lastIsToday = d.date[i] >= fxDate(nowMs);
  const open = marketState(nowMs, spec).open;
  const prev = d.c[lastIsToday || !open ? Math.max(0, i - 1) : i];
  const price = isNum(daily.meta.price) ? daily.meta.price : d.c[i];
  return {
    code: spec.code,
    name: spec.name,
    proxy: spec.proxy || null,
    price,
    priceText: fmtPrice(spec, price),
    changePct: round(((price - prev) / prev) * 100),
    trend: f.medium,
    longTerm: f.longTerm,
    rsi: round(f.rsi, 0),
    atr: f.atr,
    atrText: fmtDistance(spec, f.atr),
    atrPct: round(f.atrPct),
    atrPctile: f.atrPctile,
    pctFromHi52: round(f.pctFromHi52, 1),
    tags: setupTags(f, null, spec),
  };
}

const RELEVANT = new Set(['USD', 'EUR', 'GBP', 'JPY', 'ALL']);

export async function marketBrief(client, { config = {}, nowMs = Date.now() } = {}) {
  const cfg = resolveConfig(config);
  const tz = userZone(cfg);
  const errors = [];
  const safe = async (label, fn) => { try { return await fn(); } catch (e) { errors.push(`${label}: ${e.message}`); return null; } };

  const dxyRaw = await safe('Dollar index', () => client.candles(MARKET_SYMBOLS.DXY.yahoo, { interval: '1d', range: '1y' }));
  const tnxRaw = await safe('US 10-year yield', () => client.candles(MARKET_SYMBOLS.US10Y.yahoo, { interval: '1d', range: '1y' }));
  const vixRaw = await safe('VIX', () => client.candles(MARKET_SYMBOLS.VIX.yahoo, { interval: '1d', range: '1y' }));
  const dollar = dxyRaw ? driverPicture(dxyRaw, 'Dollar index (DXY)') : null;
  let yields = null;
  if (tnxRaw) {
    const y = driverPicture(tnxRaw, 'US 10-year yield');
    const b = tnxRaw.bars;
    const prev = b.length > 1 ? b[b.length - 2].c : NaN;
    if (y) yields = { ...y, changeBp: isNum(prev) ? Math.round((y.price - prev) * 100) : null };
  }
  const vix = vixRaw ? vixPicture(cols(vixRaw.bars), vixRaw.meta.price) : null;

  const instruments = [];
  for (const code of cfg.watchlist) {
    let spec;
    try { spec = resolveInstrument(code, cfg); } catch (e) { errors.push(e.message); continue; }
    const daily = await safe(spec.code, () => client.dailyBars(spec));
    if (!daily || daily.bars.length < 80) continue;
    const v = instrumentView(spec, daily, nowMs);
    if (v) instruments.push(v);
  }

  const calendar = await safe('economic calendar', () => client.calendar());
  const state = marketState(nowMs, {}, cfg.extraHolidays);
  const open = openSessions(nowMs);
  const sessions = SESSIONS.map((s) => {
    const nxt = nextSessionOpens(nowMs).find((x) => x.key === s.key);
    const z = zoned(nowMs, s.tz);
    const closeAt = zonedEpoch(z.date, s.close, s.tz);
    return { key: s.key, name: s.name, open: open.includes(s.key), opensAt: nxt ? nxt.at : null, opensLocal: nxt && nxt.at ? localStamp(nxt.at, tz, nowMs) : null, closesLocal: open.includes(s.key) ? localStamp(closeAt, tz, nowMs) : null };
  });

  const oilSpec = { code: 'USOIL', base: 'WTI', quote: 'USD', kind: 'energy' };
  const events = groupEvents(eventsBetween(nowMs - 2 * 3600e3, nowMs + 7 * 86400e3, { live: calendar, extraEvents: cfg.extraEvents })
    .filter((e) => (RELEVANT.has(e.currency) && (e.impact === 'high' || e.impact === 'medium')) || impactFor(e, oilSpec) === 'high' || e.impact === 'holiday'))
    .map((e) => ({ ...e, local: localStamp(e.at, tz, nowMs), past: e.at < nowMs }));
  const decisions = [];
  for (const cb of CENTRAL_BANKS) {
    for (const d of cb.dates) {
      const t = zonedEpoch(d, cb.time, cb.tz);
      if (t >= nowMs - 3600e3 && t <= nowMs + 45 * 86400e3) decisions.push({ bank: cb.bank, currency: cb.currency, title: cb.title, at: t, local: localStamp(t, tz, nowMs), approxTime: !!cb.approxTime });
    }
  }
  decisions.sort((a, b) => a.at - b.at);
  const today = zoned(nowMs, NY).date;
  const holidays = Object.entries({ ...MARKET_HOLIDAYS, ...cfg.extraHolidays })
    .filter(([d]) => d >= today && d <= addDays(today, 30))
    .map(([date, h]) => ({ date, ...(typeof h === 'string' ? { name: h, type: 'closed' } : h) }));

  const notes = [];
  if (!state.open) notes.push(`${state.label}. ${state.reopensAt ? `Reopens ${localStamp(state.reopensAt, tz, nowMs)}.` : ''}`.trim());
  else if (state.state === 'rollover') notes.push('Rollover hour: spreads are wide. Wait until about 18:15 New York for new entries.');
  if (dollar) {
    if (dollar.trend.state >= 1) notes.push('The dollar is in a daily uptrend: that weighs on EURUSD, GBPUSD, gold and silver, and lifts USDJPY.');
    else if (dollar.trend.state <= -1) notes.push('The dollar is in a daily downtrend: that helps EURUSD, GBPUSD, gold and silver, and weighs on USDJPY.');
    else notes.push('The dollar has no clear daily trend: pairs move more on their own news.');
  }
  if (yields && isNum(yields.changeBp) && Math.abs(yields.changeBp) >= 8) notes.push(`US 10-year yield ${yields.changeBp > 0 ? 'up' : 'down'} ${Math.abs(yields.changeBp)} bp today: big yield moves drive USDJPY and gold.`);
  if (vix && vix.label === 'high') notes.push(`VIX ${vix.level} is high: risk-off days move the yen and gold sharply. Use smaller size or sit out.`);
  if (vix && vix.spike) notes.push(`VIX jumped ${vix.changePct}% today: fear is rising.`);
  const soon = events.filter((e) => !e.past && e.impact === 'high' && e.at - nowMs <= 48 * 3600e3);
  if (soon.length) {
    const fed = soon.find((e) => /federal funds|fomc/i.test(e.titles.join(' ')));
    notes.push(`High-impact news in the next 48 hours: ${soon.slice(0, 4).map((e) => `${e.currency} ${e.title}, ${e.local}`).join('; ')}${soon.length > 4 ? `; and ${soon.length - 4} more` : ''}. No new entries from ${cfg.newsBlackoutBeforeMin} minutes before each until one full 1-hour candle has closed after it. Close open trades and cancel pending orders before it.`);
    // localStamp starts with the time for today, with the weekday otherwise.
    if (fed) notes.push(`The Fed decides on rates ${/^\d/.test(fed.local) ? 'at' : 'on'} ${fed.local}. Every dollar pair, gold and silver can jump in seconds; spreads widen and stops can fill far from where they were set. Many traders are flat before it.`);
  }
  if (!calendar) notes.push('The live calendar did not load: check forexfactory.com for this week\'s releases.');
  for (const x of instruments) if (isNum(x.atrPctile) && x.atrPctile >= 90) notes.push(`${x.code} volatility is at the ${ordinal(x.atrPctile)} percentile of the year: the same money risk buys a much smaller position.`);

  return {
    asOf: { epochMs: nowMs, local: localStamp(nowMs, tz, nowMs), tz, ny: zoned(nowMs, NY).time },
    state,
    sessions,
    dollar,
    yields,
    vix,
    instruments,
    events,
    decisions,
    holidays,
    calendarLoaded: !!calendar,
    notes,
    errors,
    rulesAsOf: SPECS_AS_OF,
  };
}
