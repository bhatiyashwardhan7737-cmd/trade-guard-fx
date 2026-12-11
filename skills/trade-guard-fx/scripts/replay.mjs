#!/usr/bin/env node
// Does the check itself pick better trades? Replays the live check over about two
// years: at every full hour of the entry window it asks for a verdict on a buy and
// a sell, using only what was known at that moment, and then follows the trade.
//
// The questions:
//   1. Do the trades it calls GO win more, and earn more, than random ones?
//   2. What does each rule add on its own, and all of them together?
//   3. Does a higher score mean a better trade?
//   4. Does waiting for the candle to close back (--setup sweep) help a stop hunt?
//
// The history is split by date, the same dates for every market: 60% to build on,
// 20% to choose with, and 20% that stays locked until one version has been chosen.
// Once the locked part has been read it cannot judge the next idea: use data from
// after it ("fresh") for that.
//
// Costs: the full spread, half a spread more on every stop, gaps filled at the
// open. If one hour touches both the stop and the target, the stop counts. Targets
// are set after the spread, so a win at 1:1 pays exactly what a loss at the stop
// costs before slippage. Everything is closed by 16:00 New York. One trade at a
// time per market.
//
//   node replay.mjs [--symbols XAUUSD,US30] [--locked] [--out DIR] [--json]
//
// About 20 minutes for eight markets: some 400,000 checks.

import { mkdirSync, writeFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import * as E from './engine/index.js';
import { fileCache } from './lib/file-cache.mjs';

const HOME = process.env.TRADE_GUARD_FX_HOME || join(homedir(), '.trade-guard-fx');
const ENGINE = new URL('./engine/index.js', import.meta.url).href;
const WORKER = new URL('./lib/replay-market.mjs', import.meta.url);
const GO = 0;
const CAUTION = 1;
const DRAWS = 1000;

/** First and last trading day of each part. "fresh" is everything after the test of 11 December 2026. */
export const PARTS = { build: ['2024-07-22', '2025-12-26'], choose: ['2025-12-27', '2026-06-18'], locked: ['2026-06-19', '2026-12-10'], fresh: ['2026-12-11', '9999-12-31'] };
export const TARGET_NAMES = ['1:1', '1:1.5', '1:2'];

// The rules of version 1.1, off and on. Nobody can switch them off in a real check:
// only evaluateTrade() takes them, and only this test passes them.
const OFF = { trend: false, stretch: false, news: false };
export const RULESETS = {
  none: OFF,
  fix1: { ...OFF, trend: true },
  fix4: { ...OFF, stretch: true },
  fix5: { ...OFF, news: true },
  all: { trend: true, stretch: true, news: true },
};

/**
 * Every version tried. `rows` is the kind of entry, `pick` gives a trade's rank or
 * null to skip it, `exit` is how it ends: "hold" keeps it through news, "flat"
 * closes it at least 30 minutes before. `every` counts all rows, overlapping ones too.
 */
const verdict = (set, worst = GO) => (r, k) => { const v = r.verdicts[set] && r.verdicts[set][k]; return v && v[0] <= worst ? v[1] : null; };
export const VERSIONS = [
  { id: 'random', name: 'Random entry: every hour, both ways', rows: 'market', every: true },
  { id: 'old', name: 'Skill 1.0.1: GO', rows: 'market', pick: verdict('none') },
  { id: 'fix1', name: 'Fix 1 alone (against the trend): GO', rows: 'market', pick: verdict('fix1') },
  { id: 'fix4', name: 'Fix 4 alone (stretched): GO', rows: 'market', pick: verdict('fix4') },
  { id: 'fix5', name: 'Fix 5 alone (news): GO', rows: 'market', pick: verdict('fix5'), exit: 'flat' },
  { id: 'all', name: 'Skill 1.1, all fixes: GO', rows: 'market', pick: verdict('all'), exit: 'flat' },
  { id: 'allCaution', name: 'Skill 1.1, all fixes: GO or CAUTION', rows: 'market', pick: verdict('all', CAUTION), exit: 'flat' },
  { id: 'cautionOnly', name: 'Skill 1.1, all fixes: CAUTION only', rows: 'market', pick: (r, k) => (r.verdicts.all[k][0] === CAUTION ? r.verdicts.all[k][1] : null), exit: 'flat' },
  { id: 'huntRandom', name: 'Random entry with the stop hunts\' stops', rows: 'random', every: true },
  { id: 'poke', name: 'Stop hunt, entered without waiting', rows: 'poke', pick: () => 1 },
  { id: 'sweep', name: 'Fix 2: stop hunt, candle closed back', rows: 'sweep', pick: () => 1 },
  { id: 'sweepTrend', name: 'Fix 2, only with the daily trend', rows: 'sweep', pick: (r) => (r.trend > 0 ? 1 : null) },
  { id: 'sweepNotAgainst', name: 'Fix 2, not against the daily trend', rows: 'sweep', pick: (r) => (r.trend >= 0 ? 1 : null) },
  { id: 'sweepGo', name: 'Sweep check, all fixes: GO', rows: 'sweep', pick: verdict('all'), exit: 'flat' },
  { id: 'sweepOk', name: 'Sweep check, all fixes: GO or CAUTION', rows: 'sweep', pick: verdict('all', CAUTION), exit: 'flat' },
  { id: 'limit', name: 'Fix 3, before: order left at the level', rows: 'limit', pick: (r, k) => r.placed[k] || null },
  { id: 'alert', name: 'Fix 3, after: alert, check again, GO', rows: 'alert', pick: (r, k) => (r.placed[k] ? verdict('none')(r, k) : null) },
  // The best of 128,304 filters on build and choose. It goes against Fix 1, so the check never calls it GO.
  { id: 'found', name: 'Best rule of the search: sell gold in a daily uptrend, 15-min RSI 30-50', rows: 'market', pick: (r, k) => (r.sym === 'XAUUSD' && r.dir === -1 && r.parts.all[k][0] <= 2 && r.parts.all[k][3] === 10 ? 1 : null) },
];
export const BANDS = [[75, 100], [65, 74], [45, 64], [0, 44]];

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const weekOf = (date) => Math.floor((Date.parse(date) / 864e5 + 3) / 7);

/**
 * Trades, share won, average R after costs and its 95% range. The range resamples
 * whole weeks: trades in one week, and markets that share the dollar, move together.
 */
export function summary(trades) {
  const n = trades.length;
  if (!n) return { n: 0 };
  const weeks = new Map();
  let sum = 0;
  let wins = 0;
  for (const t of trades) {
    sum += t.R;
    if (t.R > 0) wins++;
    const w = weekOf(t.date);
    const b = weeks.get(w) || [0, 0];
    b[0] += t.R; b[1]++;
    weeks.set(w, b);
  }
  const blocks = [...weeks.values()];
  const next = rng(7);
  const means = [];
  for (let i = 0; i < DRAWS; i++) {
    let s = 0; let c = 0;
    for (let j = 0; j < blocks.length; j++) { const b = blocks[Math.floor(next() * blocks.length)]; s += b[0]; c += b[1]; }
    means.push(s / c);
  }
  means.sort((a, b) => a - b);
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return { n, winPct: Math.round((1000 * wins) / n) / 10, avgR: r3(sum / n), lo: r3(means[Math.floor(0.025 * DRAWS)]), hi: r3(means[Math.floor(0.975 * DRAWS) - 1]) };
}

/** The trades one version takes: in time order, one at a time per market, the best score first. */
export function tradesOf(version, rows, k, outcome = (r) => r[version.exit || 'hold'][k]) {
  if (version.every) return rows.filter((r) => outcome(r)).map((r) => ({ R: outcome(r)[0], date: r.date }));
  const by = new Map();
  for (const r of rows) {
    const rank = version.pick(r, k);
    if (rank == null) continue;
    if (!by.has(r.sym)) by.set(r.sym, []);
    by.get(r.sym).push([r, rank]);
  }
  const out = [];
  for (const list of by.values()) {
    list.sort((a, b) => a[0].e - b[0].e || b[1] - a[1]);
    let busy = -1;
    for (const [r] of list) {
      const o = outcome(r);
      if (r.e <= busy || !o) continue;
      busy = o[1];
      out.push({ R: o[0], date: r.date, sym: r.sym });
    }
  }
  return out;
}

/** The marks from the brief, on one part: 60% won at 1:1 or better, above zero for sure, 100+ trades, better than random. */
export function passes(s, random) {
  return {
    winRate: s.n > 0 && s.winPct >= 60,
    profit: s.n > 0 && s.avgR > 0 && s.lo > 0,
    trades: s.n >= 100,
    beatsRandom: s.n > 0 && random.n > 0 && s.avgR > random.avgR,
  };
}

const inPart = (r, part) => r.date >= PARTS[part][0] && r.date <= PARTS[part][1];

/** Every version, window, target and part for one group of markets. */
export function measure(markets, parts) {
  const out = {};
  for (const window of ['narrow', 'wide']) {
    const rows = (v, part) => markets.flatMap((m) => (v.rows === 'random'
      ? m.random.filter((r) => r.pool === (window === 'wide' ? 0 : 1))
      : m.rows.filter((r) => r.setup === v.rows && (window === 'wide' || r.narrow))).filter((r) => inPart(r, part)));
    out[window] = {};
    for (const v of VERSIONS) {
      out[window][v.id] = {};
      for (const part of parts) {
        const mine = rows(v, part);
        out[window][v.id][part] = TARGET_NAMES.map((_, k) => summary(tradesOf(v, mine, k)));
        // The target as far away as the stop, before costs: the check never allows it (reward is
        // under 1 after the spread), but it is what most people mean by 1:1. Picks as for 1:1.
        if (['market', 'sweep', 'poke'].includes(v.rows)) out[window][v.id][part].push(summary(tradesOf(v, mine, 0, (r) => r.plain[v.exit || 'hold'])));
      }
    }
    const score = (r, set, k) => r.parts[set][k].reduce((a, b) => a + b, 0);
    out[window].bands = Object.fromEntries(['none', 'all'].map((set) => [set, Object.fromEntries(parts.map((part) => {
      const mine = markets.flatMap((m) => m.rows.filter((r) => r.setup === 'market' && (window === 'wide' || r.narrow) && inPart(r, part)));
      return [part, TARGET_NAMES.map((_, k) => BANDS.map(([a, b]) => summary(mine.filter((r) => { const s = score(r, set, k); return s >= a && s <= b; }).map((r) => ({ R: r.hold[k][0], date: r.date })))))];
    }))]));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

const replayMarket = (data) => new Promise((ok, fail) => {
  const w = new Worker(WORKER, { workerData: { kind: 'replay', engineUrl: ENGINE, rulesets: RULESETS, warmupDays: 80, ...data } });
  w.once('message', ok);
  w.once('error', fail);
});

export async function run({ symbols, locked = false, out, json = false, home = HOME, client, log = (m) => process.stderr.write(`${m}\n`) } = {}) {
  const started = Date.now();
  const codes = symbols ? [...new Set(String(symbols).split(',').map((s) => E.instrumentCode(s.trim())).filter(Boolean))] : [...E.DEFAULT_WATCHLIST];
  if (!codes.length) throw new Error('No known markets in --symbols. Use codes like XAUUSD,US30,EURUSD.');
  const c = client || E.createDataClient({ cache: fileCache(join(home, 'cache')), ttlOverrideMs: 12 * 3600e3, timeoutMs: 45000, log: (m) => log(`  [data] ${m}`) });
  const bars = async (sym, interval, range) => (await c.candles(sym, { interval, range })).bars;
  log(`Replay: ${codes.join(', ')}. The first run downloads about 1.5 MB per market.`);
  const series = {};
  for (const code of codes) series[code] = await bars(E.resolveInstrument(code).yahoo, '1h', '730d');
  const dxy = E.MARKET_SYMBOLS.DXY.yahoo;
  const refs = {
    dxyDaily: await bars(dxy, '1d', '5y'),
    dxyHourly: await bars(dxy, '1h', '730d'),
    vixDaily: await bars(E.MARKET_SYMBOLS.VIX.yahoo, '1d', '5y'),
    usdjpyBars: await bars(E.resolveInstrument('USDJPY').yahoo, '1h', '730d'),
  };
  // The bar still forming is never used, so today never counts.
  const today = E.zoned(Date.now(), E.NY).date;
  const parts = Object.entries(PARTS).filter(([name, [from]]) => from < today && (name === 'build' || name === 'choose' || locked));
  log(`  parts: ${parts.map(([n]) => n).join(', ')}${locked ? '' : ' (the locked part stays closed: --locked opens it)'}`);
  const markets = await Promise.all(codes.map(async (code) => {
    const r = await replayMarket({ code, bars: series[code], refs, parts: parts.map(([n, [a, b]]) => [n, a, b]) });
    log(`  ${code.padEnd(7)} ${r.checks.toLocaleString('en-US')} checks, ${r.slots[0]?.date} to ${r.slots.at(-1)?.date}, ${Math.round(r.ms / 1000)} s`);
    return r;
  }));
  const names = parts.map(([n]) => n);
  const groups = { all: markets };
  for (const code of ['XAUUSD', 'US30']) { const m = markets.filter((x) => x.code === code); if (m.length && markets.length > 1) groups[code] = m; }
  const res = {
    generatedAt: new Date().toISOString(),
    engineVersion: E.ENGINE_VERSION,
    parts: Object.fromEntries(parts),
    markets: markets.map((m) => ({ code: m.code, spread: m.spread, from: m.slots[0]?.date, to: m.slots.at(-1)?.date, checks: m.checks })),
    targets: [...TARGET_NAMES, 'plain 1:1'],
    versions: VERSIONS.map(({ id, name }) => ({ id, name })),
    bands: BANDS,
    groups: Object.fromEntries(Object.entries(groups).map(([g, m]) => [g, measure(m, names)])),
    runtimeSec: Math.round((Date.now() - started) / 1000),
  };
  const dir = resolve(out || join(home, 'backtests'));
  mkdirSync(dir, { recursive: true });
  const stamp = res.generatedAt.slice(0, 10);
  writeFileSync(join(dir, `replay-${stamp}.json`), `${JSON.stringify(res)}\n`);
  const md = toMarkdown(res);
  writeFileSync(join(dir, `replay-${stamp}.md`), md);
  process.stdout.write(json ? `${JSON.stringify(res, null, 2)}\n` : `${md}\nSaved to ${dir}\n`);
  return { res, markets };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

// A half rounds down, so a number that was already rounded once never looks better than it was.
const down = (x, d) => Math.ceil(x * 10 ** d - 0.5 - 1e-9) / 10 ** d;
const signed = (x, d = 2) => { const v = down(x, d); return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`; };
const cells = (s) => (s && s.n ? `${s.n.toLocaleString('en-US')} | ${s.winPct.toFixed(1)}% | ${signed(s.avgR)} (${signed(s.lo)} to ${signed(s.hi)})` : '0 | - | -');
const PART_NAMES = { build: 'Build', choose: 'Choose', locked: 'Locked', fresh: 'Fresh' };
const GROUP_NAMES = { all: 'All markets', XAUUSD: 'Gold alone', US30: 'US30 alone' };

export function toMarkdown(res) {
  const L = [];
  const names = Object.keys(res.parts);
  const head = (first) => {
    L.push(`| ${first} | ${names.map((p) => `${PART_NAMES[p]}: trades | won | average R (95% range)`).join(' | ')} |`);
    L.push(`|${'---|'.repeat(first.split('|').length + 3 * names.length)}`);
  };
  L.push(`# Replay of the check, ${res.generatedAt.slice(0, 10)} (engine ${res.engineVersion})`);
  L.push('');
  L.push(`${res.markets.map((m) => m.code).join(', ')}. ${names.map((p) => `${PART_NAMES[p]}: ${res.parts[p][0]} to ${res.parts[p][1] > '9' ? 'now' : res.parts[p][1]}`).join('. ')}.`);
  L.push('');
  L.push('Average R is after costs. +0.10R means making 10% of the risk on an average trade. The 95% range resamples whole weeks. A range that includes zero is no proof of an edge.');
  for (const [g, windows] of Object.entries(res.groups)) {
    for (const [w, title] of [['narrow', 'entries 14:00-17:00 UTC (7:30-10:30 PM in India)'], ['wide', 'entries from 08:00 London to 13:00 New York']]) {
      L.push('', `## ${GROUP_NAMES[g] || g}, ${title}`, '');
      head('Version | Target');
      for (const v of res.versions) {
        const r = windows[w][v.id];
        res.targets.forEach((t, k) => { if (names.some((p) => r[p][k] && r[p][k].n)) L.push(`| ${v.name} | ${t} | ${names.map((p) => cells(r[p][k])).join(' | ')} |`); });
      }
      L.push('', '### Does a higher score mean a better trade? Every hour, both ways', '');
      head('Score | Target');
      for (const set of ['none', 'all']) TARGET_NAMES.forEach((t, k) => res.bands.forEach(([a, b], i) => L.push(`| ${b === 100 ? `${a}+` : a === 0 ? `under ${b + 1}` : `${a}-${b}`}, ${set === 'none' ? '1.0.1' : '1.1'} | ${t} | ${names.map((p) => cells(windows[w].bands[set][p][k][i])).join(' | ')} |`)));
    }
  }
  L.push('');
  return L.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { symbols: { type: 'string' }, locked: { type: 'boolean' }, out: { type: 'string' }, json: { type: 'boolean' } } });
  run(values).catch((e) => { process.stderr.write(`Error: ${e.message}\n`); process.exitCode = 1; });
}
