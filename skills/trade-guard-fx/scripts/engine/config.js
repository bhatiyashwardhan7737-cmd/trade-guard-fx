// GENERATED COPY of engine/config.js - edit engine/ and run `npm run sync`.
// User settings with safe defaults. Every threshold the gate uses lives here,
// so each user can tune the rules to their own plan and their broker's specs.

import { DEFAULT_DISCIPLINE } from './discipline.js';
import { DEFAULT_WATCHLIST, POLICY_RATES, instrumentCode } from './instruments.js';

export const DEFAULT_CONFIG = {
  balance: 0, // account balance in the account currency (required for sizing and loss limits)
  accountCurrency: 'USD', // USD, EUR, GBP, AED, ... (non-USD accounts need one extra rate fetch)
  timeZone: null, // e.g. "Asia/Dubai"; null = this computer's time zone
  leverage: null, // null = ESMA retail caps (30:1 FX majors, 20:1 gold, 10:1 silver and oil); or 500, or { "gold": 100 }
  commissionPerLot: 0, // round turn per 1.00 lot, account currency (raw/ECN accounts: often 6-7)
  instruments: {}, // per instrument: { "XAUUSD": { "contractSize": 100, "spread": 0.25, "swapLong": -52, "swapShort": 18, "digits": 2 } }
  maxMarginUsePct: 50, // a new trade may tie up at most this share of the balance in margin

  ...DEFAULT_DISCIPLINE, // risk %, daily/weekly/monthly loss limits, trades/day, streaks, cooldown
  riskTolerancePct: 10, // the minimum lot may exceed the per-trade risk budget by this much (with a warning)

  minRewardRisk: 1.5, // warn below this R:R after costs (blocks below 1.0)
  goScore: 65, // setup score needed for GO
  minScoreToTrade: 45, // below this the setup is rejected as low quality
  maxWarningsForGo: 2, // more warnings than this downgrade GO to CAUTION
  maxEntryDistanceAtr: 0.6, // WAIT if price is further than this (in ATR) from your entry

  spreadWarnPctOfStop: 10, // warn when the spread is this share of the stop distance
  spreadBlockPctOfStop: 25, // block when it is this large (the stop sits inside the noise of the spread)
  newsBlackoutBeforeMin: 30, // WAIT this long before a high-impact release
  newsBlackoutAfterMin: 15, // and at least this long after it: entries also wait for one full 1-hour candle
  newsManageBeforeMin: 60, // `manage` says "close this trade or cancel this order" from this long before it
  verdictExpiryMin: 30, // every verdict expires after this long, or sooner (news blackout, session end)
  stretchWaitAtr: 3, // WAIT when price is this far (15-min ATR) from its 15-minute average, in the trade's direction
  sweepBreakAtr: 1, // stop hunts: a 1-hour close further than this past the level is a real break (NO TRADE)
  sweepMaxAgeHours: 3, // stop hunts: a confirmation older than this many clock hours is too late to enter on
  sweepStopBufferAtr: 0.1, // stop hunts: the stop goes this far beyond the sweep's low or high (1-hour ATR)
  lateEntryNy: '15:00', // intraday entries after this New York time get a warning (the NY close is 17:00)
  swingHoldNights: 5, // nights a swing trade is assumed to be held, for swap and events

  policyRates: POLICY_RATES, // used only to estimate swap when instruments.X.swapLong/swapShort are not set
  swapMarkupPct: 1.5, // broker markup assumed in swap estimates (% a year)

  extraHolidays: {}, // { "2027-04-02": { "name": "Broker closed", "type": "closed" } }
  extraEvents: [], // [{ "time": "2027-01-20T08:30-05:00", "title": "...", "currency": "USD", "impact": "high" }]
  watchlist: DEFAULT_WATCHLIST,
};

export function resolveConfig(user = {}) {
  const c = { ...DEFAULT_CONFIG, ...user };
  c.balance = Number(c.balance ?? c.capital) || 0;
  c.accountCurrency = String(c.accountCurrency || 'USD').toUpperCase();
  // A hand-edited file may hold "1" or "abc" where a number belongs: read
  // numbers as numbers, and fall back to the default rather than break a check.
  for (const [k, d] of Object.entries(DEFAULT_CONFIG)) {
    if (typeof d !== 'number' || k === 'balance') continue;
    const n = typeof c[k] === 'string' && c[k].trim() !== '' ? Number(c[k]) : c[k];
    c[k] = typeof n === 'number' && Number.isFinite(n) ? n : d;
  }
  return c;
}

/** Validate and fill in a trade plan. Throws with a readable message. */
export function normalizePlan(p) {
  const plan = { ...p };
  if (!plan.symbol) throw new Error('Which instrument? e.g. XAUUSD, EURUSD or USOIL');
  const code = instrumentCode(plan.symbol);
  if (!code) throw new Error(`Unknown instrument "${plan.symbol}". Use XAUUSD, XAGUSD, USOIL, US30, EURUSD, GBPUSD, USDJPY or GBPJPY.`);
  plan.input = plan.symbol;
  plan.symbol = code;
  const s = String(plan.side || 'long').toLowerCase();
  plan.side = ['short', 'sell', 's'].includes(s) ? 'short' : 'long';
  plan.direction = plan.side === 'long' ? 1 : -1;
  const h = String(plan.horizon || 'intraday').toLowerCase();
  plan.horizon = ['swing', 'position', 'multiday', 'multi-day', 'overnight'].includes(h) ? 'swing' : 'intraday';
  if (plan.lots == null && plan.qty != null) plan.lots = plan.qty;
  if (plan.brokerPrice == null && plan.now != null) plan.brokerPrice = plan.now;
  for (const k of ['entry', 'stop', 'target', 'lots', 'brokerPrice', 'holdNights', 'level']) {
    if (plan[k] === '' || plan[k] == null) delete plan[k];
    else plan[k] = Number(plan[k]);
  }
  delete plan.qty;
  delete plan.now;
  // A stop hunt (setup "sweep") is planned around a level; the entry is the price
  // once a 1-hour candle has confirmed it.
  if (plan.level != null && !plan.setup) plan.setup = 'sweep';
  if (String(plan.setup || '').trim().toLowerCase() === 'sweep') {
    plan.setup = 'sweep';
    if (!(plan.level > 0)) throw new Error('A sweep needs the level that was swept, e.g. --level 3770');
    if (!(plan.entry > 0)) plan.entry = plan.level;
  }
  if (!(plan.entry > 0)) throw new Error('Entry price is required');
  if (plan.lots != null && !(plan.lots > 0)) delete plan.lots;
  return plan;
}
