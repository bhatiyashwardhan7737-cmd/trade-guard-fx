// GENERATED COPY of engine/manage.js - edit engine/ and run `npm run sync`.
// Open trades and pending orders around high-impact news. The gate only looks at
// new trades; this answers "what do I do with the one I already have?".
// It tells the user what to do and by when. It never closes or cancels anything.

import { resolveInstrument, fmtPrice } from './instruments.js';
import { eventsBetween, groupEvents, impactFor, liveCoverage } from './calendar.js';
import { localStamp, userZone, fullHourAfter, marketState, zoned, shortDate, NY } from './clock.js';
import { resolveConfig } from './config.js';

const MIN = 60000;
const num = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));

export const STOP_FILL_WARNING = 'Your stop is not a guarantee: when price jumps over it, it fills at the next price, which can be much worse.';

/**
 * trade: { symbol, side, entry, stop, target, kind }
 *   kind: 'trade' (open), 'order' (pending), or null when the user did not say
 *
 * status: 'ACT'   high-impact news within the hour: close the trade or cancel the order
 *         'WAIT'  it is just out: nothing new until one full 1-hour candle has closed
 *         'OK'    no high-impact news close by
 */
export function manageTrade({ trade, calendar = null, config = {}, nowMs = Date.now() }) {
  const cfg = resolveConfig(config);
  const spec = resolveInstrument(trade.symbol, cfg);
  const tz = userZone(cfg);
  const at = (t) => localStamp(t, tz, nowMs);
  const side = ['short', 'sell', 's'].includes(String(trade.side || 'long').toLowerCase()) ? 'short' : 'long';
  const kind = ['trade', 'order'].includes(trade.kind) ? trade.kind : null;
  const entry = num(trade.entry);
  const stop = num(trade.stop);
  const before = cfg.newsManageBeforeMin;

  const events = groupEvents(eventsBetween(nowMs - 2 * 3600e3, nowMs + 7 * 86400e3, { live: calendar, extraEvents: cfg.extraEvents })
    .filter((e) => impactFor(e, spec) === 'high'))
    .map((e) => ({ title: e.title, currency: e.currency, at: e.at, local: at(e.at), approxTime: !!e.approxTime, clearAt: Math.max(e.at + cfg.newsBlackoutAfterMin * MIN, fullHourAfter(e.at)) }));
  const ahead = events.filter((e) => e.at > nowMs);
  const soon = ahead.find((e) => e.at - nowMs <= before * MIN) || null;
  const just = [...events].reverse().find((e) => e.at <= nowMs && nowMs < e.clearAt) || null;
  const name = (e) => `${e.currency} ${e.title}`;

  const what = { trade: 'Close this trade', order: 'Cancel this order' }[kind] || 'Close this trade or cancel this order';
  const notes = [];
  let status = 'OK';
  let title;
  let detail;
  let deadline = null;
  if (soon) {
    status = 'ACT';
    deadline = soon.at;
    const left = Math.max(1, Math.round((soon.at - nowMs) / MIN));
    title = `${what} before ${at(soon.at)}`;
    detail = `${name(soon)} comes out then${soon.approxTime ? ' (usual time, check it)' : ''}, in ${left} minute${left === 1 ? '' : 's'}. Spreads widen in the last minutes, so do not leave it until the end.`;
    notes.push(stop == null && kind !== 'order' ? 'This trade has no stop-loss: nothing limits the loss if price jumps.' : STOP_FILL_WARNING);
    notes.push(`After the release, no new trade or order until one full 1-hour candle has closed (${at(soon.clearAt)}).`);
  } else if (just) {
    status = 'WAIT';
    deadline = just.clearAt;
    title = `${kind === 'trade' ? 'Do not add to this trade' : kind === 'order' ? 'Cancel this order and place nothing new' : 'No new trade or order'} before ${at(just.clearAt)}`;
    detail = `${name(just)} came out at ${at(just.at)}. Wait until one full 1-hour candle has closed after it.`;
    if (stop != null || kind === 'order') notes.push(STOP_FILL_WARNING);
  } else {
    const next = ahead[0];
    title = `No high-impact news for ${spec.code} in the next ${before} minutes`;
    // The live feed covers one week. Past its end, "none" only means "none known yet".
    const cover = liveCoverage(calendar);
    const limit = cover && cover.to < (next ? next.at : nowMs + 7 * 86400e3) ? ` The live calendar ends on ${shortDate(zoned(cover.to, NY).date)}: run this again after the weekend for next week's releases.` : '';
    detail = next
      ? (limit ? `Next one known: ${name(next)}, ${next.local}.${limit}` : `Next: ${name(next)}, ${next.local}. Run this again from ${at(next.at - before * MIN)}.`)
      : `None listed${limit ? ` so far.${limit}` : ' for the next 7 days.'}`;
  }

  if (status !== 'ACT' && kind !== 'order' && stop == null) notes.push('This trade has no stop-loss. Put one on it now, at the price where your idea is wrong.');
  if (kind === 'order') notes.push('A resting order can fill after the reason for it has gone. Cancel it, set a price alert at the same price, and run the check again when it triggers.');
  const ms = marketState(nowMs, spec, cfg.extraHolidays);
  if (kind !== 'order' && ms.open && ms.minutesToWeekClose != null && ms.minutesToWeekClose <= 120) {
    notes.push(`The market closes for the weekend in ${ms.minutesToWeekClose} minutes. A trade still open then can reopen well past its stop.`);
  }
  if (!calendar) notes.push('The live calendar did not load. Only central bank decisions, US jobs reports and oil inventories (usual dates) were checked: look at forexfactory.com too.');

  return {
    status,
    title,
    detail,
    deadline: deadline ? { at: deadline, local: at(deadline) } : null,
    event: soon || just,
    next: ahead[0] || null,
    notes,
    trade: { symbol: spec.code, name: spec.name, side, entry, stop, target: num(trade.target), kind, id: trade.id ?? null },
    text: `${side === 'long' ? 'BUY' : 'SELL'} ${spec.code}${entry == null ? '' : ` at ${fmtPrice(spec, entry)}`}${stop == null ? '' : `, stop ${fmtPrice(spec, stop)}`}`,
    asOf: { epochMs: nowMs, local: at(nowMs), tz },
  };
}
