// GENERATED COPY of engine/calendar.js - edit engine/ and run `npm run sync`.
// Scheduled events that move currencies, metals and oil.
//
// Live: the ForexFactory weekly calendar (this week only, every release with
// its impact rating). Built in, for dates the live feed does not cover: central
// bank decisions (official 2026-27 schedules), US jobs reports and the weekly
// US oil inventory report on their usual days.

import { zonedEpoch, NY, addDays, weekdayOf, holidayOn, zoned } from './clock.js';

export const CALENDAR_AS_OF = '2026-12-08';
export const FF_THIS_WEEK = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

/**
 * Rate decisions, local time of the announcement. Sources (checked 8 Dec 2026):
 * Fed revised 2027 calendar of 12 Nov 2026 (Oct 26-27 is a strategy-only
 * meeting with no decision); ECB operational calendar of 30 Jun 2026; Bank of
 * England release of Sep 2026; Bank of Japan meetings page (2027 table). The
 * Bank of Japan has no fixed announcement time; it is usually around midday Tokyo.
 */
export const CENTRAL_BANKS = [
  {
    bank: 'Fed', currency: 'USD', title: 'FOMC rate decision', tz: NY, time: '14:00',
    dates: ['2026-12-09', '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17'],
  },
  {
    bank: 'ECB', currency: 'EUR', title: 'ECB rate decision', tz: 'Europe/Berlin', time: '14:15',
    dates: ['2026-12-17', '2027-02-04', '2027-03-18', '2027-04-29', '2027-06-10', '2027-07-22', '2027-09-09', '2027-10-28', '2027-12-16'],
  },
  {
    bank: 'BoE', currency: 'GBP', title: 'Bank of England rate decision', tz: 'Europe/London', time: '12:00',
    dates: ['2026-12-17', '2027-02-04', '2027-03-18', '2027-04-29', '2027-06-17', '2027-07-29', '2027-09-16', '2027-11-04', '2027-12-16'],
  },
  {
    bank: 'BoJ', currency: 'JPY', title: 'Bank of Japan rate decision', tz: 'Asia/Tokyo', time: '12:00', approxTime: true,
    dates: ['2026-12-18', '2027-01-22', '2027-03-18', '2027-04-28', '2027-06-11', '2027-07-22', '2027-09-22', '2027-10-29', '2027-12-17'],
  },
];
export const CENTRAL_BANKS_THROUGH = '2027-12-31';

const IMPACTS = { high: 'high', medium: 'medium', low: 'low', holiday: 'holiday' };

/** ForexFactory's weekly JSON -> [{ title, currency, at, impact, forecast, previous, source }] */
export function parseForexFactory(json) {
  const list = Array.isArray(json) ? json : [];
  return list.map((e) => ({
    title: String(e.title || '').trim(),
    currency: String(e.country || '').toUpperCase(),
    at: Date.parse(e.date),
    impact: IMPACTS[String(e.impact || '').toLowerCase()] || 'low',
    forecast: e.forecast || '',
    previous: e.previous || '',
    source: 'ForexFactory',
  })).filter((e) => Number.isFinite(e.at) && e.title);
}

/** Central bank decisions, US jobs reports and EIA oil inventories between two instants. */
export function builtInEvents(fromMs, toMs) {
  const out = [];
  for (const cb of CENTRAL_BANKS) {
    for (const d of cb.dates) {
      const at = zonedEpoch(d, cb.time, cb.tz);
      if (at >= fromMs && at <= toMs) out.push({ title: cb.title, currency: cb.currency, at, impact: 'high', source: 'built-in', approxTime: !!cb.approxTime, centralBank: cb.bank });
    }
  }
  // Walk the days in New York.
  let d = zoned(fromMs, NY).date;
  const end = zoned(toMs, NY).date;
  for (let k = 0; d <= end && k < 400; k++, d = addDays(d, 1)) {
    const wd = weekdayOf(d);
    // US jobs report: usually the first Friday at 08:30 New York (a week later when that Friday is 1 January).
    const day = Number(d.slice(8, 10));
    if (wd === 5 && day <= 7 && !(d.endsWith('-01-01'))) out.push(ev(d, '08:30', 'US jobs report (non-farm payrolls), usual date', 'USD', 'high'));
    if (wd === 5 && day >= 8 && day <= 14 && d.slice(5, 7) === '01' && weekdayOf(`${d.slice(0, 8)}01`) === 5) out.push(ev(d, '08:30', 'US jobs report (non-farm payrolls), usual date', 'USD', 'high'));
    // EIA crude inventories: Wednesday 10:30, or Thursday 11:00 after a Monday US holiday.
    const mondayOff = (dd) => { const h = holidayOn(dd); return h && (h.type === 'us' || h.type === 'closed'); };
    if (wd === 3 && !mondayOff(addDays(d, -2))) out.push(ev(d, '10:30', 'EIA crude oil inventories, usual time', 'USD', 'low', { oil: true }));
    if (wd === 4 && mondayOff(addDays(d, -3))) out.push(ev(d, '11:00', 'EIA crude oil inventories, usual time (holiday week)', 'USD', 'low', { oil: true }));
  }
  return out.filter((e) => e.at >= fromMs && e.at <= toMs);

  function ev(date, hhmm, title, currency, impact, extra = {}) {
    return { title, currency, at: zonedEpoch(date, hhmm, NY), impact, source: 'built-in', approxTime: true, ...extra };
  }
}

/** Parse user events: [{ "time": "2027-01-20T08:30-05:00", "title": "...", "currency": "USD", "impact": "high" }] */
export function userEvents(list = []) {
  return (Array.isArray(list) ? list : []).map((e) => ({
    title: String(e.title || 'Your event'),
    currency: String(e.currency || 'ALL').toUpperCase(),
    at: Date.parse(e.time || e.at),
    impact: IMPACTS[String(e.impact || 'high').toLowerCase()] || 'high',
    source: 'your config',
  })).filter((e) => Number.isFinite(e.at));
}

/**
 * All known events between two instants. Built-in events inside the live
 * feed's week are dropped when the feed loaded (the feed has them, timed exactly).
 */
export function eventsBetween(fromMs, toMs, { live = null, extraEvents = [] } = {}) {
  const liveList = live && Array.isArray(live.events) ? live.events : [];
  const cover = liveCoverage(live);
  const built = builtInEvents(fromMs, toMs).filter((e) => !cover || e.at < cover.from || e.at > cover.to);
  return [...liveList, ...built, ...userEvents(extraEvents)]
    .filter((e) => e.at >= fromMs && e.at <= toMs)
    .sort((a, b) => a.at - b.at);
}

const IMPACT_RANK = { high: 3, medium: 2, low: 1, holiday: 0 };

/**
 * Releases in the same currency at the same minute as one item: a Fed decision
 * is several calendar lines (rate, statement, projections), CPI four. Keeps the
 * fields of the most important line, with `titles` and `count` for all of them.
 * Impact is read from `eff` when present (impact for one instrument), else `impact`.
 */
export function groupEvents(list = []) {
  const out = [];
  for (const e of [...list].sort((a, b) => a.at - b.at)) {
    const g = out.find((x) => x.currency === e.currency && Math.abs(x.at - e.at) < 60000);
    if (g) g.items.push(e);
    else out.push({ currency: e.currency, at: e.at, items: [e] });
  }
  return out.map((g) => {
    const rank = (e) => IMPACT_RANK[e.eff || e.impact] ?? 0;
    const items = [...g.items].sort((a, b) => rank(b) - rank(a) || a.title.length - b.title.length);
    const lead = items[0];
    const titles = items.map((e) => e.title);
    return {
      ...lead,
      title: titles.length > 2 ? `${titles[0]} (+${titles.length - 1} more)` : titles.join(', '),
      titles,
      count: titles.length,
    };
  });
}

/** The span the live feed covers: its week, Sunday to Saturday in New York. */
export function liveCoverage(live) {
  const list = live && Array.isArray(live.events) ? live.events : [];
  if (!list.length) return null;
  const first = Math.min(...list.map((e) => e.at));
  const z = zoned(first, NY);
  const sunday = addDays(z.date, -z.weekday);
  return { from: zonedEpoch(sunday, '00:00', NY), to: zonedEpoch(addDays(sunday, 7), '00:00', NY) - 1 };
}

const OIL_EVENT = /crude|oil inventor|\beia\b|opec|petroleum|rig count/i;
const DOWN = { high: 'medium', medium: 'low', low: 'low', holiday: 'holiday' };

/**
 * How much an event matters for an instrument: 'high' | 'medium' | 'low' |
 * 'holiday' | null (not relevant).
 */
export function impactFor(ev, spec) {
  const c = ev.currency;
  const oilish = OIL_EVENT.test(ev.title) || ev.oil;
  if (spec.code === 'USOIL' && oilish) return ev.impact === 'holiday' ? 'holiday' : 'high';
  if (oilish && c === 'USD') return 'low'; // oil inventories do not move currencies much
  if (c === 'ALL') return ev.impact;
  if (c === spec.base || c === spec.quote) return ev.impact;
  if (c === 'USD' && (spec.kind === 'metal' || spec.kind === 'energy')) return ev.impact;
  if (c === 'USD') return DOWN[ev.impact]; // dollar news still moves crosses like GBPJPY
  if (c === 'CNY' && (spec.kind === 'metal' || spec.kind === 'energy')) return DOWN[ev.impact];
  return null;
}
