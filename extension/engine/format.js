// GENERATED COPY of engine/format.js - edit engine/ and run `npm run sync`.
// Plain-text rendering for the terminal and for Claude to read back.

import { fmtMoney } from './costs.js';
import { groupEvents } from './calendar.js';
import { localStamp } from './clock.js';
import { ordinal } from './analysis.js';

const C = {
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[34m', dim: '\x1b[2m', bold: '\x1b[1m', reset: '\x1b[0m',
};

export function makeColor(enabled) {
  const wrap = (code) => (s) => (enabled ? `${code}${s}${C.reset}` : String(s));
  return { red: wrap(C.red), green: wrap(C.green), yellow: wrap(C.yellow), blue: wrap(C.blue), dim: wrap(C.dim), bold: wrap(C.bold) };
}

const num = (x, d = 2) => (x == null || Number.isNaN(x) ? '-' : Number(x).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (x) => (x == null || Number.isNaN(x) ? '-' : `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%`);
const ICON = { stop: 'STOP ', block: 'BLOCK', wait: 'WAIT ', warn: 'WARN ', pass: 'ok   ', info: 'info ' };

export function formatCheck(r, { color = false, verbose = false } = {}) {
  const c = makeColor(color);
  const tone = { STOP: c.red, NO_TRADE: c.red, WAIT: c.yellow, CAUTION: c.yellow, GO: c.green }[r.verdict];
  const p = r.plan;
  const ccy = r.account.currency;
  const money = (x) => fmtMoney(x, ccy);
  const d = r.spec.digits;
  const px = (x) => num(x, d);
  const lines = [];
  lines.push(c.bold(`TRADE GUARD FX | ${p.side === 'long' ? 'BUY' : 'SELL'} ${r.symbol.code} | ${p.horizon}${p.horizon === 'swing' ? ` (${p.holdNights ?? 'default'} nights)` : ''} | ${r.asOf.local} (${r.asOf.ny} New York)`));
  if (r.price != null) {
    const chg = `${pct(r.dayChangePct)} today`;
    let line;
    if (!r.symbol.proxy) line = `${r.name}: ${px(r.price)} (${chg})`;
    else if (r.brokerPrice != null) line = `${r.name}: ${px(r.brokerPrice)} on your platform (${r.spec.feed || 'futures'} ${px(r.price)}, ${chg})`;
    else line = `${r.name} ${r.spec.feed || 'futures'}: ${px(r.price)} (${chg}); your broker's price differs`;
    lines.push(c.dim(`${line} | ${r.session.label}`));
  }
  lines.push('');
  lines.push(tone(c.bold(`VERDICT: ${r.verdictLabel}`)) + ` - ${r.reason}`);
  if (r.expires) lines.push(`Valid until ${r.expires.local} (${r.expires.why}). After that, run the check again.`);
  if (r.trackRecord) lines.push(r.trackRecord.text);
  if (r.score != null) {
    lines.push(`Setup score: ${r.score}/100 (grade ${r.grade})`);
    lines.push(c.dim(`  ${r.components.map((x) => `${x.label} ${x.pts}/${x.max}`).join(' | ')}`));
  }
  for (const h of r.hints) lines.push(c.blue(`  -> ${h}`));
  lines.push('');

  for (const s of ['stop', 'block', 'wait', 'warn']) {
    for (const x of r.checks.filter((y) => y.status === s)) {
      const t = s === 'warn' || s === 'wait' ? c.yellow : c.red;
      lines.push(`${t(ICON[s])} ${x.title}${x.detail ? c.dim(` - ${x.detail}`) : ''}`);
    }
  }
  const passes = r.checks.filter((x) => x.status === 'pass');
  if (passes.length) lines.push(c.green('ok    ') + passes.map((x) => x.title).join(' | '));
  const infos = r.checks.filter((x) => x.status === 'info');
  for (const x of verbose ? infos : infos.filter((y) => y.group === 'Costs' || y.group === 'Data')) lines.push(`${c.dim(ICON.info)} ${x.title}${x.detail ? c.dim(` - ${x.detail}`) : ''}`);
  lines.push('');

  if (r.sizing && !r.sizing.error) {
    const s = r.sizing;
    const q = s.suggestedLots;
    const bal = r.account.balance;
    const risk = (lots) => `${money(lots * s.lossPerLot)} (${num((100 * lots * s.lossPerLot) / bal)}%)`;
    let text;
    if (q) {
      text = `${q} lots${s.halved ? ' (half size)' : ''} risks ${risk(q)} incl. spread | margin ${money(q * s.marginPerLot)} at ${s.leverage}:1 | budget ${money(s.riskBudget)}`;
      if (s.halved) text += ` | full size ${s.lots} lots risks ${risk(s.lots)}`;
    } else {
      text = `no trade | budget ${money(s.riskBudget)} | ${s.minLot} lot would risk ${risk(s.minLot)}`;
    }
    lines.push(c.bold('POSITION') + `  ${text}`);
  }
  if (r.sweep && !r.sweep.pending) {
    const s = r.sweep;
    lines.push(c.bold('SWEEP   ') + `  level ${px(s.level)} | went to ${px(s.extreme)} | 1-hour close ${px(s.close)} | entry now ${px(p.entry)}, stop ${px(p.stop)}${p.target == null ? '' : `, target ${px(p.target)}`}`);
  }
  if (r.rr) {
    const k = r.costs;
    const swap = k && k.swap && k.swap.nights ? `, swap ${money(k.swap.total)}${k.swap.basis === 'estimate' ? ' (est.)' : ''}` : '';
    lines.push(c.bold('R:R     ') + `  ${num(r.rr.rr)} gross, ${num(r.rr.rrNet)} after costs | break-even win rate ${num(r.rr.breakevenWinRate, 0)}% | costs for ${r.rr.lots} lots (${r.rr.lotsBasis}): spread ${money(k.spread)}, commission ${money(k.commission)}${swap}`);
  }
  if (r.levels) {
    const L = r.levels; const pv = L.pivots || {};
    lines.push(c.bold('LEVELS  ') + `  ${L.terms === 'futures' ? c.yellow('(futures prices) ') : ''}prev day H ${px(pv.pdh)} L ${px(pv.pdl)} C ${px(pv.pdc)} | pivot ${px(pv.P)} R1 ${px(pv.R1)} S1 ${px(pv.S1)}`);
    if (L.day) lines.push(`           Today O ${px(L.day.open)} H ${px(L.day.high)} L ${px(L.day.low)}${L.day.asiaHigh != null ? ` | Asian range ${px(L.day.asiaLow)}-${px(L.day.asiaHigh)}${L.day.asiaComplete ? '' : ' (forming)'}` : ''}`);
    const res = L.swing.resistance.map((x) => px(x.price)).join(', ') || '-';
    const sup = L.swing.support.map((x) => px(x.price)).join(', ') || '-';
    lines.push(`           Swing resistance ${res} | support ${sup} | 52w ${px(L.lo52)}-${px(L.hi52)}`);
  }
  if (r.timeframes) {
    const t = r.timeframes;
    lines.push(c.bold('TRENDS  ') + `  Long-term: ${t.longTerm} | Daily: ${t.daily}${t.h1 ? ` | 1h: ${t.h1}` : ''}${t.m15 ? ` | 15m: ${t.m15}` : ''}${t.m5 ? ` | 5m: ${t.m5}` : ''}`);
  }
  if (r.backdrop) {
    const b = r.backdrop;
    const parts = [];
    if (b.driver) parts.push(`${b.driver.label} ${b.driver.price} (${pct(b.driver.changePct)}) ${b.driver.trend.label}`);
    if (b.vix) parts.push(`VIX ${b.vix.level} (${b.vix.label})`);
    if (parts.length) lines.push(c.bold('BACKDROP') + `  ${parts.join(' | ')}`);
  }
  const up = groupEvents((r.events || []).filter((e) => e.impact === 'high' && e.at >= r.asOf.epochMs)).slice(0, 4);
  if (up.length) lines.push(c.bold('NEWS    ') + `  ${up.map((e) => `${e.currency} ${e.title}, ${localStamp(e.at, r.asOf.tz, r.asOf.epochMs)}`).join(' | ')}`);
  if (r.tags && r.tags.length) lines.push(c.bold('CHART   ') + `  ${r.tags.join(', ')}`);
  const m = r.discipline.metrics;
  lines.push(c.bold('YOU     ') + `  trades today ${m.tradesToday}/${m.maxTradesPerDay} | P&L today ${money(m.pnlToday)} (limit -${money(m.dailyLimit)}) | week ${money(m.pnlWeek)} | losing streak ${m.losingStreak} | open risk ${money(m.openRisk)}`);
  if (r.components.length && verbose) {
    lines.push('');
    lines.push(c.bold('SCORE BREAKDOWN'));
    for (const x of r.components) lines.push(`  ${x.label.padEnd(18)} ${String(x.pts).padStart(2)}/${x.max}  ${c.dim(x.detail)}`);
  }
  if (r.verdict === 'GO' || r.verdict === 'CAUTION') {
    lines.push('');
    lines.push(c.dim('If you take it: put the stop-loss on the order itself, and journal it (journal add).'));
  }
  lines.push('');
  lines.push(c.dim(`Specs as of ${r.rulesAsOf}. This applies your own rules to market data; it is not investment advice. You decide and you place the order.`));
  return lines.join('\n');
}

/** One block per open trade or pending order (see manage.js). */
export function formatManage(list, { color = false } = {}) {
  const c = makeColor(color);
  const tone = { ACT: c.red, WAIT: c.yellow, OK: c.green };
  const kind = { trade: 'open trade', order: 'pending order' };
  const lines = [];
  for (const m of list) {
    if (lines.length) lines.push('');
    lines.push(c.bold(`MANAGE | ${m.text}${m.trade.kind ? ` (${kind[m.trade.kind]})` : ''} | ${m.asOf.local}`));
    lines.push(tone[m.status](c.bold(`${m.title}${/[.!]$/.test(m.title) ? '' : '.'}`)));
    lines.push(`  ${m.detail}`);
    for (const n of m.notes) lines.push(`  - ${n}`);
  }
  lines.push('');
  lines.push(c.dim('You close trades and cancel orders yourself, on your platform. This tool never does.'));
  return lines.join('\n');
}

export function formatMarket(b, { color = false } = {}) {
  const c = makeColor(color);
  const lines = [];
  lines.push(c.bold(`MARKET BRIEF | ${b.asOf.local} (${b.asOf.ny} New York) | ${b.state.label}`));
  const sess = b.sessions.map((s) => (s.open ? `${s.name} open until ${s.closesLocal}` : `${s.name} opens ${s.opensLocal}`)).join(' | ');
  lines.push(`Sessions: ${sess}`);
  lines.push('');
  if (b.dollar) lines.push(c.bold('DOLLAR ') + `  DXY ${b.dollar.price} (${pct(b.dollar.changePct)}) | daily ${b.dollar.trend.label} | long-term ${b.dollar.longTerm ? b.dollar.longTerm.label : '-'}`);
  if (b.yields) lines.push(c.bold('YIELDS ') + `  US 10-year ${num(b.yields.price, 3)}% (${b.yields.changeBp >= 0 ? '+' : ''}${b.yields.changeBp ?? '-'} bp) | daily ${b.yields.trend.label}`);
  if (b.vix) lines.push(c.bold('RISK   ') + `  VIX ${b.vix.level} (${pct(b.vix.changePct)}) | ${b.vix.label}${b.vix.percentile1y != null ? `, ${ordinal(b.vix.percentile1y)} percentile of the year` : ''}`);
  lines.push('');
  lines.push(`${'MARKET'.padEnd(8)} ${'PRICE'.padStart(11)} ${'CHG'.padStart(7)}  ${'DAILY TREND'.padEnd(17)} ${'LONG-TERM'.padEnd(17)} RSI  ${'DAILY ATR'.padStart(11)}  CHART`);
  for (const x of b.instruments) {
    lines.push(`${(x.code + (x.proxy ? '*' : '')).padEnd(8)} ${x.priceText.padStart(11)} ${pct(x.changePct).padStart(7)}  ${x.trend.label.padEnd(17)} ${x.longTerm.label.padEnd(17)} ${String(x.rsi).padStart(3)}  ${x.atrText.padStart(11)}  ${x.tags.slice(0, 3).join(', ')}`);
  }
  lines.push('');
  const evs = b.events.filter((e) => !e.past && e.impact !== 'holiday');
  if (evs.length) {
    lines.push(c.bold('NEWS (next 7 days, high and medium impact)'));
    for (const e of evs.slice(0, 25)) lines.push(`   ${e.local.padEnd(22)} ${e.currency.padEnd(4)} ${e.impact === 'high' ? c.red('HIGH') : 'med '}  ${e.title}${e.forecast ? c.dim(` (forecast ${e.forecast}, previous ${e.previous || '-'})`) : ''}${e.approxTime ? c.dim(' (usual time)') : ''}`);
  }
  if (b.decisions.length) lines.push(c.bold('RATE DECISIONS') + `  ${b.decisions.map((x) => `${x.bank} ${x.local}${x.approxTime ? ' (approx.)' : ''}`).join(' | ')}`);
  if (b.holidays.length) lines.push(c.bold('HOLIDAYS') + `  ${b.holidays.map((h) => `${h.date} ${h.name}`).join(' | ')}`);
  if (b.notes.length) {
    lines.push('');
    lines.push(c.bold('WHAT THIS MEANS'));
    for (const n of b.notes) lines.push(`  - ${n}`);
  }
  if (b.errors.length) lines.push(c.dim(`Data problems: ${b.errors.join('; ')}`));
  lines.push(c.dim('* Futures prices (COMEX, NYMEX and CBOT); your broker\'s spot or CFD price differs a little. Daily candles end at 17:00 New York, as on MetaTrader.'));
  return lines.join('\n');
}

export function formatStatus(br, { color = false } = {}) {
  const c = makeColor(color);
  const tone = { GREEN: c.green, AMBER: c.yellow, WAIT: c.yellow, RED: c.red }[br.status];
  const m = br.metrics;
  const money = (x) => fmtMoney(x, m.currency);
  const lines = [tone(c.bold(`DISCIPLINE: ${br.status}`)) + (br.until ? ` (until ${br.until})` : '')];
  for (const r of br.reasons) lines.push(`  - ${r.msg}`);
  lines.push(`Trades today ${m.tradesToday}/${m.maxTradesPerDay} | P&L today ${money(m.pnlToday)} / limit -${money(m.dailyLimit)} | week ${money(m.pnlWeek)} / -${money(m.weeklyLimit)} | month ${money(m.pnlMonth)} / -${money(m.monthlyLimit)}`);
  lines.push(`Losing streak ${m.losingStreak} (today ${m.losingStreakToday}) | open trades ${m.openTrades}, open risk ${money(m.openRisk)} | allowed risk for the next trade ${money(br.allowedRisk)}`);
  lines.push(c.dim(`Trading day ${m.fxDate} (rolls at 17:00 New York).`));
  return lines.join('\n');
}

export function formatStats(s) {
  const money = (x) => fmtMoney(x, s.currency);
  const lines = [];
  lines.push(`Closed trades ${s.trades} | win rate ${s.winRate ?? '-'}% | avg win ${money(s.avgWin)} | avg loss ${money(s.avgLoss)} | payoff ${s.payoff ?? '-'}`);
  lines.push(`Net P&L ${money(s.netPnl)} | expectancy ${money(s.expectancyPerTrade)} per trade (${s.expectancyR ?? '-'}R) | profit factor ${s.profitFactor ?? '-'} | max drawdown ${money(s.maxDrawdown)} | worst losing streak ${s.worstLosingStreak}`);
  const g = s.skill;
  const part = (label, x) => `${label} ${x.trades ? `${x.trades} trade${x.trades === 1 ? '' : 's'}, ${x.winRate}% won, ${x.avgR == null ? '-' : `${x.avgR >= 0 ? '+' : ''}${x.avgR}`}R average, ${money(x.pnl)}` : 'no trades'}`;
  if (g) lines.push(`${part('Followed the skill:', g.followed)} | ${part('Ignored the skill:', g.ignored)} | ${part('Not checked:', g.unchecked)}`);
  const tbl = (title, rows) => {
    if (!rows.length) return;
    lines.push(`${title}: ${rows.map((r) => `${r.key} ${r.trades}t ${r.winRate}% ${money(r.pnl)}`).join(' | ')}`);
  };
  tbl('By instrument', s.bySymbol);
  tbl('By setup', s.bySetup);
  tbl('By verdict at entry', s.byVerdict);
  tbl('By score at entry', s.byScore);
  tbl('By hour (your time)', s.byHour);
  tbl('By weekday', s.byWeekday);
  if (s.mistakes.length) lines.push(`Mistakes by cost: ${s.mistakes.map((m) => `${m.mistake} ${money(m.pnl)}`).join(' | ')}`);
  lines.push('Coach notes:');
  for (const n of s.notes) lines.push(`  - ${n}`);
  return lines.join('\n');
}
