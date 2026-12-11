#!/usr/bin/env node
// Trade Guard FX command-line tool: the commands the Claude skill runs.
// Node 18+, no installs. Settings and journal live in ~/.trade-guard-fx
// (override with TRADE_GUARD_FX_HOME). It reads prices and calendars only:
// it never places orders and never asks for broker logins.

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import * as E from './engine/index.js';
import { fileCache } from './lib/file-cache.mjs';

const HOME = process.env.TRADE_GUARD_FX_HOME || join(homedir(), '.trade-guard-fx');
const CONFIG = join(HOME, 'config.json');
const JOURNAL = join(HOME, 'journal.json');
const RATES = join(HOME, 'rates.json');
const CHECKS = join(HOME, 'checks.json'); // recent verdicts, so the journal can record what the check said
const CACHE = join(HOME, 'cache');

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; }
}
function writeJson(p, v) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(v, null, 2));
  renameSync(tmp, p);
}
const loadConfig = () => readJson(CONFIG, {});
const loadJournal = () => { const j = readJson(JOURNAL, []); return Array.isArray(j) ? j : []; };
const settings = () => E.resolveConfig(loadConfig());
const savedRates = () => readJson(RATES, {}).usdTo || {};

// One client per run, so its pacing covers every request.
let dataClient;
function client() {
  if (!dataClient) dataClient = E.createDataClient({ cache: fileCache(CACHE), log: (m) => process.stderr.write(`  [data] ${m}\n`) });
  return dataClient;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const color = process.stdout.isTTY && !process.env.NO_COLOR;
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; }); // piped into head
const out = (s = '') => process.stdout.write(`${s}\n`);
const note = (s) => process.stderr.write(`${s}\n`);
function fail(msg) { process.stderr.write(`error: ${msg}\n`); process.exit(2); }
const newId = () => `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

function sideOf(word) {
  const w = String(word || '').toLowerCase();
  if (['buy', 'long', 'b', 'l'].includes(w)) return 'long';
  if (['sell', 'short', 's'].includes(w)) return 'short';
  return null;
}

/** A number from the command line: "3,794.50" and "1,0870" both read; undefined when absent, NaN when unreadable. */
function num(x) {
  if (x == null || x === '' || typeof x === 'boolean') return undefined;
  let s = String(x).trim().replace(/[\s_]/g, '');
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ''); // thousands separators
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.'); // decimal comma
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
function need(label, x) {
  const n = num(x);
  if (Number.isNaN(n)) fail(`Could not read the ${label} "${x}" as a number`);
  return n;
}

/** HH:MM = today in your time zone (later than now = yesterday); YYYY-MM-DDTHH:MM = your time zone; or ISO with offset. */
function parseTime(s, tz) {
  if (!s) return Date.now();
  const str = String(s).trim();
  let m = str.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const now = Date.now();
    const hhmm = `${m[1].padStart(2, '0')}:${m[2]}`;
    const today = E.zoned(now, tz).date;
    let t = E.zonedEpoch(today, hhmm, tz);
    if (t > now + 5 * 60000) t = E.zonedEpoch(E.addDays(today, -1), hhmm, tz);
    return t;
  }
  m = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})$/);
  if (m) return E.zonedEpoch(m[1], `${m[2].padStart(2, '0')}:${m[3]}`, tz);
  const t = Date.parse(str);
  if (Number.isNaN(t)) fail(`Bad time "${s}". Use HH:MM (today, your time), YYYY-MM-DDTHH:MM (your time) or an ISO time with an offset.`);
  return t;
}
const iso = (ms) => new Date(ms).toISOString();

function specOf(symbol, cfg) {
  try { return E.resolveInstrument(symbol, cfg); } catch (e) { return fail(e.message); }
}

/** The value of one pip (currencies), one point (US30) or $1.00 / $0.10 (metals, oil) for one lot. */
function moveUnit(spec) {
  if (spec.kind === 'fx') return { size: spec.pip, label: '1 pip' };
  if (spec.kind === 'index') return { size: 1, label: '1 point' };
  const size = spec.code === 'XAUUSD' ? 1 : 0.1;
  return { size, label: `$${size.toFixed(2)}` };
}

/**
 * Units of each currency per US dollar (Yahoo's EUR=X, JPY=X...), for sizing
 * and P&L in the account currency. The last good rate is saved for offline use.
 */
async function usdRates(currencies) {
  const wanted = [...new Set(currencies)].filter((c) => c && c !== 'USD');
  const usdTo = {};
  if (!wanted.length) return usdTo;
  const saved = readJson(RATES, {});
  saved.usdTo = saved.usdTo || {};
  saved.at = saved.at || {};
  let changed = false;
  for (const c of wanted) {
    try {
      const r = await client().candles(`${c}=X`, { interval: '1d', range: '5d' });
      const px = Number(r && r.meta && r.meta.price);
      if (px > 0) { usdTo[c] = px; saved.usdTo[c] = px; saved.at[c] = iso(Date.now()); changed = true; continue; }
    } catch (e) { note(`  could not fetch the ${c} rate: ${e.message}`); }
    if (saved.usdTo[c] > 0) { usdTo[c] = saved.usdTo[c]; note(`  using the saved ${c} rate from ${saved.at[c] || 'earlier'}`); }
  }
  if (changed) writeJson(RATES, saved);
  return usdTo;
}

/** Margin tied up by open journal trades, in the account currency. */
function openMarginOf(journal, cfg, usdTo) {
  let total = 0;
  for (const t of journal.filter(E.isOpen)) {
    let s2;
    try { s2 = E.resolveInstrument(t.symbol, cfg); } catch { continue; }
    const k = E.conversion(s2, cfg.accountCurrency, usdTo).quoteToAcct;
    const q = E.isNum(k) ? k : E.tradeQuoteToAcct(t, s2, { ...cfg, _usdTo: usdTo });
    total += E.marginPerLot({ spec: s2, price: Number(t.entry), quoteToAcct: q }) * Number(t.lots ?? t.qty ?? 0) || 0;
  }
  return total;
}

/**
 * Store the quote-to-account rate on a journal trade when its P&L needs one.
 * Not needed when the quote is the account currency, or for USDxxx pairs in a
 * USD account (converted at the exit price).
 */
async function attachRate(t, spec, cfg) {
  const acct = cfg.accountCurrency;
  if (spec.quote === acct || (spec.base === 'USD' && acct === 'USD')) return;
  const usdTo = await usdRates([spec.quote, acct]);
  const k = E.conversion(spec, acct, usdTo).quoteToAcct;
  if (E.isNum(k)) t.quoteToAcct = k;
  else note(`No ${spec.quote} to ${acct} rate: give this trade's net P&L from your platform with --pnl.`);
}

/** Keep the last checks, newest last: { at, expiresAt, symbol, side, verdict, score, parts, entry, stop, target }. */
function saveCheck(r) {
  const list = readJson(CHECKS, []);
  const row = {
    at: iso(r.asOf.epochMs), expiresAt: iso(r.expires.at), symbol: r.symbol.code, side: r.plan.side, setup: r.plan.setup || null,
    verdict: r.verdict, score: r.score, parts: Object.fromEntries(r.components.map((c) => [c.key, c.pts])),
    entry: r.plan.entry ?? null, stop: r.plan.stop ?? null, target: r.plan.target ?? null,
  };
  writeJson(CHECKS, [...(Array.isArray(list) ? list : []), row].slice(-50));
}

/** The check that was still valid when a trade was entered (15 minutes of grace for logging it late), or null. */
function checkFor(t) {
  const at = Date.parse(t.entryTime);
  const list = readJson(CHECKS, []);
  return (Array.isArray(list) ? list : []).filter((c) => c.symbol === t.symbol && c.side === t.side && Date.parse(c.at) <= at + 60e3 && at <= Date.parse(c.expiresAt) + 15 * 60e3).pop() || null;
}

const OPTS = {
  entry: { type: 'string' }, stop: { type: 'string' }, sl: { type: 'string' }, target: { type: 'string' }, tp: { type: 'string' }, tgt: { type: 'string' },
  lots: { type: 'string' }, qty: { type: 'string' }, now: { type: 'string' }, side: { type: 'string' },
  swing: { type: 'boolean' }, intraday: { type: 'boolean' }, horizon: { type: 'string' }, nights: { type: 'string' },
  setup: { type: 'string' }, level: { type: 'string' }, pending: { type: 'boolean' }, skill: { type: 'string' }, json: { type: 'boolean' }, verbose: { type: 'boolean', short: 'v' },
  exit: { type: 'string' }, pnl: { type: 'string' }, swap: { type: 'string' }, commission: { type: 'string' },
  time: { type: 'string' }, 'exit-time': { type: 'string' },
  followed: { type: 'string' }, mistake: { type: 'string', multiple: true }, notes: { type: 'string' },
  verdict: { type: 'string' }, score: { type: 'string' }, open: { type: 'boolean' }, days: { type: 'string' }, all: { type: 'boolean' },
  balance: { type: 'string' }, capital: { type: 'string' }, currency: { type: 'string' }, leverage: { type: 'string' }, risk: { type: 'string' }, tz: { type: 'string' },
  symbols: { type: 'string' }, part: { type: 'string' }, locked: { type: 'boolean' }, out: { type: 'string' }, at: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

/** "--pnl -12.5" would read -12.5 as flags: join it into "--pnl=-12.5". */
function joinNegatives(argv) {
  const res = [];
  for (let k = 0; k < argv.length; k++) {
    const m = argv[k].match(/^--([a-z-]+)$/);
    if (m && OPTS[m[1]] && OPTS[m[1]].type === 'string' && /^-\d/.test(argv[k + 1] || '')) { res.push(`${argv[k]}=${argv[k + 1]}`); k++; continue; }
    res.push(argv[k]);
  }
  return res;
}

/** A trade plan from positionals and flags: SYMBOL buy|sell ENTRY STOP TARGET. */
function planFrom(pos, v) {
  const [symbol, sideWord, ...rest] = pos;
  const named = sideOf(sideWord);
  let nums = named ? rest : [sideWord, ...rest];
  // A stop hunt: the level is the plan. Entry and stop come from the candle that confirms it.
  const sweep = v.level != null || /^sweep$/i.test(String(v.setup || ''));
  let level = need('level', v.level);
  if (sweep) {
    if (!named && !sideOf(v.side)) fail('A sweep needs the direction: buy (price dips below the level) or sell (price pokes above it)');
    if (level == null && nums.length === 1) { level = need('level', nums[0]); nums = []; }
    if (!(level > 0)) fail('A sweep needs the level that gets swept: tg check XAUUSD buy --setup sweep --level 3770 --target 3800 --now 3773');
  }
  const entry = need('entry', v.entry ?? nums[0]);
  const stop = need('stop', v.stop ?? v.sl ?? nums[1]);
  const target = need('target', v.target ?? v.tp ?? v.tgt ?? nums[2]);
  let side = sideOf(v.side) || named;
  if (!side && entry > 0 && stop > 0) side = stop < entry ? 'long' : 'short';
  return {
    symbol,
    side: side || 'long',
    entry,
    stop,
    target,
    lots: need('lots', v.lots ?? v.qty),
    brokerPrice: need('platform price (--now)', v.now),
    holdNights: need('nights', v.nights),
    setup: sweep ? 'sweep' : v.setup,
    level,
    horizon: v.swing ? 'swing' : v.intraday ? 'intraday' : v.horizon || 'intraday',
  };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const HELP = `Trade Guard FX: a pre-trade checklist and risk guard for gold, silver, US oil, US30 and currency pairs.
It reads prices and calendars. It never places orders.

  tg check SYMBOL buy|sell ENTRY STOP TARGET [--swing] [--lots N] [--now PRICE] [--nights N] [--setup NAME] [--json] [-v]
        --now is your platform's current price. Give it for gold, silver, oil and US30: their data is futures prices.
  tg check SYMBOL buy|sell --setup sweep --level PRICE [--target T] [--now PRICE]
        a stop hunt: WAIT until a closed 1-hour candle is back past the level; entry and stop come from that candle
  tg manage [SYMBOL buy|sell ENTRY STOP [--pending]]
        news alert for an open trade or a pending order; without a trade, every open trade in your journal
  tg analyze SYMBOL [--swing] [--now PRICE]    trends, levels, dollar backdrop, scores, reference stops, events
  tg market                                    sessions, dollar, yields, VIX, your markets, this week's events
  tg scan [SYM,SYM,...] [--swing]              rank your watchlist for longs and shorts
  tg status                                    can I trade now? loss limits, losing streak, cooldown
  tg size SYMBOL --entry X --stop Y [--balance N] [--risk PCT]
  tg costs SYMBOL --lots N [--entry PRICE] [--side buy|sell] [--nights N]
  tg calendar [--days 7] [--all]               news, central banks and holidays, in your time zone
  tg journal add SYMBOL buy|sell ENTRY STOP [TARGET] --lots N [--swing] [--setup S] [--time HH:MM] [--verdict GO --score 72] [--skill followed|ignored]
        the verdict, score and score parts come from your last check of that trade, if it was still valid
  tg journal close ID|last --exit X [--pnl NET] [--swap S] [--time HH:MM] [--followed yes|no] [--mistake "moved stop"]
  tg journal log SYMBOL buy|sell ENTRY STOP --lots N --exit X [--pnl NET]     a trade that is already closed
  tg journal list [--open] [--days N] | stats [--days N] | import FILE | export [FILE] | remove ID
  tg config show | init --balance N [--currency USD] [--leverage 30] [--risk 1] [--tz Asia/Dubai] [--commission 7]
  tg config set KEY VALUE                      e.g. instruments.XAUUSD.spread 0.25, instruments.US30.hours 18:00-17:00, or goScore 70
  tg backtest [--part all|swing|intraday] [--symbols XAUUSD,EURUSD] [--out DIR]
  tg replay [--symbols XAUUSD,US30] [--locked] [--out DIR]     the check's own verdicts over two years of prices (about 20 minutes)
  tg selftest

Times: HH:MM is today in your time zone (a time later than now means yesterday).
Negative numbers: --pnl -12.50 works, as does --pnl=-12.50.
Settings and journal: ${HOME}`;

async function cmdCheck(pos, v) {
  if (!pos[0]) fail('usage: tg check SYMBOL buy|sell ENTRY STOP TARGET [--swing] [--lots N] [--now PRICE]');
  const user = loadConfig();
  const cfg = E.resolveConfig(user);
  let plan;
  try { plan = E.normalizePlan(planFrom(pos, v)); } catch (e) { fail(e.message); }
  const nowMs = v.at ? parseTime(v.at, E.userZone(cfg)) : Date.now();
  const r = await E.checkTrade(client(), { plan, config: user, journal: loadJournal(), nowMs });
  if (!v.at) saveCheck(r);
  out(v.json ? JSON.stringify(r, null, 2) : E.formatCheck(r, { color, verbose: v.verbose }));
  if (!cfg.balance) note('\nTip: set your balance so sizing and loss limits work: tg config init --balance 1000 --currency USD');
}

async function cmdAnalyze(pos, v) {
  if (!pos[0]) fail('usage: tg analyze SYMBOL [--swing] [--now YOUR_PRICE]');
  const user = loadConfig();
  const cfg = E.resolveConfig(user);
  const tz = E.userZone(cfg);
  const horizon = v.swing ? 'swing' : 'intraday';
  const brokerPrice = need('platform price (--now)', v.now);
  const nowMs = Date.now();
  let ctx;
  try {
    ctx = await E.gatherContext(client(), { symbol: pos[0], side: 'long', horizon, entry: 1, stop: 0.9, brokerPrice }, nowMs, user);
  } catch (e) { fail(e.message); }
  const s = E.buildSnapshot(ctx);
  if (!s.daily) fail(s.dataErrors.join('; ') || 'no data');
  const sp = s.spec;
  const L = E.quickScore(s, 1, horizon, cfg);
  const S = E.quickScore(s, -1, horizon, cfg);
  const limits = { long: E.limitFor(s, 1, horizon, cfg), short: E.limitFor(s, -1, horizon, cfg) };
  const basis = s.basis;
  const lv = (x) => (E.isNum(x) ? (basis == null ? x : x - basis) : null);
  const P = (x) => E.fmtPrice(sp, x);
  const D = (x) => E.fmtDistance(sp, x);
  const atrT = horizon === 'intraday' ? s.m15 && s.m15.atr : s.daily.atr;
  const px = lv(s.price);
  const ms = E.marketState(nowMs, sp, cfg.extraHolidays);
  const pv = s.pivots;
  const day = s.day && s.day.isToday ? s.day : null;
  const ahead = horizon === 'swing' ? (cfg.swingHoldNights + 2) * 86400e3 : 24 * 3600e3;
  const events = E.groupEvents(E.eventsBetween(nowMs - 3600e3, nowMs + ahead, { live: ctx.calendar, extraEvents: cfg.extraEvents })
    .map((e) => ({ ...e, eff: E.impactFor(e, sp) }))
    .filter((e) => e.eff === 'high' || e.eff === 'medium'))
    .map((e) => ({ title: e.title, currency: e.currency, impact: e.eff, at: iso(e.at), local: E.localStamp(e.at, tz, nowMs), approxTime: !!e.approxTime, forecast: e.forecast ?? null, previous: e.previous ?? null }));

  const res = {
    symbol: sp.code,
    name: sp.name,
    horizon,
    terms: basis == null ? 'futures' : sp.proxy ? 'yours' : 'spot',
    proxy: sp.proxy || null,
    chartPrice: s.price,
    price: px,
    basis: basis ?? null,
    changePct: s.dayChangePct,
    asOf: E.localStamp(nowMs, tz, nowMs),
    market: ms.label,
    trends: { longTerm: s.daily.longTerm.label, daily: s.daily.medium.label, h1: s.h1 ? s.h1.trend.label : null, m15: s.m15 ? s.m15.trend.label : null, m5: s.m5 ? s.m5.trend.label : null },
    momentum: { rsiDaily: E.round(s.daily.rsi, 0), rsi15m: s.m15 ? E.round(s.m15.rsi, 0) : null, adx: E.round(s.daily.adx, 0) },
    volatility: { atrDaily: s.daily.atr, atrDailyText: D(s.daily.atr), atrPercentile: s.daily.atrPctile, atr15m: s.m15 ? s.m15.atr : null, atr15mText: s.m15 ? D(s.m15.atr) : null },
    levels: {
      previousDay: pv ? { high: lv(pv.pdh), low: lv(pv.pdl), close: lv(pv.pdc), date: pv.from } : null,
      pivots: pv ? { P: lv(pv.P), R1: lv(pv.R1), R2: lv(pv.R2), S1: lv(pv.S1), S2: lv(pv.S2) } : null,
      today: day ? { open: lv(day.open), high: lv(day.high), low: lv(day.low), asiaHigh: lv(day.asiaHigh), asiaLow: lv(day.asiaLow), asiaComplete: !!day.asiaComplete } : null,
      swingResistance: s.swing.resistance.map((l) => lv(l.price)),
      swingSupport: s.swing.support.map((l) => lv(l.price)),
      ema20: lv(s.daily.ema20), ema50: lv(s.daily.ema50), ema200: lv(s.daily.ema200),
      hi52: lv(s.daily.hi52), lo52: lv(s.daily.lo52),
    },
    driver: s.driver ? { name: s.driver.label, price: s.driver.price, changePct: s.driver.changePct, trend: s.driver.trend.label, today: s.driver.biasLabel, sameDirection: s.driver.sign > 0 } : null,
    vix: s.vix || null,
    tags: s.tags,
    scores: { long: L, short: S, limits },
    referenceStops: E.isNum(atrT) && E.isNum(px) ? {
      note: 'Volatility distances for reference only. Put a real stop beyond a level that proves the idea wrong.',
      basis: horizon === 'intraday' ? '15-min ATR' : 'daily ATR',
      atr: atrT,
      long: { atr1: px - atrT, atr1_5: px - 1.5 * atrT },
      short: { atr1: px + atrT, atr1_5: px + 1.5 * atrT },
    } : null,
    events,
    dataErrors: s.dataErrors,
  };
  if (v.json) return out(JSON.stringify(res, null, 2));

  const sign = (x) => (x > 0 ? '+' : '');
  out(`${res.symbol} (${res.name}) ${P(px)} ${sign(res.changePct)}${res.changePct}% | ${res.asOf} | ${res.market}`);
  if (res.terms === 'futures') out(`Prices are ${sp.proxy}. Your platform's price differs ${sp.kind === 'index' ? 'and can be more than a hundred points away' : 'by a few ticks to a few dollars'}: add --now YOUR_PRICE to see every level in your terms.`);
  else if (res.terms === 'yours') out(`Levels converted to your platform's price (${P(brokerPrice)}; futures minus yours = ${P(basis)}).`);
  out(`Trends: long-term ${res.trends.longTerm} | daily ${res.trends.daily}${res.trends.h1 ? ` | 1h ${res.trends.h1}` : ''}${res.trends.m15 ? ` | 15m ${res.trends.m15}` : ''}${res.trends.m5 ? ` | 5m ${res.trends.m5}` : ''}`);
  out(`Momentum: RSI daily ${res.momentum.rsiDaily}${res.momentum.rsi15m != null ? `, 15m ${res.momentum.rsi15m}` : ''} | ADX ${res.momentum.adx}`);
  out(`Volatility: daily ATR ${res.volatility.atrDailyText}${res.volatility.atrPercentile != null ? ` (${ordinal(res.volatility.atrPercentile)} percentile of the past year)` : ''}${res.volatility.atr15mText ? ` | 15-min ATR ${res.volatility.atr15mText}` : ''}`);
  if (res.driver) out(`Backdrop: ${res.driver.name} ${res.driver.price} (${sign(res.driver.changePct)}${res.driver.changePct}%), ${res.driver.trend}, ${res.driver.today}. When it rises, ${sp.code} usually ${res.driver.sameDirection ? 'rises' : 'falls'}.`);
  if (res.vix) out(`VIX ${res.vix.level} (${res.vix.label})`);
  const lvls = res.levels;
  if (lvls.previousDay) out(`Previous day: high ${P(lvls.previousDay.high)} low ${P(lvls.previousDay.low)} close ${P(lvls.previousDay.close)} | pivot ${P(lvls.pivots.P)} R1 ${P(lvls.pivots.R1)} S1 ${P(lvls.pivots.S1)}`);
  if (lvls.today) out(`Today: open ${P(lvls.today.open)} high ${P(lvls.today.high)} low ${P(lvls.today.low)}${E.isNum(lvls.today.asiaHigh) ? ` | Asian range ${P(lvls.today.asiaLow)}-${P(lvls.today.asiaHigh)}${lvls.today.asiaComplete ? '' : ' (still forming)'}` : ''}`);
  out(`Swing resistance: ${lvls.swingResistance.map(P).join(', ') || '-'} | support: ${lvls.swingSupport.map(P).join(', ') || '-'}`);
  out(`Daily EMAs: 20 ${P(lvls.ema20)}, 50 ${P(lvls.ema50)}${E.isNum(lvls.ema200) ? `, 200 ${P(lvls.ema200)}` : ''} | 52-week range ${P(lvls.lo52)}-${P(lvls.hi52)}`);
  out(`Chart: ${res.tags.join(', ') || '-'}`);
  // The rules a score cannot lift, as in a check and a scan.
  const held = (l) => (l ? `, ${E.VERDICTS[l.verdict].label}${l.verdict === 'CAUTION' ? ' at best' : ''}: ${l.why}` : '');
  out(`Setup score now (entry here, stop ${horizon === 'intraday' ? '1 ATR' : '1.5 ATR'}, target 2R): long ${L ? `${L.score} (${L.grade})` : '-'}${held(limits.long)} | short ${S ? `${S.score} (${S.grade})` : '-'}${held(limits.short)}`);
  if (res.referenceStops) {
    const r = res.referenceStops;
    out(`Reference stop distances (${r.basis} ${D(r.atr)}; not advice): long ${P(r.long.atr1)} or ${P(r.long.atr1_5)} | short ${P(r.short.atr1)} or ${P(r.short.atr1_5)}`);
  }
  const span = horizon === 'swing' ? `the next ${cfg.swingHoldNights + 2} days` : 'the next 24 hours';
  if (events.length) {
    out(`Events in ${span}:`);
    for (const e of events) out(`  ${e.local}${e.approxTime ? ' (about)' : ''}  ${e.currency}  ${e.title} [${e.impact}]`);
  } else out(`Events in ${span}: none of high or medium impact for ${sp.code}.`);
  if (res.dataErrors.length) out(`Data: ${res.dataErrors.join('; ')}`);
}

/** What to do with an open trade or a pending order when high-impact news is near. Advice only: nothing is closed here. */
async function cmdManage(pos, v) {
  const user = loadConfig();
  const cfg = E.resolveConfig(user);
  const j = loadJournal();
  const nowMs = v.at ? parseTime(v.at, E.userZone(cfg)) : Date.now();
  const kind = v.pending ? 'order' : v.open ? 'trade' : null;
  const byId = pos[0] && j.find((t) => t.id === pos[0]);
  let trades;
  if (byId) trades = [{ ...byId, kind: 'trade' }];
  else if (pos[0]) {
    const spec = specOf(pos[0], cfg);
    const p = planFrom(pos, { ...v, setup: undefined, level: undefined });
    if (!sideOf(pos[1]) && !sideOf(v.side) && !(p.entry > 0 && p.stop > 0)) fail('usage: tg manage SYMBOL buy|sell ENTRY STOP [--pending]');
    trades = [{ symbol: spec.code, side: p.side, entry: p.entry, stop: p.stop, target: p.target, kind }];
  } else {
    trades = j.filter(E.isOpen).map((t) => ({ ...t, kind: 'trade' }));
    if (!trades.length) return out(v.json ? '[]' : 'No open trades in your journal. For one that is not logged, or a pending order: tg manage XAUUSD sell 3790 3800 [--pending]');
  }
  let calendar = null;
  try { calendar = await client().calendar(); } catch (e) { note(`  live calendar unavailable: ${e.message}`); }
  const res = [];
  for (const trade of trades) {
    try { res.push(E.manageTrade({ trade, calendar, config: user, nowMs })); } catch (e) { note(`  ${trade.symbol}: ${e.message}`); }
  }
  return out(v.json ? JSON.stringify(res, null, 2) : E.formatManage(res, { color }));
}

async function cmdMarket(pos, v) {
  const b = await E.marketBrief(client(), { config: loadConfig() });
  out(v.json ? JSON.stringify(b, null, 2) : E.formatMarket(b, { color }));
}

async function cmdScan(pos, v) {
  const cfg = settings();
  const list = String(v.symbols || pos[0] || cfg.watchlist.join(',')).split(',').map((x) => x.trim()).filter(Boolean);
  const horizon = v.swing ? 'swing' : 'intraday';
  note(`Scanning ${list.length} instruments (${horizon}), one request at a time...`);
  const rows = await E.scanInstruments(client(), list, { horizon, config: cfg, onProgress: (k, n) => process.stderr.write(`  ${k}/${n}\r`) });
  process.stderr.write('\n');
  if (v.json) return out(JSON.stringify(rows, null, 2));
  out(`${'MARKET'.padEnd(8)} ${'PRICE'.padStart(11)} ${'CHG%'.padStart(6)}  LONG  SHORT ${'ATR'.padStart(12)}  TRENDS / CHART`);
  for (const r of rows) {
    if (r.error) { out(`${r.symbol.padEnd(8)} error: ${r.error}`); continue; }
    const name = `${r.symbol}${r.proxy ? '*' : ''}`;
    const mark = (score, limit) => `${score ?? '-'}${limit ? { NO_TRADE: 'x', CAUTION: '~', WAIT: 'w' }[limit.verdict] : ' '}`;
    out(`${name.padEnd(8)} ${String(r.priceText).padStart(11)} ${String(r.changePct ?? '-').padStart(6)}  ${mark(r.long, r.longLimit).padStart(5)} ${mark(r.short, r.shortLimit).padStart(5)}  ${String(r.atrText).padStart(11)}  daily ${r.dailyTrend}${r.m15Trend ? `, 15m ${r.m15Trend}` : ''}${r.tags.length ? ` | ${r.tags.slice(0, 3).join(', ')}` : ''}`);
  }
  const marks = new Set(rows.flatMap((r) => [r.longLimit, r.shortLimit]).filter(Boolean).map((l) => l.verdict));
  if (marks.size) out(`Whatever the score: ${[['NO_TRADE', 'x NO TRADE (against the main trend and the dollar or yen)'], ['CAUTION', '~ CAUTION at best (against the main trend)'], ['WAIT', 'w WAIT (stretched on the 15-minute chart)']].filter(([k]) => marks.has(k)).map(([, s]) => s).join(' | ')}`);
  if (rows.some((r) => r.proxy)) out('* futures price (COMEX, NYMEX or CBOT); your platform\'s price differs a little.');
  out(`Scores assume entry at the current price, stop ${horizon === 'swing' ? '1.5 daily ATR' : '1 ATR (15-min)'}, target 2R. Grades: A 75+, B 60+, C 45+; your GO bar is ${cfg.goScore}.`);
  out('A scan finds candidates, not trades: run tg check with your real entry, stop and target first.');
}

function cmdStatus(pos, v) {
  const cfg = { ...settings(), _usdTo: savedRates() };
  const br = E.circuitBreaker(loadJournal(), cfg, Date.now());
  out(v.json ? JSON.stringify(br, null, 2) : E.formatStatus(br, { color }));
  if (!cfg.balance) note('\nTip: loss limits need your balance: tg config init --balance 1000 --currency USD');
}

async function cmdSize(pos, v) {
  const [symbol, a, b] = pos;
  if (!symbol) fail('usage: tg size SYMBOL --entry X --stop Y [--balance N] [--risk PCT]');
  const cfg = settings();
  const spec = specOf(symbol, cfg);
  const entry = need('entry', v.entry ?? a);
  const stop = need('stop', v.stop ?? v.sl ?? b);
  if (!(entry > 0) || !(stop > 0)) fail(`Give the entry and the stop: tg size ${spec.code} --entry X --stop Y`);
  if (entry === stop) fail('The stop equals the entry.');
  const balance = need('balance', v.balance ?? v.capital) ?? cfg.balance;
  if (!(balance > 0)) fail('Set your balance first: tg config init --balance 1000 (or pass --balance)');
  const riskPct = need('risk', v.risk) ?? cfg.riskPerTradePct;
  const journal = loadJournal();
  const quotes = journal.filter(E.isOpen).map((t) => { try { return E.resolveInstrument(t.symbol, cfg).quote; } catch { return null; } });
  const usdTo = await usdRates([spec.quote, cfg.accountCurrency, ...quotes]);
  const q2a = E.conversion(spec, cfg.accountCurrency, usdTo).quoteToAcct;
  const br = E.circuitBreaker(journal, { ...cfg, _usdTo: usdTo });
  const openMargin = openMarginOf(journal, cfg, usdTo);
  const r = E.positionLots({
    balance, riskPct, allowedRisk: br.allowedRisk, entry, stop, spec, quoteToAcct: q2a, cfg,
    maxMarginUsePct: cfg.maxMarginUsePct, openMargin, tolerancePct: cfg.riskTolerancePct,
  });
  const unit = moveUnit(spec);
  const unitValue = E.isNum(q2a) ? unit.size * spec.contractSize * q2a : NaN;
  if (v.json) return out(JSON.stringify({ symbol: spec.code, side: stop < entry ? 'long' : 'short', entry, stop, balance, riskPct, accountCurrency: cfg.accountCurrency, valuePerLot: { move: unit.label, value: unitValue }, allowedRisk: br.allowedRisk, ...r }, null, 2));
  const m = (x) => E.fmtMoney(x, cfg.accountCurrency);
  const P = (x) => E.fmtPrice(spec, x);
  const D = (x) => E.fmtDistance(spec, x);
  out(`${spec.code} ${stop < entry ? 'long' : 'short'}: entry ${P(entry)}, stop ${P(stop)} (${D(entry - stop)}, plus ${D(spec.spread)} typical spread)`);
  if (r.error) return out(r.error);
  if (r.lots > 0) {
    out(`Size: ${r.lots} lots | loss at the stop ${m(r.riskAmount)} (${r.riskPctOfBalance.toFixed(2)}% of ${m(balance)}) | margin ${m(r.margin)} at ${spec.leverage}:1 | limited by ${r.bindingConstraint}`);
    if (r.overBudget) out(`The smallest lot is over your ${riskPct}% budget of ${m(r.riskBudget)}, inside your ${cfg.riskTolerancePct}% tolerance.`);
  } else if (r.minLotRisk > r.riskBudget * (1 + cfg.riskTolerancePct / 100)) {
    out(`No size fits: the smallest position (${spec.minLot} lot) loses ${m(r.minLotRisk)} at this stop, ${r.minLotRiskPct.toFixed(1)}% of your balance. Your budget is ${m(r.riskBudget)}.`);
    out(`At ${spec.minLot} lot the stop would need to be within ${D(r.fitStopDistanceMax)} of the entry, and only if the chart has a real level there. Otherwise skip it.`);
  } else {
    out(`No size fits: ${spec.minLot} lot needs ${m(r.minLotMargin)} margin at ${spec.leverage}:1, more than ${cfg.maxMarginUsePct}% of your balance${openMargin > 0 ? ` once your open trades' ${m(openMargin)} is counted` : ''}.`);
  }
  out(`A ${unit.label} move is worth ${m(unitValue)} per 1.00 lot, ${m(unitValue * spec.minLot)} at ${spec.minLot} lot.`);
  if (br.allowedRisk < (balance * riskPct) / 100) out(`Your loss limits leave ${m(br.allowedRisk)} of risk for now.`);
}

async function cmdCosts(pos, v) {
  const [symbol] = pos;
  if (!symbol) fail('usage: tg costs SYMBOL --lots N [--entry PRICE] [--side buy|sell] [--nights N]');
  const cfg = settings();
  const ccy = cfg.accountCurrency;
  const spec = specOf(symbol, cfg);
  const lots = need('lots', v.lots ?? v.qty ?? pos[1]) ?? spec.minLot;
  if (!(lots > 0)) fail('--lots must be positive, e.g. --lots 0.05');
  let price = need('price', v.entry ?? v.now);
  if (!(price > 0)) {
    const daily = await client().dailyBars(spec);
    price = daily.meta.price;
    note(`Using the latest ${spec.feed ? `${spec.feed} ` : ''}price ${E.fmtPrice(spec, price)}.`);
  }
  const nights = need('nights', v.nights) ?? 0;
  const usdTo = await usdRates([spec.quote, ccy]);
  const q2a = E.conversion(spec, ccy, usdTo).quoteToAcct;
  if (!E.isNum(q2a)) fail(`No rate to convert ${spec.quote} into ${ccy}.`);
  const m = (x) => E.fmtMoney(x, ccy);
  const unit = moveUnit(spec);
  const margin = E.marginPerLot({ spec, price, quoteToAcct: q2a }) * lots;
  const nowMs = Date.now();
  const sides = sideOf(v.side) ? [sideOf(v.side)] : ['long', 'short'];
  const rows = sides.map((side) => {
    const one = E.tradeCosts({ spec, side, lots, price, nights: 1, startMs: nowMs, quoteToAcct: q2a, cfg });
    const held = E.tradeCosts({ spec, side, lots, price, nights, startMs: nowMs, quoteToAcct: q2a, cfg });
    return { side, swapPerNight: one.swap.perNight, swapBasis: one.swap.basis, swapAnnualPct: one.swap.annualPct, held };
  });
  const spread = E.spreadCost(spec, lots, q2a);
  const commission = E.commissionPerLot(spec, cfg) * lots;
  if (v.json) return out(JSON.stringify({ symbol: spec.code, lots, price, accountCurrency: ccy, units: lots * spec.contractSize, moveValue: { move: unit.label, value: unit.size * spec.contractSize * lots * q2a }, margin, leverage: spec.leverage, spread, commission, nights, sides: rows }, null, 2));
  out(`${spec.code} ${lots} lots at ${E.fmtPrice(spec, price)}: ${(lots * spec.contractSize).toLocaleString('en-US')} ${spec.kind === 'index' ? 'x the index' : spec.unit || spec.base} | account ${ccy}`);
  const marginNote = !cfg.balance ? '' : margin > cfg.balance ? ` (more than your whole ${m(cfg.balance)} balance: your platform would refuse this size)` : ` (${((margin / cfg.balance) * 100).toFixed(1)}% of your balance)`;
  out(`A ${unit.label} move: ${m(unit.size * spec.contractSize * lots * q2a)} | margin ${m(margin)} at ${spec.leverage}:1${marginNote}`);
  out(`Spread (${E.fmtDistance(spec, spec.spread)} typical): ${m(spread)} a trade | commission: ${m(commission)} round turn${commission ? '' : ' (none set; raw-spread accounts: tg config init --commission 7)'}`);
  for (const r of rows) {
    const basis = r.swapBasis === 'broker' ? 'your broker\'s swap points' : `estimate from policy rates, ${E.round(r.swapAnnualPct, 2)}% a year`;
    let line = `${r.side === 'long' ? 'Buy ' : 'Sell'}: swap ${m(r.swapPerNight)} a night (${basis})`;
    if (nights > 0) line += ` | held ${nights} nights: ${r.held.swap.chargedNights} charged (${r.held.swap.triple} triple ${DAYS[spec.tripleSwapDay ?? 3]}), swap ${m(r.held.swap.total)}, total cost ${m(r.held.total)}`;
    out(line);
  }
  out(`Swap is charged at 17:00 New York, three times on ${DAYS[spec.tripleSwapDay ?? 3]}s. For exact figures, copy your broker's swap points from the contract specification: tg config set instruments.${spec.code}.swapLong POINTS (and swapShort).`);
}

async function cmdCalendar(pos, v) {
  const cfg = settings();
  const tz = E.userZone(cfg);
  const nowMs = Date.now();
  const days = need('days', v.days) ?? 7;
  const toMs = nowMs + days * 86400e3;
  let live = null;
  try { live = await client().calendar(); } catch (e) { note(`  live calendar unavailable: ${e.message}`); }
  const RELEVANT = new Set(['USD', 'EUR', 'GBP', 'JPY', 'ALL']);
  const oil = E.resolveInstrument('USOIL', cfg);
  const evs = E.eventsBetween(nowMs - 2 * 3600e3, toMs, { live, extraEvents: cfg.extraEvents })
    .map((e) => {
      const main = RELEVANT.has(e.currency) && (e.impact === 'high' || e.impact === 'medium');
      return { ...e, eff: main ? e.impact : E.impactFor(e, oil) === 'high' ? 'oil' : e.impact, keep: v.all || main || E.impactFor(e, oil) === 'high' };
    })
    .filter((e) => e.keep);
  const grouped = E.groupEvents(evs).map((e) => ({ title: e.title, currency: e.currency, impact: e.eff, at: iso(e.at), local: E.localStamp(e.at, tz, nowMs), approxTime: !!e.approxTime, passed: e.at < nowMs, forecast: e.forecast ?? null, previous: e.previous ?? null, source: e.source }));
  const today = E.zoned(nowMs, E.NY).date;
  const end = E.zoned(toMs, E.NY).date;
  const holidays = Object.entries({ ...E.MARKET_HOLIDAYS, ...cfg.extraHolidays })
    .filter(([d]) => d >= today && d <= end)
    .map(([date, h]) => ({ date, ...(typeof h === 'string' ? { name: h, type: 'closed' } : h) }));
  const cover = E.liveCoverage(live);
  const coverage = cover
    ? `The live calendar (ForexFactory) covers ${E.shortDate(E.zoned(cover.from, E.NY).date)} to ${E.shortDate(E.zoned(cover.to, E.NY).date)}. Outside that week only central-bank decisions, the usual US jobs-report Friday and EIA oil Wednesdays are listed: check a full calendar for the rest.`
    : 'The live calendar was not available: only central-bank decisions, the usual US jobs-report Friday and EIA oil Wednesdays are listed.';
  if (v.json) return out(JSON.stringify({ from: iso(nowMs), to: iso(toMs), timeZone: tz, events: grouped, holidays, coverage }, null, 2));
  out(`Calendar for the next ${days} days, in ${E.zoneLabel(tz, nowMs)} (${tz})`);
  if (!grouped.length) out('  No high or medium impact events for USD, EUR, GBP, JPY or oil.');
  const width = Math.max(0, ...grouped.map((e) => e.local.length));
  for (const e of grouped) {
    const fc = e.forecast || e.previous ? ` | forecast ${e.forecast || '-'}, previous ${e.previous || '-'}` : '';
    out(`  ${e.local.padEnd(width)}${e.approxTime ? ' about' : '      '}  ${String(e.currency).padEnd(3)}  ${e.title} [${e.impact}]${fc}${e.passed ? ' (passed)' : ''}`);
  }
  if (holidays.length) {
    out('Holidays and thin days:');
    for (const h of holidays) out(`  ${E.shortDate(h.date)}  ${h.name} (${h.type})`);
  }
  out(coverage);
}

async function cmdJournal(pos, v) {
  const sub = pos[0];
  const j = loadJournal();
  const cfg = settings();
  const tz = E.userZone(cfg);
  const m = (x) => E.fmtMoney(x, cfg.accountCurrency);
  const save = () => writeJson(JOURNAL, j);
  const status = () => out(E.formatStatus(E.circuitBreaker(j, { ...cfg, _usdTo: savedRates() }), { color }));
  /** Keep the result in R on the trade itself, next to the score it was taken with. */
  const storeR = (t) => { const r = E.isOpen(t) ? NaN : E.tradeR(t, { ...cfg, _usdTo: savedRates() }); if (Number.isFinite(r)) t.resultR = E.round(r, 2); };
  const rText = (t) => { const r = E.tradeR(t, { ...cfg, _usdTo: savedRates() }); return Number.isFinite(r) ? ` (${r >= 0 ? '+' : ''}${r.toFixed(2)}R)` : ''; };

  if (sub === 'add' || sub === 'log') {
    const [, symbol, sideWord, ...rest] = pos;
    if (!symbol) fail(`usage: tg journal ${sub} SYMBOL buy|sell ENTRY STOP [TARGET] --lots N${sub === 'log' ? ' --exit X' : ''}`);
    const spec = specOf(symbol, cfg);
    const named = sideOf(sideWord);
    const nums = named ? rest : [sideWord, ...rest].filter((x) => x != null);
    const entry = need('entry', v.entry ?? nums[0]);
    const stop = need('stop', v.stop ?? v.sl ?? nums[1]);
    const target = need('target', v.target ?? v.tp ?? nums[2]);
    const lots = need('lots', v.lots ?? v.qty);
    if (!(entry > 0)) fail('The entry price is required');
    if (!(lots > 0)) fail('--lots is required, e.g. --lots 0.05');
    const side = sideOf(v.side) || named || (stop > 0 ? (stop < entry ? 'long' : 'short') : 'long');
    const t = {
      id: newId(),
      symbol: spec.code,
      side,
      lots,
      entryTime: iso(parseTime(v.time, tz)),
      entry,
      stop: stop > 0 ? stop : null,
      target: target > 0 ? target : null,
      horizon: v.swing ? 'swing' : 'intraday',
      setup: v.setup || null,
      verdictAtEntry: v.verdict ? String(v.verdict).trim().toUpperCase().replace(/[\s-]+/g, '_') : null,
      scoreAtEntry: need('score', v.score) ?? null,
      scoreParts: null,
      checkedAt: null,
      notes: v.notes || null,
    };
    if (t.verdictAtEntry && !E.VERDICTS[t.verdictAtEntry]) fail('--verdict is GO, CAUTION, WAIT, NO TRADE or STOP');
    const seen = checkFor(t);
    if (seen && (!t.verdictAtEntry || t.verdictAtEntry === seen.verdict) && (t.scoreAtEntry == null || t.scoreAtEntry === seen.score)) {
      t.verdictAtEntry = seen.verdict;
      t.scoreAtEntry = seen.score;
      t.scoreParts = seen.parts;
      t.checkedAt = seen.at;
      if (!t.setup && seen.setup) t.setup = seen.setup;
    }
    if (v.skill) {
      if (!/^(followed|ignored|yes|no)$/i.test(v.skill)) fail('--skill is followed or ignored');
      t.followedVerdict = /^(followed|yes)$/i.test(v.skill);
    } else if (E.followedSkill(t) != null) t.followedVerdict = E.followedSkill(t);
    if (sub === 'log') {
      const exit = need('exit', v.exit);
      const pnl = need('pnl', v.pnl);
      if (!(exit > 0) && pnl == null) fail('journal log needs --exit (or --pnl with the net from your platform)');
      if (exit > 0) t.exit = exit;
      if (pnl != null) t.pnl = pnl;
      const swap = need('swap', v.swap); if (swap != null) t.swap = swap;
      const com = need('commission', v.commission); if (com != null) t.commission = com;
      t.exitTime = iso(parseTime(v['exit-time'] || v.time, tz));
      if (v.followed) t.followedPlan = /^y/i.test(v.followed);
      if (v.mistake) t.mistakes = v.mistake;
    }
    if (!t.verdictAtEntry) note('No valid check on record for this trade (a verdict counts until it expires): it is logged as "not checked". If you did check it, log it with --verdict and --score.');
    if (!t.stop) note('No stop recorded: R multiples and the open-risk limit need one.');
    await attachRate(t, spec, cfg);
    storeR(t);
    j.push(t);
    save();
    const P = (x) => E.fmtPrice(spec, x);
    out(`${sub === 'add' ? 'Opened' : 'Logged'} ${t.id}: ${t.side} ${t.lots} lots ${t.symbol} at ${P(t.entry)}${t.stop ? `, stop ${P(t.stop)}` : ''}${t.exit != null || t.pnl != null ? `, closed: net ${m(E.tradePnl(t, cfg))}${rText(t)}` : ''}`);
    if (t.verdictAtEntry) out(`Check at entry: ${E.VERDICTS[t.verdictAtEntry].label}${t.scoreAtEntry == null ? '' : `, score ${t.scoreAtEntry}`}. Recorded as ${t.followedVerdict ? 'following' : 'ignoring'} the skill.`);
    status();
    return;
  }

  if (sub === 'close') {
    const id = pos[1] || 'last';
    const open = j.filter(E.isOpen);
    const t = id === 'last' ? open[open.length - 1] : j.find((x) => x.id === id);
    if (!t) fail(`No ${id === 'last' ? 'open trade' : `trade ${id}`} found. See: tg journal list --open`);
    const exit = need('exit', v.exit ?? pos[2]);
    const pnl = need('pnl', v.pnl);
    if (!(exit > 0) && pnl == null) fail('--exit is required (or --pnl with the net from your platform)');
    if (exit > 0) t.exit = exit;
    if (pnl != null) t.pnl = pnl;
    const swap = need('swap', v.swap); if (swap != null) t.swap = swap;
    const com = need('commission', v.commission); if (com != null) t.commission = com;
    t.exitTime = iso(parseTime(v.time, tz));
    if (v.followed) t.followedPlan = /^y/i.test(v.followed);
    if (v.mistake) t.mistakes = [...(t.mistakes || []), ...v.mistake];
    if (v.notes) t.notes = [t.notes, v.notes].filter(Boolean).join(' | ');
    let spec = null;
    try { spec = E.resolveInstrument(t.symbol, cfg); } catch { /* unknown symbol: P&L needs --pnl */ }
    if (spec && pnl == null) await attachRate(t, spec, cfg);
    if (v.skill) t.followedVerdict = /^(followed|yes)$/i.test(v.skill);
    storeR(t);
    save();
    out(`Closed ${t.id} ${t.symbol} ${t.side} ${t.lots ?? t.qty} lots: net ${m(E.tradePnl(t, cfg))}${rText(t)}${pnl == null ? ' (estimate: --pnl with your platform\'s figure is exact)' : ''}`);
    status();
    return;
  }

  if (sub === 'list') {
    const days = need('days', v.days) ?? 7;
    const since = Date.now() - days * 86400e3;
    const rows = j.filter((t) => (v.open ? E.isOpen(t) : E.isOpen(t) || Date.parse(t.exitTime || t.entryTime) >= since));
    if (v.json) return out(JSON.stringify(rows, null, 2));
    if (!rows.length) return out(v.open ? 'No open trades.' : `No trades in the last ${days} days.`);
    const nowMs = Date.now();
    for (const t of rows) {
      let spec = null;
      try { spec = E.resolveInstrument(t.symbol, cfg); } catch { /* shown raw */ }
      const P = (x) => (x == null ? '-' : spec ? E.fmtPrice(spec, x) : String(x));
      const when = E.localStamp(Date.parse(t.entryTime), tz, nowMs, { withZone: false });
      out(`${t.id}  ${when.padEnd(14)} ${String(t.side).padEnd(5)} ${String(t.lots ?? t.qty).padStart(5)} ${String(t.symbol).padEnd(7)} at ${P(t.entry)}  stop ${P(t.stop)}  ${E.isOpen(t) ? 'OPEN' : `exit ${P(t.exit)}  net ${m(E.tradePnl(t, cfg))}${rText(t)}`}${t.setup ? `  [${t.setup}]` : ''}`);
    }
    return;
  }

  if (sub === 'stats') {
    const since = v.days ? Date.now() - need('days', v.days) * 86400e3 : 0;
    const s = E.journalStats(j.filter((t) => Date.parse(t.exitTime || t.entryTime) >= since), { ...cfg, _usdTo: savedRates() });
    return out(v.json ? JSON.stringify(s, null, 2) : E.formatStats(s));
  }

  if (sub === 'import') {
    const file = pos[1];
    if (!file) fail('usage: tg journal import FILE.json');
    const data = readJson(resolve(file), null);
    const trades = Array.isArray(data) ? data : data && Array.isArray(data.journal) ? data.journal : null;
    if (!trades) fail('That file is not a Trade Guard FX journal export');
    const ids = new Set(j.map((t) => t.id));
    let added = 0;
    let updated = 0;
    for (const t of trades) {
      if (!t || !t.id || !t.symbol) continue;
      if (ids.has(t.id)) { Object.assign(j.find((x) => x.id === t.id), t); updated++; } else { j.push(t); added++; }
    }
    save();
    return out(`Imported ${added} new ${added === 1 ? 'trade' : 'trades'}, updated ${updated}.`);
  }

  if (sub === 'export') {
    const file = resolve(pos[1] || join(process.cwd(), `trade-guard-fx-journal-${E.zoned(Date.now(), tz).date}.json`));
    writeJson(file, { app: 'trade-guard-fx', version: 1, exportedAt: iso(Date.now()), accountCurrency: cfg.accountCurrency, journal: j });
    return out(`Exported ${j.length} ${j.length === 1 ? 'trade' : 'trades'} to ${file}`);
  }

  if (sub === 'remove') {
    const id = pos[1];
    const k = j.findIndex((t) => t.id === id);
    if (k < 0) fail(`No trade ${id}`);
    const [t] = j.splice(k, 1);
    save();
    return out(`Removed ${t.id} (${t.symbol}).`);
  }

  fail('usage: tg journal add|log|close|list|stats|import|export|remove');
}

/** Leverage as typed: 30, "1:30", "30:1", or JSON like {"gold":20}. */
function parseLeverage(x) {
  const s = String(x).trim();
  const m = s.match(/^(?:1:(\d+)|(\d+):1|(\d+))$/);
  if (m) return Number(m[1] || m[2] || m[3]);
  try { const o = JSON.parse(s); if (o && typeof o === 'object') return o; } catch { /* below */ }
  return fail('--leverage is a number like 30 (or 1:30), or JSON like {"gold":20,"fxMajor":30}');
}

/** Refuse values that would break the checks: a number where a number belongs, a real time zone, and so on. */
function checkSetting(path, val, text) {
  const [top, ...sub] = path;
  const key = path.join('.');
  const def = E.DEFAULT_CONFIG[top];
  if (val === null && !sub.length && (top === 'timeZone' || top === 'leverage')) return null;
  if (top === 'leverage') return parseLeverage(text);
  if (top === 'timeZone') {
    try { new Intl.DateTimeFormat('en-US', { timeZone: String(val) }); } catch { fail(`Unknown time zone "${val}". Use a name like Asia/Dubai, Europe/London or America/Toronto.`); }
    return String(val);
  }
  if (top === 'accountCurrency') {
    const c = String(val).toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) fail('accountCurrency is a three-letter code such as USD, EUR, GBP or AED');
    return c;
  }
  if (top === 'lateEntryNy') {
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(val))) fail('lateEntryNy is a New York time such as 15:00');
    return String(val);
  }
  if (top === 'watchlist') {
    const list = Array.isArray(val) ? val.map(String) : String(val).split(/[\s,]+/).filter(Boolean);
    const codes = list.map((s) => E.instrumentCode(s) || fail(`Unknown instrument "${s}" in the watchlist`));
    if (!codes.length) fail('The watchlist needs at least one instrument, e.g. XAUUSD,EURUSD');
    return [...new Set(codes)];
  }
  if (typeof def === 'number' && !sub.length) {
    if (typeof val !== 'number' || !Number.isFinite(val)) fail(`${key} takes a number, such as ${def}`);
    if (val < 0) fail(`${key} cannot be negative`);
    if (top === 'riskPerTradePct' && !(val > 0 && val <= 10)) fail('riskPerTradePct is the percent of your balance one trade may lose: more than 0 and at most 10, e.g. 1');
    return val;
  }
  if (top === 'instruments' && sub.length === 2 && sub[1] === 'hours') {
    if (!E.dailyHours({ hours: String(val) })) fail(`${key} is the trading day in New York time, such as 18:00-17:00 or 09:30-16:00`);
    return String(val);
  }
  const textFields = ['name', 'yahoo', 'proxy', 'kind', 'quote', 'base', 'unit'];
  if ((top === 'policyRates' && sub.length === 1) || (top === 'instruments' && sub.length >= 2 && !textFields.includes(sub[sub.length - 1]))) {
    if (typeof val !== 'number' || !Number.isFinite(val)) fail(`${key} takes a number`);
  }
  return val;
}

function cmdConfig(pos, v, raw) {
  const sub = pos[0] || 'show';
  const cfg = loadConfig();
  if (sub === 'show') return out(JSON.stringify({ file: CONFIG, ...E.resolveConfig(cfg) }, null, 2));
  if (sub === 'init') {
    const bal = need('balance', v.balance ?? v.capital);
    if (bal != null) { if (!(bal > 0)) fail('--balance must be more than zero'); cfg.balance = bal; }
    if (v.currency) {
      const c = String(v.currency).toUpperCase();
      if (!/^[A-Z]{3}$/.test(c)) fail('--currency is a three-letter code such as USD, EUR, GBP or AED');
      cfg.accountCurrency = c;
    }
    if (v.leverage) cfg.leverage = parseLeverage(v.leverage);
    if (v.risk) {
      const r = need('risk', v.risk);
      if (!(r > 0 && r <= 10)) fail('--risk is the percent of your balance you accept losing on one trade, e.g. 1');
      cfg.riskPerTradePct = r;
      if (r > 2) note(`Note: ${r}% a trade means 10 losses in a row (it happens) cost about ${Math.round((1 - (1 - r / 100) ** 10) * 100)}% of the account.`);
    }
    if (v.tz) {
      try { new Intl.DateTimeFormat('en-US', { timeZone: v.tz }); } catch { fail(`Unknown time zone "${v.tz}". Use a name like Asia/Dubai, Europe/London or America/Toronto.`); }
      cfg.timeZone = v.tz;
    }
    if (v.commission != null) {
      const c = need('commission', v.commission);
      if (!(c >= 0)) fail('--commission is the round-turn commission per 1.00 lot, e.g. 7');
      cfg.commissionPerLot = c;
    }
    writeJson(CONFIG, cfg);
    out(`Saved ${CONFIG}`);
    out(JSON.stringify(cfg, null, 2));
    return;
  }
  if (sub === 'set') {
    // Raw arguments, so negative numbers such as swap points survive.
    const words = raw.slice(raw.indexOf('set') + 1);
    const [key, ...rest] = words;
    if (!key || !rest.length) fail('usage: tg config set KEY VALUE   e.g. tg config set instruments.XAUUSD.spread 0.25');
    const path = key.split('.');
    if (path.some((p) => ['__proto__', 'constructor', 'prototype', ''].includes(p))) fail(`Bad setting name "${key}"`);
    if (!(path[0] in E.DEFAULT_CONFIG)) fail(`Unknown setting "${path[0]}". See: tg config show`);
    if (path[0] === 'instruments' && path[1]) path[1] = E.instrumentCode(path[1]) || path[1].toUpperCase();
    const text = rest.join(' ');
    let val;
    try { val = JSON.parse(text); } catch { val = text; }
    val = checkSetting(path, val, text);
    if (path.length === 1) cfg[path[0]] = val;
    else {
      let o = cfg;
      for (const p of path.slice(0, -1)) {
        if (o[p] == null || typeof o[p] !== 'object' || Array.isArray(o[p])) o[p] = {};
        o = o[p];
      }
      o[path[path.length - 1]] = val;
    }
    writeJson(CONFIG, cfg);
    return out(`${path.join('.')} = ${JSON.stringify(val)}`);
  }
  fail('usage: tg config show | init --balance N [--currency USD] [--leverage 30] [--risk 1] [--tz ZONE] | set KEY VALUE');
}

async function cmdSelftest() {
  out(`Node ${process.version} (need 18+): ${Number(process.versions.node.split('.')[0]) >= 18 ? 'ok' : 'TOO OLD'}`);
  out(`Home: ${HOME} (${existsSync(CONFIG) ? 'settings found' : 'no settings yet: tg config init --balance N --currency USD'})`);
  const c = client();
  try { const r = await c.candles('EURUSD=X', { interval: '1d', range: '5d' }); out(`Yahoo Finance currencies: ok (EURUSD ${r.meta.price})`); } catch (e) { out(`Yahoo Finance currencies: FAILED (${e.message})`); }
  try { const r = await c.candles('GC=F', { interval: '1d', range: '5d' }); out(`Yahoo Finance futures: ok (gold futures ${r.meta.price})`); } catch (e) { out(`Yahoo Finance futures: FAILED (${e.message})`); }
  try {
    const cal = await c.calendar();
    const cov = E.liveCoverage(cal);
    out(`Economic calendar (ForexFactory): ok (${cal.events.length} events${cov ? `, week of ${E.shortDate(E.zoned(cov.from, E.NY).date)}` : ''})`);
  } catch (e) { out(`Economic calendar: FAILED (${e.message}). Checks still use the built-in central-bank dates.`); }
  out(`Engine ${E.ENGINE_VERSION} | broker specs as of ${E.SPECS_AS_OF} | central banks through ${E.CENTRAL_BANKS_THROUGH} | holidays through ${E.HOLIDAYS_COMPLETE_THROUGH}`);
}

async function cmdBacktest(pos, v) {
  const bt = await import('./backtest.mjs');
  const part = v.part || 'all';
  if (!['all', 'swing', 'intraday'].includes(part)) fail('--part must be all, swing or intraday');
  await bt.run({ part, symbols: v.symbols || pos[0], out: v.out, json: v.json, home: HOME });
}

async function cmdReplay(pos, v) {
  const { run } = await import('./replay.mjs');
  await run({ symbols: v.symbols || pos[0], locked: !!v.locked, out: v.out, json: v.json, home: HOME });
}

// ---------------------------------------------------------------------------

const [cmd, ...rest] = process.argv.slice(2);
const { values: v, positionals: pos } = parseArgs({ args: joinNegatives(rest), options: OPTS, allowPositionals: true, strict: false });
const table = {
  check: cmdCheck, manage: cmdManage, analyze: cmdAnalyze, analyse: cmdAnalyze, market: cmdMarket, scan: cmdScan, status: cmdStatus,
  size: cmdSize, costs: cmdCosts, calendar: cmdCalendar, journal: cmdJournal, config: cmdConfig, selftest: cmdSelftest, backtest: cmdBacktest, replay: cmdReplay,
};
if (!cmd || cmd.startsWith('-') || cmd === 'help' || v.help || !table[cmd]) {
  out(HELP);
  process.exit(cmd && !cmd.startsWith('-') && cmd !== 'help' && !table[cmd] ? 2 : 0);
}
Promise.resolve(table[cmd](pos, v, rest)).catch((e) => fail(e.message));
