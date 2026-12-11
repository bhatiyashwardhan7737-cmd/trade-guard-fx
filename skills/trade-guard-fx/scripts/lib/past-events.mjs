// Dates of past high-impact US releases and market holidays, for replaying
// history. The live check gets its news from ForexFactory's weekly feed, which
// keeps no history, so the replay uses the three releases that move these
// markets most and whose dates are official:
//
//   Fed decisions  federalreserve.gov/monetarypolicy/fomccalendars.htm (14:00 New York)
//   CPI            bls.gov/bls/news-release/cpi.htm (08:30 New York)
//   Jobs report    bls.gov/bls/news-release/empsit.htm (08:30 New York)
//
// Read on 11 December 2026. The shutdown of autumn 2025 moved several releases
// and cancelled the October 2025 CPI and jobs reports: the dates below are the
// days the numbers actually came out. PPI, retail sales, GDP and speeches are
// not here, so real news risk is higher than the replay shows.

export const FOMC = [
  '2024-01-31', '2024-03-20', '2024-05-01', '2024-06-12', '2024-07-31', '2024-09-18', '2024-11-07', '2024-12-18',
  '2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
];

export const CPI = [
  '2024-02-13', '2024-03-12', '2024-04-10', '2024-05-15', '2024-06-12', '2024-07-11', '2024-08-14', '2024-09-11', '2024-10-10', '2024-11-13', '2024-12-11',
  '2025-01-15', '2025-02-12', '2025-03-12', '2025-04-10', '2025-05-13', '2025-06-11', '2025-07-15', '2025-08-12', '2025-09-11', '2025-10-24', '2025-12-18',
  '2026-01-13', '2026-02-13', '2026-03-11', '2026-04-10', '2026-05-12', '2026-06-10', '2026-07-14', '2026-08-12', '2026-09-11', '2026-10-14', '2026-11-10', '2026-12-10',
];

export const JOBS = [
  '2024-02-02', '2024-03-08', '2024-04-05', '2024-05-03', '2024-06-07', '2024-07-05', '2024-08-02', '2024-09-06', '2024-10-04', '2024-11-01', '2024-12-06',
  '2025-01-10', '2025-02-07', '2025-03-07', '2025-04-04', '2025-05-02', '2025-06-06', '2025-07-03', '2025-08-01', '2025-09-05', '2025-11-20', '2025-12-16',
  '2026-01-09', '2026-02-11', '2026-03-06', '2026-04-03', '2026-05-08', '2026-06-05', '2026-07-02', '2026-08-07', '2026-09-04', '2026-10-02', '2026-11-06', '2026-12-04',
];

// Days when US or European trading is thin or shut. The live list (engine/clock.js)
// starts in December 2026. Same types: closed, early, us, thin.
export const PAST_HOLIDAYS = {
  '2024-01-01': { name: "New Year's Day", type: 'closed' },
  '2024-02-19': { name: "US Presidents' Day", type: 'us' },
  '2024-03-29': { name: 'Good Friday', type: 'us' },
  '2024-04-01': { name: 'Easter Monday', type: 'thin' },
  '2024-05-27': { name: 'US Memorial Day', type: 'us' },
  '2024-06-19': { name: 'US Juneteenth', type: 'us' },
  '2024-07-04': { name: 'US Independence Day', type: 'us' },
  '2024-09-02': { name: 'US Labor Day', type: 'us' },
  '2024-11-28': { name: 'US Thanksgiving', type: 'us' },
  '2024-11-29': { name: 'Day after US Thanksgiving', type: 'early' },
  '2024-12-24': { name: 'Christmas Eve', type: 'early' },
  '2024-12-25': { name: 'Christmas Day', type: 'closed' },
  '2024-12-26': { name: 'Boxing Day', type: 'thin' },
  '2024-12-31': { name: "New Year's Eve", type: 'early' },
  '2025-01-01': { name: "New Year's Day", type: 'closed' },
  '2025-01-20': { name: 'US Martin Luther King Jr. Day', type: 'us' },
  '2025-02-17': { name: "US Presidents' Day", type: 'us' },
  '2025-04-18': { name: 'Good Friday', type: 'us' },
  '2025-04-21': { name: 'Easter Monday', type: 'thin' },
  '2025-05-26': { name: 'US Memorial Day', type: 'us' },
  '2025-06-19': { name: 'US Juneteenth', type: 'us' },
  '2025-07-04': { name: 'US Independence Day', type: 'us' },
  '2025-09-01': { name: 'US Labor Day', type: 'us' },
  '2025-11-27': { name: 'US Thanksgiving', type: 'us' },
  '2025-11-28': { name: 'Day after US Thanksgiving', type: 'early' },
  '2025-12-24': { name: 'Christmas Eve', type: 'early' },
  '2025-12-25': { name: 'Christmas Day', type: 'closed' },
  '2025-12-26': { name: 'Boxing Day', type: 'thin' },
  '2025-12-31': { name: "New Year's Eve", type: 'early' },
  '2026-01-01': { name: "New Year's Day", type: 'closed' },
  '2026-01-19': { name: 'US Martin Luther King Jr. Day', type: 'us' },
  '2026-02-16': { name: "US Presidents' Day", type: 'us' },
  '2026-04-03': { name: 'Good Friday', type: 'us' },
  '2026-04-06': { name: 'Easter Monday', type: 'thin' },
  '2026-05-25': { name: 'US Memorial Day', type: 'us' },
  '2026-06-19': { name: 'US Juneteenth', type: 'us' },
  '2026-07-03': { name: 'US Independence Day (observed)', type: 'us' },
  '2026-09-07': { name: 'US Labor Day', type: 'us' },
  '2026-11-26': { name: 'US Thanksgiving', type: 'us' },
  '2026-11-27': { name: 'Day after US Thanksgiving', type: 'early' },
};

/**
 * Every past event as the live calendar would list it. `E` is the engine (for
 * time zones). One low-impact line a week marks the week as covered, so the
 * engine's "usual date" guesses do not add jobs reports that never happened.
 */
export function pastEvents(E, from = '2024-01-28', to = '2026-12-12') {
  const ny = (d, hhmm) => E.zonedEpoch(d, hhmm, E.NY);
  const out = [];
  for (const d of FOMC) out.push({ title: 'FOMC rate decision', currency: 'USD', at: ny(d, '14:00'), impact: 'high' });
  for (const d of CPI) out.push({ title: 'CPI', currency: 'USD', at: ny(d, '08:30'), impact: 'high' });
  for (const d of JOBS) out.push({ title: 'US jobs report', currency: 'USD', at: ny(d, '08:30'), impact: 'high' });
  for (let d = from; d <= to; d = E.addDays(d, 1)) {
    const wd = E.weekdayOf(d);
    if (wd === 0) out.push({ title: 'Week starts', currency: 'USD', at: ny(d, '18:00'), impact: 'low' });
    // EIA crude inventories: Wednesday 10:30, or Thursday 11:00 after a Monday US holiday. High impact for oil only.
    const mon = PAST_HOLIDAYS[E.addDays(d, wd === 4 ? -3 : -2)];
    const mondayOff = mon && mon.type === 'us';
    if (wd === 3 && !mondayOff) out.push({ title: 'Crude Oil Inventories', currency: 'USD', at: ny(d, '10:30'), impact: 'low' });
    if (wd === 4 && mondayOff) out.push({ title: 'Crude Oil Inventories', currency: 'USD', at: ny(d, '11:00'), impact: 'low' });
  }
  return out.map((e) => ({ ...e, forecast: '', previous: '', source: 'official schedule' })).sort((a, b) => a.at - b.at);
}
