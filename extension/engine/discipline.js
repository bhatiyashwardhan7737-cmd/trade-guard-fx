// GENERATED COPY of engine/discipline.js - edit engine/ and run `npm run sync`.
// The circuit breaker that decides whether you should be trading at all right
// now, plus journal statistics. "Today" is the FX trading day, which rolls at
// 17:00 New York (midnight on most MetaTrader servers). Journal format:
//
// { id, symbol, side: 'long'|'short', lots, entryTime (ISO), entry, stop,
//   target, exitTime?, exit?, pnl? (net, account currency: overrides computed),
//   commission?, swap?, quoteToAcct? (exchange rate at entry), setup,
//   followedPlan?: boolean (kept to the plan once in), mistakes?: string[], notes?,
//   verdictAtEntry?, scoreAtEntry?, scoreParts?: { htf: 15, ... }, checkedAt? (ISO),
//   followedVerdict?: boolean (took a trade the check allowed), resultR? (set on closing) }
//
// A trade with no exit and no pnl is open. `qty` is accepted for `lots`.

import { fxDate, fxWeek, zoned, localStamp, userZone } from './clock.js';
import { resolveInstrument } from './instruments.js';
import { commissionPerLot, fmtMoney } from './costs.js';

const lotsOf = (t) => Number(t.lots ?? t.qty ?? 0);

export function isOpen(t) {
  return (t.exit == null || t.exit === '') && (t.pnl == null || t.pnl === '');
}

/**
 * Exchange rate from the trade's quote currency to the account currency:
 * stored on the trade, else known rates (config._usdTo), else the trade's own
 * price for USDxxx pairs.
 */
export function tradeQuoteToAcct(t, spec, config = {}) {
  if (Number(t.quoteToAcct) > 0) return Number(t.quoteToAcct);
  const acct = config.accountCurrency || 'USD';
  const usdTo = config._usdTo || {};
  const per = (c) => (c === 'USD' ? 1 : usdTo[c]);
  if (spec.quote === acct) return 1;
  if (spec.base === 'USD' && acct === 'USD') return 1 / Number(t.exit || t.entry);
  const q = per(spec.quote); const a = per(acct);
  return q && a ? a / q : NaN;
}

/** Net P&L of a closed trade in the account currency. */
export function tradePnl(t, config = {}) {
  if (t.pnl != null && t.pnl !== '') return Number(t.pnl);
  if (isOpen(t)) return 0;
  let spec;
  try { spec = resolveInstrument(t.symbol, config); } catch { return 0; }
  const dir = t.side === 'short' ? -1 : 1;
  const k = tradeQuoteToAcct(t, spec, config);
  if (!Number.isFinite(k)) return 0;
  const gross = (Number(t.exit) - Number(t.entry)) * dir * lotsOf(t) * spec.contractSize * k;
  const commission = t.commission != null ? Number(t.commission) : commissionPerLot(spec, config) * lotsOf(t);
  return gross - Math.abs(commission) + (Number(t.swap) || 0);
}

/** Money at risk when the trade was opened. */
export function tradeRisk(t, config = {}) {
  let spec;
  try { spec = resolveInstrument(t.symbol, config); } catch { return NaN; }
  const k = tradeQuoteToAcct({ ...t, exit: null }, spec, config);
  return Math.abs(Number(t.entry) - Number(t.stop)) * lotsOf(t) * spec.contractSize * k;
}

/** R multiple of a closed trade (net P&L divided by planned risk). */
export function tradeR(t, config) {
  const risk = tradeRisk(t, config);
  if (!(risk > 0)) return NaN;
  return tradePnl(t, config) / risk;
}

/**
 * Did the user follow the skill? true: the check said GO or CAUTION. false: it said
 * WAIT, NO TRADE or STOP and the trade was taken anyway. null: no check on record.
 * A stored followedVerdict (the user's own answer) wins.
 */
export function followedSkill(t) {
  if (typeof t.followedVerdict === 'boolean') return t.followedVerdict;
  const v = String(t.verdictAtEntry || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return v ? v === 'GO' || v === 'CAUTION' : null;
}

/** The score bands used in the tests and in the journal. */
export const SCORE_BANDS = [[0, 44], [45, 64], [65, 74], [75, 100]];
export const scoreBand = (s) => {
  if (s == null || s === '' || !Number.isFinite(Number(s))) return null;
  const [a, b] = SCORE_BANDS.find(([, hi]) => Number(s) <= hi) || SCORE_BANDS[3];
  return a === 0 ? 'under 45' : b === 100 ? '75+' : `${a}-${b}`;
};
const BAND_ORDER = ['75+', '65-74', '45-64', 'under 45', 'unknown'];

const exitDay = (t) => {
  const iso = t.exitTime || t.entryTime;
  return iso ? fxDate(Date.parse(iso)) : null;
};

export const DEFAULT_DISCIPLINE = {
  riskPerTradePct: 1,
  dailyLossLimitPct: 3,
  weeklyLossLimitPct: 6,
  monthlyLossLimitPct: 10,
  maxTradesPerDay: 3,
  maxConsecutiveLossesPerDay: 2,
  revengeCooldownMinutes: 30,
  reduceSizeAfterLosses: 4,
  maxOpenRiskPct: 5,
  maxSameDirectionTrades: 2,
};

/**
 * Should new risk be allowed right now?
 * status: GREEN (go ahead), AMBER (allowed, with a warning or smaller size),
 *         WAIT (cooldown running), RED (stop: no new trades until `until`).
 */
export function circuitBreaker(journal = [], config = {}, nowMs = Date.now()) {
  const c = { ...DEFAULT_DISCIPLINE, ...config };
  const balance = Number(c.balance ?? c.capital) || 0;
  const ccy = c.accountCurrency || 'USD';
  const tz = userZone(c);
  const fmt = (x) => fmtMoney(x, ccy);
  const today = fxDate(nowMs);
  const week = fxWeek(today);
  const month = today.slice(0, 7);
  const closed = journal.filter((t) => !isOpen(t)).sort((a, b) => (Date.parse(a.exitTime || a.entryTime) || 0) - (Date.parse(b.exitTime || b.entryTime) || 0));
  const open = journal.filter(isOpen);

  let pnlToday = 0; let pnlWeek = 0; let pnlMonth = 0;
  for (const t of closed) {
    const d = exitDay(t);
    const p = tradePnl(t, c);
    if (d === today) pnlToday += p;
    if (d && fxWeek(d) === week) pnlWeek += p;
    if (d && d.slice(0, 7) === month) pnlMonth += p;
  }
  const tradesToday = journal.filter((t) => t.entryTime && fxDate(Date.parse(t.entryTime)) === today).length;

  // Losing streaks (breakevens neither extend nor break a streak).
  let streakAll = 0;
  for (let k = closed.length - 1; k >= 0; k--) {
    const p = tradePnl(closed[k], c);
    if (p < 0) streakAll++;
    else if (p > 0) break;
  }
  let streakToday = 0;
  for (let k = closed.length - 1; k >= 0; k--) {
    if (exitDay(closed[k]) !== today) break;
    const p = tradePnl(closed[k], c);
    if (p < 0) streakToday++;
    else if (p > 0) break;
  }
  const lastLoss = [...closed].reverse().find((t) => tradePnl(t, c) < 0);
  const lastLossAt = lastLoss ? Date.parse(lastLoss.exitTime || lastLoss.entryTime) : null;
  const minutesSinceLastLoss = lastLossAt ? (nowMs - lastLossAt) / 60000 : null;
  const openRisk = open.reduce((a, t) => a + (tradeRisk(t, c) || 0), 0);

  const lim = {
    day: balance * c.dailyLossLimitPct / 100,
    week: balance * c.weeklyLossLimitPct / 100,
    month: balance * c.monthlyLossLimitPct / 100,
  };
  const reasons = [];
  let status = 'GREEN';
  let until = null;
  const red = (msg, u) => { status = 'RED'; reasons.push({ level: 'stop', msg }); until = until || u; };
  const amber = (msg) => { if (status === 'GREEN') status = 'AMBER'; reasons.push({ level: 'warn', msg }); };

  if (!balance) amber('Account balance is not set, so loss limits cannot be checked. Set it in settings.');
  if (balance && -pnlMonth >= lim.month) red(`Monthly loss limit hit (${fmt(pnlMonth)} vs -${fmt(lim.month)}). Stop live trading this month; demo-trade and review your journal.`, 'next month');
  if (balance && -pnlWeek >= lim.week) red(`Weekly loss limit hit (${fmt(pnlWeek)} vs -${fmt(lim.week)}). No new trades until the market reopens next week.`, 'next week');
  if (balance && -pnlToday >= lim.day) red(`Daily loss limit hit (${fmt(pnlToday)} vs -${fmt(lim.day)}). Done until the next trading day (17:00 New York).`, 'next trading day');
  if (tradesToday >= c.maxTradesPerDay) red(`Max ${c.maxTradesPerDay} trades for the day reached. More trades rarely fix a day; they usually make it worse.`, 'next trading day');
  if (streakToday >= c.maxConsecutiveLossesPerDay) red(`${streakToday} losses in a row today. Stop: the next trade after a losing streak is usually the worst one.`, 'next trading day');

  let sizeMultiplier = 1;
  if (status !== 'RED') {
    if (streakAll >= c.reduceSizeAfterLosses) { sizeMultiplier = 0.5; amber(`${streakAll} losses in a row overall: risk is halved until you book a win.`); }
    for (const [k, label] of [['day', 'daily'], ['week', 'weekly'], ['month', 'monthly']]) {
      const p = { day: pnlToday, week: pnlWeek, month: pnlMonth }[k];
      if (balance && -p >= lim[k] * 0.5) amber(`Over half of your ${label} loss limit used (${fmt(p)} of -${fmt(lim[k])}).`);
    }
    if (balance && openRisk >= balance * c.maxOpenRiskPct / 100) red(`Open risk ${fmt(openRisk)} is at your ${c.maxOpenRiskPct}% limit for all open trades. Close or tighten something first.`, 'when open risk falls');
  }

  let cooldownUntil = null;
  if (status !== 'RED' && minutesSinceLastLoss != null && minutesSinceLastLoss < c.revengeCooldownMinutes && exitDay(lastLoss) === today) {
    status = 'WAIT';
    const endMs = lastLossAt + c.revengeCooldownMinutes * 60000;
    cooldownUntil = new Date(endMs).toISOString();
    reasons.push({ level: 'wait', msg: `Cooldown after a loss: wait ${Math.ceil(c.revengeCooldownMinutes - minutesSinceLastLoss)} more min (until ${localStamp(endMs, tz, nowMs)}). This is the revenge-trade window.` });
  }

  // How much a new trade may risk without breaching any limit.
  const roomDay = balance ? lim.day + Math.min(0, pnlToday) - openRisk : Infinity;
  const roomWeek = balance ? lim.week + Math.min(0, pnlWeek) - openRisk : Infinity;
  const roomMonth = balance ? lim.month + Math.min(0, pnlMonth) - openRisk : Infinity;
  const roomHeat = balance ? balance * c.maxOpenRiskPct / 100 - openRisk : Infinity;
  const normalRisk = balance * c.riskPerTradePct / 100 * sizeMultiplier;
  const room = status === 'RED' ? 0 : Math.max(0, Math.min(normalRisk || Infinity, roomDay, roomWeek, roomMonth, roomHeat));
  // Whole cents, rounded down: 51.99999999999999 is 51.99 of room, not 52.
  const allowedRisk = Number.isFinite(room) ? Math.floor(room * 100 + 1e-6) / 100 : room;

  return {
    status,
    until,
    cooldownUntil,
    reasons,
    sizeMultiplier,
    allowedRisk,
    metrics: {
      balance,
      currency: ccy,
      fxDate: today,
      tradesToday,
      maxTradesPerDay: c.maxTradesPerDay,
      pnlToday: r2(pnlToday), pnlWeek: r2(pnlWeek), pnlMonth: r2(pnlMonth),
      dailyLimit: r2(lim.day), weeklyLimit: r2(lim.week), monthlyLimit: r2(lim.month),
      losingStreakToday: streakToday,
      losingStreak: streakAll,
      minutesSinceLastLoss: minutesSinceLastLoss == null ? null : Math.round(minutesSinceLastLoss),
      openTrades: open.length,
      openRisk: r2(openRisk),
    },
  };
}

/** Performance review of closed trades. */
export function journalStats(journal = [], config = {}) {
  const ccy = config.accountCurrency || 'USD';
  const tz = userZone(config);
  const closed = journal.filter((t) => !isOpen(t));
  const rows = closed.map((t) => ({ t, pnl: tradePnl(t, config), r: tradeR(t, config) }));
  const wins = rows.filter((x) => x.pnl > 0);
  const losses = rows.filter((x) => x.pnl < 0);
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const grossWin = sum(wins.map((x) => x.pnl));
  const grossLoss = -sum(losses.map((x) => x.pnl));
  let peak = 0; let eq = 0; let maxDd = 0; let streak = 0; let worstStreak = 0;
  const ordered = [...rows].sort((a, b) => (Date.parse(a.t.exitTime || a.t.entryTime) || 0) - (Date.parse(b.t.exitTime || b.t.entryTime) || 0));
  for (const x of ordered) {
    eq += x.pnl; peak = Math.max(peak, eq); maxDd = Math.max(maxDd, peak - eq);
    if (x.pnl < 0) { streak++; worstStreak = Math.max(worstStreak, streak); } else if (x.pnl > 0) streak = 0;
  }
  const rVals = rows.map((x) => x.r).filter(Number.isFinite);
  const group = (keyFn) => {
    const m = new Map();
    for (const x of rows) {
      const k = keyFn(x.t) ?? 'unknown';
      const g = m.get(k) || { trades: 0, wins: 0, pnl: 0 };
      g.trades++; if (x.pnl > 0) g.wins++; g.pnl += x.pnl;
      m.set(k, g);
    }
    return [...m.entries()].map(([k, g]) => ({ key: k, trades: g.trades, winRate: r1(100 * g.wins / g.trades), pnl: r2(g.pnl) })).sort((a, b) => b.pnl - a.pnl);
  };
  const mistakes = new Map();
  for (const x of rows) for (const m of x.t.mistakes || []) mistakes.set(m, (mistakes.get(m) || 0) + x.pnl);
  const followed = rows.filter((x) => x.t.followedPlan === true);
  const broke = rows.filter((x) => x.t.followedPlan === false);
  // Trades the check allowed, trades taken against it, and trades it never saw.
  const sum1 = (want) => {
    const g = rows.filter((x) => followedSkill(x.t) === want);
    const rs = g.map((x) => x.r).filter(Number.isFinite);
    return { trades: g.length, winRate: g.length ? r1(100 * g.filter((x) => x.pnl > 0).length / g.length) : null, avgR: rs.length ? r2(sum(rs) / rs.length) : null, pnl: r2(sum(g.map((x) => x.pnl))) };
  };
  const entryLocal = (t) => (t.entryTime ? zoned(Date.parse(t.entryTime), tz) : null);
  const stats = {
    currency: ccy,
    trades: rows.length,
    wins: wins.length,
    losses: losses.length,
    breakevens: rows.length - wins.length - losses.length,
    winRate: rows.length ? r1(100 * wins.length / rows.length) : null,
    avgWin: wins.length ? r2(grossWin / wins.length) : null,
    avgLoss: losses.length ? r2(-grossLoss / losses.length) : null,
    payoff: wins.length && losses.length ? r2((grossWin / wins.length) / (grossLoss / losses.length)) : null,
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : null,
    netPnl: r2(grossWin - grossLoss),
    expectancyPerTrade: rows.length ? r2((grossWin - grossLoss) / rows.length) : null,
    expectancyR: rVals.length ? r2(sum(rVals) / rVals.length) : null,
    maxDrawdown: r2(maxDd),
    worstLosingStreak: worstStreak,
    bySymbol: group((t) => String(t.symbol || '').toUpperCase()),
    bySetup: group((t) => t.setup),
    byHorizon: group((t) => t.horizon),
    byHour: group((t) => { const z = entryLocal(t); return z ? `${z.time.slice(0, 2)}:00` : null; }),
    byWeekday: group((t) => { const z = entryLocal(t); return z ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][z.weekday] : null; }),
    byVerdict: group((t) => t.verdictAtEntry),
    byScore: group((t) => scoreBand(t.scoreAtEntry)).sort((a, b) => BAND_ORDER.indexOf(a.key) - BAND_ORDER.indexOf(b.key)),
    skill: { followed: sum1(true), ignored: sum1(false), unchecked: sum1(null) },
    mistakes: [...mistakes.entries()].map(([k, pnl]) => ({ mistake: k, pnl: r2(pnl) })).sort((a, b) => a.pnl - b.pnl),
    planFollowed: { trades: followed.length, pnl: r2(sum(followed.map((x) => x.pnl))) },
    planBroken: { trades: broke.length, pnl: r2(sum(broke.map((x) => x.pnl))) },
  };
  stats.notes = coachNotes(stats);
  return stats;
}

function coachNotes(s) {
  const fmt = (x) => fmtMoney(x, s.currency);
  const notes = [];
  if (!s.trades) return ['No closed trades yet. Log every trade, including the ones you skip, so the review has something to learn from.'];
  if (s.trades < 30) notes.push(`Only ${s.trades} closed trade${s.trades === 1 ? '' : 's'}: too few to judge an edge. Treat the numbers as provisional until you have 30-50.`);
  if (s.expectancyR != null) notes.push(s.expectancyR > 0 ? `Positive expectancy of ${s.expectancyR}R per trade so far.` : `Negative expectancy (${s.expectancyR}R per trade). Cut size or go back to a demo account until it turns positive.`);
  if (s.payoff != null && s.winRate != null) {
    const needed = 100 / (1 + s.payoff);
    notes.push(`With average win/loss of ${s.payoff}, you need a win rate above ${needed.toFixed(0)}% to make money; yours is ${s.winRate}%.`);
  }
  const MIN_PER_GROUP = 10;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  for (const [list, what] of [[s.bySetup, 'Setup'], [s.bySymbol, 'Instrument']]) {
    const tested = list.filter((g) => g.key !== 'unknown' && g.trades >= MIN_PER_GROUP);
    if (tested.length >= 2) {
      const best = tested[0];
      const worst = tested[tested.length - 1];
      if (worst.pnl < 0) notes.push(`${what} "${worst.key}" lost ${fmt(worst.pnl)} over ${plural(worst.trades, 'trade')}${best.pnl > 0 ? `, while "${best.key}" made ${fmt(best.pnl)}` : ''}. Consider dropping or reworking "${worst.key}".`);
    }
  }
  if (s.bySetup.length >= 2 && !s.bySetup.some((g) => g.key !== 'unknown' && g.trades >= MIN_PER_GROUP)) notes.push(`Setup comparisons start once a setup has ${MIN_PER_GROUP}+ trades; tag every trade with a setup name.`);
  if (s.mistakes.length) notes.push(`Costliest mistake: "${s.mistakes[0].mistake}" (${fmt(s.mistakes[0].pnl)}).`);
  const { followed, ignored, unchecked } = s.skill;
  const rOf = (g) => (g.avgR == null ? fmt(g.pnl) : `${g.avgR >= 0 ? '+' : ''}${g.avgR}R a trade`);
  if (followed.trades && ignored.trades) notes.push(`Followed the skill: ${rOf(followed)} over ${plural(followed.trades, 'trade')}. Ignored it: ${rOf(ignored)} over ${plural(ignored.trades, 'trade')}.${Math.min(followed.trades, ignored.trades) < 30 ? ' Too few to prove anything yet.' : ''}`);
  else if (ignored.trades) notes.push(`${plural(ignored.trades, 'trade')} taken against the verdict (${rOf(ignored)}).`);
  if (unchecked.trades >= 5 && unchecked.trades >= s.trades / 2) notes.push(`${plural(unchecked.trades, 'trade')} had no check on record: run the check first, so the review can compare.`);
  if (s.planBroken.trades && s.planFollowed.trades) notes.push(`Plan followed: ${fmt(s.planFollowed.pnl)} over ${plural(s.planFollowed.trades, 'trade')}. Plan broken: ${fmt(s.planBroken.pnl)} over ${plural(s.planBroken.trades, 'trade')}.`);
  return notes;
}

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
