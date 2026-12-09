// The four trading sessions on one 24-hour strip in your own time: when
// Sydney, Tokyo, London and New York trade, the rollover hour when spreads
// widen, and the day's high-impact news. Pure: unit-tested in Node.

import { SESSIONS, zoned, zonedEpoch, addDays, weekdayOf, NY } from '../engine/clock.js';

/**
 * @param {number} nowMs
 * @param {string} tz  the user's time zone
 * @param {{events?: Array<{at:number,title:string,currency:string,impact:string}>}} opts
 * @returns {{date:string, now:number, rows:Array, roll:Array, marks:Array}}
 *   positions (`left`, `width`, `now`) are percentages of your local day.
 */
export function sessionStrip(nowMs, tz, { events = [] } = {}) {
  const today = zoned(nowMs, tz).date;
  const start = zonedEpoch(today, '00:00', tz);
  const end = zonedEpoch(addDays(today, 1), '00:00', tz);
  const len = end - start;
  const pos = (t) => ((t - start) / len) * 100;
  const clip = (a, b) => {
    const x = Math.max(a, start);
    const y = Math.min(b, end);
    return y > x ? { left: pos(x), width: pos(y) - pos(x), from: a, to: b } : null;
  };

  const rows = SESSIONS.map((s) => {
    const segs = [];
    const home = zoned(nowMs, s.tz).date;
    for (const k of [-1, 0, 1]) {
      const d = addDays(home, k);
      const wd = weekdayOf(d);
      if (wd === 0 || wd === 6) continue; // sessions trade Monday to Friday in their own city
      const seg = clip(zonedEpoch(d, s.open, s.tz), zonedEpoch(d, s.close, s.tz));
      if (seg) segs.push(seg);
    }
    return { key: s.key, name: s.name, segs, open: segs.some((g) => nowMs >= g.from && nowMs < g.to) };
  });

  // Rollover (16:55-18:15 New York) on Monday to Thursday, and the first hour
  // after Sunday's 17:00 reopen, when spreads are just as wide.
  const roll = [];
  const nyToday = zoned(nowMs, NY).date;
  for (const k of [-1, 0, 1]) {
    const d = addDays(nyToday, k);
    const wd = weekdayOf(d);
    if (wd === 5 || wd === 6) continue;
    const seg = clip(zonedEpoch(d, wd === 0 ? '17:00' : '16:55', NY), zonedEpoch(d, '18:15', NY));
    if (seg) roll.push(seg);
  }

  const marks = events
    .filter((e) => e.impact === 'high' && e.at >= start && e.at < end)
    .map((e) => ({ at: e.at, title: e.title, currency: e.currency, left: pos(e.at) }));

  return { date: today, now: pos(nowMs), rows, roll, marks };
}
