// GENERATED COPY of engine/sweep.js - edit engine/ and run `npm run sync`.
// Stop hunts ("sweeps"): price trades through a level, takes the stops resting
// there, and then a 1-hour candle closes back on the right side of the level.
//
// Only closed candles can confirm one. The candle that is still forming is read
// for one purpose: to take a confirmation away when price has gone past the
// sweep's low (or high) again.

const HOUR = 3600e3;

/**
 * The 1-hour candles that have closed and whose prices have arrived. Yahoo's
 * futures prices run about ten minutes behind, so just after the hour the last
 * candle can be closed by the clock but incomplete in the data.
 */
export function completedHours(hours, nowMs, dataMs = nowMs) {
  return hours.filter((b) => {
    const end = b.t * 1000 + HOUR;
    return end <= nowMs && (dataMs >= end - 60e3 || nowMs >= end + 20 * 60e3);
  });
}

/**
 * Where a sweep of `level` stands.
 *
 * hours: 1-hour bars { t (seconds), o, h, l, c }, oldest first, the forming one included
 * dir:   1 for a buy (the sweep goes below the level), -1 for a sell
 * atr:   1-hour ATR
 *
 * state: 'no-data'
 *        'untouched'   price has not traded through the level (throughNow: it has, in the open candle)
 *        'unclear'     price has traded through it for the whole lookback: nothing was swept
 *        'waiting'     price went through, and no closed candle is back yet
 *                      (retaken: one was, but price has gone past the sweep's low or high again)
 *        'confirmed'   a closed candle is back on the right side
 *        'late'        confirmed more than `maxAgeHours` ago
 *        'broken'      a candle closed more than `breakAtr` past the level: a real break
 */
export function sweepState({ hours = [], level, dir, atr, nowMs = Date.now(), dataMs = nowMs, breakAtr = 1, maxAgeHours = 3, lookbackHours = 24 }) {
  const done = completedHours(hours, nowMs, dataMs).slice(-lookbackHours);
  const lastEnd = Math.floor(nowMs / HOUR) * HOUR;
  // Closed by the clock, but its last prices are still on the way.
  const delayed = hours.some((b) => b.t * 1000 + HOUR === lastEnd) && !done.some((b) => b.t * 1000 + HOUR === lastEnd);
  const base = {
    level, dir, atr, nextCloseAt: lastEnd + HOUR, dataReadyAt: delayed ? lastEnd + 12 * 60e3 : null,
    throughNow: false, retaken: false, sweptAt: null, extreme: null, pastAtr: null, confirmedAt: null, close: null,
  };
  if (!done.length || !(atr > 0)) return { ...base, state: 'no-data' };

  const through = (b) => (dir === 1 ? b.l < level : b.h > level);
  const past = (b) => (level - b.c) * dir; // above 0: closed on the wrong side
  const back = (b) => past(b) < 0;
  const reach = (list) => (dir === 1 ? Math.min(...list.map((b) => b.l)) : Math.max(...list.map((b) => b.h)));
  const forming = hours.filter((b) => b.t * 1000 + HOUR > nowMs || (delayed && b.t * 1000 + HOUR === lastEnd));
  const end = done.length - 1;

  let j = end;
  while (j >= 0 && !through(done[j])) j--;
  if (j < 0) return { ...base, state: 'untouched', throughNow: forming.some(through) };

  // The whole visit past the level: the run of candles that traded through it.
  let i = j;
  while (i > 0 && (through(done[i - 1]) || !back(done[i - 1]))) i--;
  const visit = done.slice(i, j + 1);
  const worst = visit.reduce((a, b) => (past(b) > past(a) ? b : a));
  const swept = { ...base, sweptAt: done[i].t * 1000, extreme: reach(visit), pastAtr: past(worst) / atr };
  if (past(worst) > breakAtr * atr) return { ...swept, state: 'broken', close: worst.c };
  if (i === 0 && done.length === lookbackHours) return { ...swept, state: 'unclear' };
  if (!back(done[j]) && j === end) return { ...swept, state: 'waiting', close: done[j].c };

  const c = back(done[j]) ? done[j] : done[j + 1];
  const confirmedAt = c.t * 1000 + HOUR;
  if (forming.length && (dir === 1 ? reach(forming) < swept.extreme : reach(forming) > swept.extreme)) {
    return { ...swept, state: 'waiting', retaken: true, extreme: reach(forming) };
  }
  return { ...swept, state: nowMs - confirmedAt > maxAgeHours * HOUR ? 'late' : 'confirmed', confirmedAt, close: c.c };
}
