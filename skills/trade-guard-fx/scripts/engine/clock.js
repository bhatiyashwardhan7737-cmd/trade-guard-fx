// GENERATED COPY of engine/clock.js - edit engine/ and run `npm run sync`.
// Clocks for a 24-hour market: time zones with daylight saving (through Intl,
// so no tables to maintain), the FX trading day that rolls at 17:00 New York,
// the four sessions, the weekend, the metals and oil daily break, and holidays.

export const NY = 'America/New_York';
export const LONDON = 'Europe/London';
export const TOKYO = 'Asia/Tokyo';
export const SYDNEY = 'Australia/Sydney';

const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_MS = 86400000;
const fmtCache = new Map();

export function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
}

export function fmtMinutes(mins) {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** The user's time zone: config.timeZone, else the system's. */
export function userZone(config = {}) {
  if (config.timeZone) return config.timeZone;
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

function formatter(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Calendar parts of an instant in a time zone. */
export function zoned(epochMs = Date.now(), tz = 'UTC') {
  const o = {};
  for (const p of formatter(tz).formatToParts(new Date(epochMs))) o[p.type] = p.value;
  const hour = Number(o.hour) % 24;
  const minutes = hour * 60 + Number(o.minute);
  return {
    epochMs, tz,
    date: `${o.year}-${o.month}-${o.day}`,
    time: fmtMinutes(minutes),
    minutes,
    seconds: Number(o.second),
    weekday: WD[o.weekday],
  };
}

/** Offset of a zone from UTC at an instant, in minutes (New York in winter: -300). */
export function zoneOffsetMinutes(tz, epochMs) {
  const z = zoned(epochMs, tz);
  const [y, mo, d] = z.date.split('-').map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, Math.floor(z.minutes / 60), z.minutes % 60, z.seconds);
  return Math.round((asUtc - Math.floor(epochMs / 1000) * 1000) / 60000);
}

/** Epoch ms for a wall-clock date and time in a zone. */
export function zonedEpoch(dateStr, hhmm, tz) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d) + toMinutes(hhmm) * 60000;
  let t = guess - zoneOffsetMinutes(tz, guess) * 60000;
  const off2 = zoneOffsetMinutes(tz, t);
  t = guess - off2 * 60000;
  return t;
}

export function addDays(dateStr, n) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

export function weekdayOf(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

/** "2026-12-10" -> "Thu 10 Dec" */
export function shortDate(dateStr) {
  const [, mo, d] = dateStr.split('-').map(Number);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekdayOf(dateStr)];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mo - 1];
  return `${wd} ${d} ${mon}`;
}

/** Short zone label for display: "GMT+4", "EST", "UTC". */
export function zoneLabel(tz, epochMs = Date.now()) {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(epochMs));
    return (p.find((x) => x.type === 'timeZoneName') || {}).value || tz;
  } catch { return tz; }
}

/** "14:00" in the user's zone, with "Wed 9 Dec" when it is not today there. */
export function localStamp(epochMs, tz, nowMs = Date.now(), { withZone = true } = {}) {
  const z = zoned(epochMs, tz);
  const today = zoned(nowMs, tz).date;
  const day = z.date === today ? '' : `${shortDate(z.date)} `;
  return `${day}${z.time}${withZone ? ` ${zoneLabel(tz, epochMs)}` : ''}`;
}

// ---------------------------------------------------------------------------
// The FX trading day: rolls at 17:00 New York (MetaTrader servers on
// GMT+2/+3 show this as midnight). Daily loss limits and "today" use it.
// ---------------------------------------------------------------------------

/** FX trading date of an instant: the New York date seven hours later. */
export function fxDate(epochMs = Date.now()) {
  return zoned(epochMs + 7 * 3600000, NY).date;
}

/** Epoch ms when an FX trading date starts (17:00 New York the evening before). */
export function fxDayStart(fxDateStr) {
  return zonedEpoch(addDays(fxDateStr, -1), '17:00', NY);
}

/** Monday of the FX week an FX date belongs to. */
export function fxWeek(fxDateStr) {
  const wd = weekdayOf(fxDateStr);
  return addDays(fxDateStr, -(wd === 0 ? 6 : wd - 1));
}

// ---------------------------------------------------------------------------
// Holidays. FX trades through most of them, but liquidity is thin, and
// CME metals and oil close early or not at all. Dates checked Dec 2026.
//   closed: most brokers have no market
//   early:  thin, US metals and oil close early
//   us:     US holiday: CME metals and oil halt early; FX thin in New York hours
//   thin:   UK/European holiday: FX thin in London hours
// ---------------------------------------------------------------------------

export const MARKET_HOLIDAYS = {
  '2026-12-24': { name: 'Christmas Eve', type: 'early' },
  '2026-12-25': { name: 'Christmas Day', type: 'closed' },
  '2026-12-28': { name: 'UK Boxing Day (substitute)', type: 'thin' },
  '2026-12-31': { name: "New Year's Eve", type: 'early' },
  '2027-01-01': { name: "New Year's Day", type: 'closed' },
  '2027-01-18': { name: 'US Martin Luther King Jr. Day', type: 'us' },
  '2027-02-15': { name: "US Presidents' Day", type: 'us' },
  '2027-03-26': { name: 'Good Friday', type: 'us' },
  '2027-03-29': { name: 'Easter Monday', type: 'thin' },
  '2027-05-03': { name: 'UK Early May bank holiday', type: 'thin' },
  '2027-05-31': { name: 'US Memorial Day and UK Spring bank holiday', type: 'us' },
  '2027-06-18': { name: 'US Juneteenth (observed)', type: 'us' },
  '2027-07-05': { name: 'US Independence Day (observed)', type: 'us' },
  '2027-08-30': { name: 'UK Summer bank holiday', type: 'thin' },
  '2027-09-06': { name: 'US Labor Day', type: 'us' },
  '2027-11-25': { name: 'US Thanksgiving', type: 'us' },
  '2027-11-26': { name: 'Day after US Thanksgiving', type: 'early' },
  '2027-12-24': { name: 'Christmas Eve (US Christmas observed)', type: 'early' },
  '2027-12-27': { name: 'UK Christmas (substitute)', type: 'thin' },
  '2027-12-28': { name: 'UK Boxing Day (substitute)', type: 'thin' },
  '2027-12-31': { name: "New Year's Eve", type: 'early' },
};
export const HOLIDAYS_COMPLETE_THROUGH = '2027-12-31';

export function holidayOn(dateStr, extra = {}) {
  const x = extra[dateStr];
  if (x) return typeof x === 'string' ? { name: x, type: 'closed' } : x;
  return MARKET_HOLIDAYS[dateStr] || null;
}

// ---------------------------------------------------------------------------
// Sessions and market state
// ---------------------------------------------------------------------------

export const SESSIONS = [
  { key: 'sydney', name: 'Sydney', tz: SYDNEY, open: '07:00', close: '16:00' },
  { key: 'tokyo', name: 'Tokyo', tz: TOKYO, open: '09:00', close: '18:00' },
  { key: 'london', name: 'London', tz: LONDON, open: '08:00', close: '17:00' },
  { key: 'newyork', name: 'New York', tz: NY, open: '08:00', close: '17:00' },
];

/** Which of the four sessions are open at an instant (weekdays in each centre). */
export function openSessions(epochMs = Date.now()) {
  return SESSIONS.filter((s) => {
    const z = zoned(epochMs, s.tz);
    if (z.weekday === 0 || z.weekday === 6) return false;
    return z.minutes >= toMinutes(s.open) && z.minutes < toMinutes(s.close);
  }).map((s) => s.key);
}

/** Next open of each session after an instant, as epoch ms. */
export function nextSessionOpens(epochMs = Date.now()) {
  return SESSIONS.map((s) => {
    let d = zoned(epochMs, s.tz).date;
    for (let k = 0; k < 8; k++) {
      const t = zonedEpoch(d, s.open, s.tz);
      const wd = weekdayOf(d);
      if (t > epochMs && wd >= 1 && wd <= 5) return { ...s, at: t };
      d = addDays(d, 1);
    }
    return { ...s, at: null };
  });
}

/**
 * Trading phase for an instrument, from the clocks in New York and London:
 *   'asia' | 'london' | 'overlap' | 'newyork' | 'late' | 'rollover' | 'closed'
 */
export function tradingPhase(epochMs = Date.now()) {
  const ny = zoned(epochMs, NY);
  const ldn = zoned(epochMs, LONDON);
  const m = ny.minutes;
  if (m >= toMinutes('16:55') && m < toMinutes('18:15')) return 'rollover';
  const inLondon = ldn.minutes >= toMinutes('08:00') && ldn.minutes < toMinutes('17:00');
  const inNy = m >= toMinutes('08:00') && m < toMinutes('17:00');
  if (inLondon && inNy) return 'overlap';
  if (inLondon) return 'london';
  if (inNy) return m >= toMinutes('15:00') ? 'late' : 'newyork';
  return 'asia';
}

export const PHASE_LABELS = {
  asia: 'Asian session', london: 'London session', overlap: 'London / New York overlap',
  newyork: 'New York session', late: 'Late New York', rollover: 'Rollover hours', closed: 'Market closed',
};

/**
 * Daily trading hours in New York time, for markets that close every day:
 * 18:00 to 17:00 for metals, oil and US30 (a one-hour break), or what the user
 * set for their broker (spec.hours, e.g. "09:30-16:00"). null = around the clock.
 */
export function dailyHours(spec = {}) {
  const m = /^(\d{1,2}:[0-5]\d)\s*-\s*(\d{1,2}:[0-5]\d)$/.exec(String(spec.hours || (spec.dailyBreak ? '18:00-17:00' : '')).trim());
  if (!m) return null;
  const open = toMinutes(m[1]) % 1440;
  const close = toMinutes(m[2]) % 1440;
  return open === close ? null : { open, close };
}

const PHASE_EDGES = [
  [LONDON, 8 * 60, 'London opens'], [NY, 8 * 60, 'New York opens'], [LONDON, 17 * 60, 'London closes'],
  [NY, 15 * 60, 'New York winds down'], [NY, 16 * 60 + 55, 'rollover hours begin'], [NY, 18 * 60 + 15, 'rollover hours end'],
];

/** The next moment the trading session changes, or this market closes for the day. */
export function nextSessionEdge(epochMs = Date.now(), spec = {}) {
  const now = { [LONDON]: zoned(epochMs, LONDON).minutes, [NY]: zoned(epochMs, NY).minutes };
  const hrs = dailyHours(spec);
  let best = null;
  for (const [tz, minute, label] of hrs ? [...PHASE_EDGES, [NY, hrs.close, 'the market closes for the day']] : PHASE_EDGES) {
    const left = ((minute - now[tz]) % 1440 + 1440) % 1440 || 1440;
    const at = epochMs - (epochMs % 60000) + left * 60000;
    if (!best || at < best.at) best = { at, label };
  }
  return best;
}

/** When the first full 1-hour candle that starts at or after an instant has closed. */
export function fullHourAfter(epochMs) {
  return (Math.ceil(epochMs / 3600000) + 1) * 3600000;
}

/**
 * Is the market for this instrument open right now?
 * state: 'open' | 'weekend' | 'holiday' | 'daily-break' | 'rollover'
 * `rollover` means open but spreads are usually wide (17:00 to 18:15 New York).
 */
export function marketState(epochMs = Date.now(), spec = {}, extraHolidays = {}) {
  const ny = zoned(epochMs, NY);
  const m = ny.minutes;
  const wd = ny.weekday;
  const fx = fxDate(epochMs);
  const hol = holidayOn(fx, extraHolidays);
  const reopen = nextOpen(epochMs, spec, extraHolidays);
  const base = { nyTime: ny.time, nyDate: ny.date, fxDate: fx, phase: tradingPhase(epochMs), sessions: openSessions(epochMs), holiday: hol, reopensAt: reopen };
  const weekendClosed = wd === 6 || (wd === 5 && m >= toMinutes('17:00')) || (wd === 0 && m < toMinutes('17:00'));
  if (weekendClosed) return { ...base, state: 'weekend', open: false, phase: 'closed', label: 'Weekend: market closed' };
  if (hol && hol.type === 'closed') return { ...base, state: 'holiday', open: false, phase: 'closed', label: `${hol.name}: market closed at most brokers` };
  const hrs = dailyHours(spec);
  if (hrs && (hrs.close < hrs.open ? m >= hrs.close && m < hrs.open : m >= hrs.close || m < hrs.open)) {
    const usual = hrs.close === 17 * 60 && hrs.open === 18 * 60;
    return { ...base, state: 'daily-break', open: false, phase: 'closed', label: usual ? 'Daily break (17:00-18:00 New York): no trading' : `Outside trading hours (${fmtMinutes(hrs.open)}-${fmtMinutes(hrs.close)} New York): no trading` };
  }
  const minutesToWeekClose = wd === 5 ? Math.min(17 * 60, hrs && hrs.close > m ? hrs.close : 17 * 60) - m : null;
  if (m >= toMinutes('16:55') && m < toMinutes('18:15')) {
    return { ...base, state: 'rollover', open: true, label: 'Rollover: spreads are usually wide until about 18:15 New York', minutesToWeekClose };
  }
  return { ...base, state: 'open', open: true, label: hol ? `Open (${hol.name}: thin trading)` : `Open: ${PHASE_LABELS[base.phase]}`, minutesToWeekClose };
}

/** When the market next opens (Sunday 17:00 New York, or after a break/holiday). */
function nextOpen(epochMs, spec, extraHolidays) {
  const ny = zoned(epochMs, NY);
  const hrs = dailyHours(spec);
  let d = ny.date;
  for (let k = 0; k < 10; k++) {
    // Sessions open at 17:00 New York (18:00 for instruments with a daily break), Sunday to Thursday.
    const t = zonedEpoch(d, hrs ? fmtMinutes(hrs.open) : '17:00', NY);
    const opensForFx = fxDate(t + 60000);
    const wd = weekdayOf(opensForFx);
    if (t > epochMs && wd >= 1 && wd <= 5 && !(holidayOn(opensForFx, extraHolidays)?.type === 'closed')) return t;
    d = addDays(d, 1);
  }
  return null;
}

/** Rollover instants (17:00 New York) strictly after `fromMs`, `n` of them, skipping weekends. */
export function rolloversAfter(fromMs, n) {
  const out = [];
  let d = zoned(fromMs, NY).date;
  for (let k = 0; out.length < n && k < n * 3 + 7; k++) {
    const t = zonedEpoch(d, '17:00', NY);
    const wd = weekdayOf(d);
    if (t > fromMs && wd >= 1 && wd <= 5) out.push({ at: t, nyDate: d, weekday: wd });
    d = addDays(d, 1);
  }
  return out;
}
