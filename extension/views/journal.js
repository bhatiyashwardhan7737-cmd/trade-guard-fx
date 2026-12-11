// Journal tab: whether your limits let you trade right now, the trades you
// have open, the ones you closed, and what the numbers say about them.

import {
  esc, num, lots, money, moneySigned, signedR, plural, cleanNum, newTradeId, isNum, day, tidy, cap, MINUS,
} from '../lib/format.js';
import { untilText } from './check.js';

const MISTAKES = [
  'Entered early', 'Chased the price', 'No stop on the order', 'Moved the stop', 'Too big a size',
  'Took profit early', 'Held a loser too long', 'Revenge trade', 'Traded into news', 'Ignored the verdict',
];
const VERDICT_NAMES = { GO: 'GO', CAUTION: 'CAUTION', WAIT: 'WAIT', NO_TRADE: 'NO TRADE', STOP: 'STOP', unknown: 'Not checked' };
const STATE_WORDS = { GREEN: 'Clear to trade', AMBER: 'Trade with care', WAIT: 'Cooling down', RED: 'Stopped' };
const HISTORY_ROWS = 10;

export function initJournal(app) {
  const { E, P } = app;
  const root = document.getElementById('view-journal');
  let closing = null; // id of the trade whose close form is showing
  let addOpen = false;
  let showAll = false;
  let armTimer = null; // a Delete clicked once asks again for 4 seconds

  const cfg = () => app.cfg();
  const ccy = () => cfg().accountCurrency;
  const specOf = (sym) => { try { return E.resolveInstrument(sym, cfg()); } catch { return null; } };
  const px = (sym, p) => { const s = specOf(sym); return s && isNum(Number(p)) ? E.fmtPrice(s, Number(p)) : String(p ?? '–'); };
  const lotsOf = (t) => Number(t.lots ?? t.qty ?? 0);

  // <input type="datetime-local"> values, in your time zone.
  const localInput = (ms) => { const z = E.zoned(ms, app.tz()); return `${z.date}T${z.time}`; };
  const fromLocalInput = (v) => {
    const m = String(v || '').match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/);
    return m ? E.zonedEpoch(m[1], m[2], app.tz()) : NaN;
  };
  const stamp = (iso) => (iso ? E.localStamp(Date.parse(iso), app.tz(), app.now(), { withZone: false }) : '–');

  // ---- Where you stand -------------------------------------------------------

  function stateHtml() {
    const br = app.breaker();
    const m = br.metrics;
    const c = ccy();
    const word = br.status === 'RED' ? untilText(br.until) : STATE_WORDS[br.status];
    const reasons = br.reasons.length
      ? `<ul class="reasons">${br.reasons.map((r) => `<li class="r-${r.level}">${esc(tidy(r.msg))}</li>`).join('')}</ul>`
      : '<p class="muted">Nothing near a limit. Keep to your plan.</p>';
    const meter = (label, pnl, limit) => {
      if (!(limit > 0)) return '';
      const used = Math.max(0, -pnl);
      const f = Math.min(1, used / limit);
      const cls = f >= 1 ? 'full' : f >= 0.5 ? 'half' : '';
      return `<div class="meter-row"><span class="m-label">${label}</span><span class="meter ${cls}" role="img" aria-label="${esc(`${label}: ${money(used, c)} lost of a ${money(limit, c)} limit`)}"><i style="width:${(f * 100).toFixed(1)}%"></i></span><span class="m-val num">${moneySigned(pnl, c)}<small>limit ${MINUS}${money(limit, c)}</small></span></div>`;
    };
    const meters = m.balance
      ? `<div class="meters">${meter('Today', m.pnlToday, m.dailyLimit)}${meter('This week', m.pnlWeek, m.weeklyLimit)}${meter('This month', m.pnlMonth, m.monthlyLimit)}</div>`
      : '<p><button type="button" class="btn link" data-go="settings">Set your balance in Settings</button> to turn on the loss limits.</p>';
    // When "today" ends: the trading day rolls at 17:00 New York.
    const nowMs = app.now();
    let roll = E.zonedEpoch(E.zoned(nowMs, E.NY).date, '17:00', E.NY);
    if (roll <= nowMs) roll = E.zonedEpoch(E.addDays(E.zoned(nowMs, E.NY).date, 1), '17:00', E.NY);
    return `<section class="state s-${br.status}">
      <div class="state-word">${esc(word)}</div>
      ${reasons}
      ${meters}
      <dl class="facts">
        <div><dt>Trades today</dt><dd>${m.tradesToday} of ${m.maxTradesPerDay}</dd></div>
        <div><dt>Losses in a row</dt><dd>${m.losingStreak}</dd></div>
        <div><dt>Open</dt><dd>${m.openTrades}${m.openTrades && m.openRisk ? `, risking ${money(m.openRisk, c)}` : ''}</dd></div>
      </dl>
      <p class="fine">The trading day, and with it today's limits, starts again at ${esc(E.localStamp(roll, app.tz(), nowMs))} (17:00 New York).</p>
    </section>`;
  }

  // ---- Open trades -----------------------------------------------------------

  function closeFormHtml(t) {
    const pills = MISTAKES.map((m) => `<button type="button" class="pill" aria-pressed="false" data-mistake="${esc(m)}">${esc(m)}</button>`).join('');
    return `<form class="close-form" data-form="close" data-id="${esc(t.id)}" novalidate>
      <div class="row2">
        <label class="field"><span class="lbl">Exit price</span><input name="exit" inputmode="decimal" spellcheck="false" autocomplete="off"></label>
        <label class="field"><span class="lbl">Closed at, your time</span><input name="exitTime" type="datetime-local" value="${localInput(app.now())}"></label>
      </div>
      <label class="field"><span class="lbl">Net result on your platform <span class="opt">optional</span></span><input name="pnl" inputmode="decimal" placeholder="e.g. ${MINUS}4.20" spellcheck="false" autocomplete="off"></label>
      <p class="help">Leave it empty to work it out from the prices. Your platform's figure is exact: it includes swap and commission.</p>
      <fieldset class="yesno"><legend>Did you follow your plan?</legend>
        <div class="seg" role="radiogroup" aria-label="Did you follow your plan?" data-name="followed">
          <button type="button" role="radio" data-value="yes" aria-checked="false">Yes</button>
          <button type="button" role="radio" data-value="no" aria-checked="false" tabindex="-1">No</button>
        </div>
      </fieldset>
      <fieldset><legend>What went wrong? <span class="opt">optional</span></legend><div class="pills">${pills}</div></fieldset>
      <label class="field"><span class="lbl">Note <span class="opt">optional</span></span><input name="notes" autocomplete="off"></label>
      <div class="btns"><button type="submit" class="btn primary">Close trade</button><button type="button" class="btn quiet" data-act="cancel-close">Cancel</button></div>
    </form>`;
  }

  function openHtml() {
    const open = app.state.journal.filter(E.isOpen);
    if (!open.length) return '';
    const c = ccy();
    const items = open.map((t) => {
      const risk = E.tradeRisk(t, cfg());
      const meta = [
        t.stop != null ? `stop ${px(t.symbol, t.stop)}` : 'no stop logged',
        t.target != null ? `target ${px(t.symbol, t.target)}` : '',
        isNum(risk) && risk > 0 ? `risking ${money(risk, c)}` : '',
      ].filter(Boolean).join(', ');
      const extra = [t.setup, t.verdictAtEntry ? `checked ${VERDICT_NAMES[t.verdictAtEntry] || t.verdictAtEntry}` : ''].filter(Boolean).join(', ');
      const actions = closing === t.id ? closeFormHtml(t) : `<div class="trade-actions">
          <button type="button" class="btn quiet sm" data-act="close" data-id="${esc(t.id)}">Close trade</button>
          <button type="button" class="btn link danger" data-act="delete" data-id="${esc(t.id)}">Delete</button>
        </div>`;
      const m = app.managed.get(t.id);
      // For ACT the strip at the top of the panel already gives the reason and the stop warning.
      const news = m ? `<div class="trade-news n-${m.status}"><b>${esc(tidy(m.title))}.</b>${m.status === 'ACT' ? '' : ` ${esc(tidy(m.detail))}`}</div>` : '';
      return `<li class="trade">
        <div class="trade-line"><span class="trade-sym">${esc(t.symbol)}</span> ${t.side === 'short' ? 'Sold' : 'Bought'} ${lots(lotsOf(t))} lots at ${esc(px(t.symbol, t.entry))}</div>
        <div class="trade-meta">${esc(cap(meta))}. Opened ${esc(stamp(t.entryTime))}${extra ? `; ${esc(extra)}` : ''}.</div>
        ${news}
        ${actions}
      </li>`;
    }).join('');
    return `<section class="block"><h3>Open trades <span class="aside">${open.length}</span></h3><ul class="trades">${items}</ul></section>`;
  }

  // ---- Add by hand -------------------------------------------------------------

  function addHtml() {
    const seg = (name, label, opts) => `<div class="seg" role="radiogroup" aria-label="${label}" data-name="${name}">${opts.map(([v, t], i) => `<button type="button" role="radio" data-value="${v}" aria-checked="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${t}</button>`).join('')}</div>`;
    return `<details class="add"${addOpen ? ' open' : ''}><summary>Add a trade by hand</summary>
      <form class="add-form" data-form="add" novalidate>
        <div class="row2">
          <label class="field"><span class="lbl">Market</span><input name="symbol" list="symbol-list" placeholder="XAUUSD" spellcheck="false" autocapitalize="characters" autocomplete="off"></label>
          <label class="field"><span class="lbl">Opened at, your time</span><input name="entryTime" type="datetime-local" value="${localInput(app.now())}"></label>
        </div>
        <div class="choices">${seg('side', 'Buy or sell', [['long', 'Buy'], ['short', 'Sell']])}${seg('horizon', 'Holding period', [['intraday', 'Intraday'], ['swing', 'Swing']])}</div>
        <div class="row3">
          <label class="field"><span class="lbl">Lots</span><input name="lots" inputmode="decimal" autocomplete="off"></label>
          <label class="field"><span class="lbl">Entry</span><input name="entry" inputmode="decimal" autocomplete="off"></label>
          <label class="field"><span class="lbl">Stop-loss</span><input name="stop" inputmode="decimal" autocomplete="off"></label>
        </div>
        <div class="row2">
          <label class="field"><span class="lbl">Target <span class="opt">optional</span></span><input name="target" inputmode="decimal" autocomplete="off"></label>
          <label class="field"><span class="lbl">Setup <span class="opt">optional</span></span><input name="setup" list="setup-list" autocomplete="off"></label>
        </div>
        <div class="btns"><button type="submit" class="btn primary">Add trade</button></div>
      </form></details>`;
  }

  /** Units of the account currency per unit of the quote currency, from Yahoo's USD rates. */
  async function quoteToAccount(spec, acct) {
    const usdTo = async (c) => {
      if (c === 'USD') return 1;
      const r = await app.client.candles(`${c}=X`, { interval: '1d', range: '5d' });
      const p = isNum(r.meta.price) ? r.meta.price : r.bars.length ? r.bars[r.bars.length - 1].c : NaN;
      return p > 0 ? p : NaN;
    };
    const q = await usdTo(spec.quote);
    const a = await usdTo(acct);
    return isNum(q) && isNum(a) ? a / q : null;
  }

  // ---- History and review --------------------------------------------------------

  function closedHtml() {
    const closed = app.state.journal.filter((t) => !E.isOpen(t))
      .sort((a, b) => (Date.parse(b.exitTime || b.entryTime) || 0) - (Date.parse(a.exitTime || a.entryTime) || 0));
    if (!closed.length) return '';
    const c = ccy();
    const list = showAll ? closed : closed.slice(0, HISTORY_ROWS);
    const rows = list.map((t) => {
      const p = E.tradePnl(t, cfg());
      const r = E.tradeR(t, cfg());
      const when = t.exitTime || t.entryTime;
      const d = when ? day(E.zoned(Date.parse(when), app.tz()).date) : '–';
      const del = `<button type="button" class="btn link x" data-act="delete" data-id="${esc(t.id)}" aria-label="Delete the ${esc(t.symbol)} trade of ${esc(d)}">×</button>`;
      return `<tr>
        <td>${esc(d)}</td>
        <th scope="row"><span class="code">${esc(t.symbol)}</span><small>${t.side === 'short' ? 'Sell' : 'Buy'} ${lots(lotsOf(t))}${t.followedPlan === false ? ', plan broken' : ''}</small></th>
        <td class="num ${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${moneySigned(p, c)}</td>
        <td class="num">${isNum(r) ? signedR(r) : '–'}</td>
        <td class="act">${del}</td>
      </tr>`;
    }).join('');
    const more = closed.length > HISTORY_ROWS ? `<button type="button" class="btn link" data-act="show-all">${showAll ? `Show the last ${HISTORY_ROWS}` : `Show all ${closed.length}`}</button>` : '';
    return `<section class="block"><h3>Closed trades <span class="aside">${closed.length}</span></h3>
      <table class="history"><thead><tr><th scope="col">Closed</th><th scope="col">Market</th><th scope="col" class="num">Result</th><th scope="col" class="num">R</th><th scope="col"><span class="sr-only">Delete</span></th></tr></thead><tbody>${rows}</tbody></table>${more}</section>`;
  }

  function groupTable(title, list, nameOf = (k) => k) {
    const rows = list.filter((g) => g.trades > 0).slice(0, 8);
    if (rows.length < 2) return '';
    const c = ccy();
    return `<h4>${esc(title)}</h4><table class="group"><thead><tr><th scope="col"></th><th scope="col" class="num">Trades</th><th scope="col" class="num">Won</th><th scope="col" class="num">Result</th></tr></thead><tbody>${rows.map((g) => `<tr><th scope="row">${esc(nameOf(g.key))}</th><td class="num">${g.trades}</td><td class="num">${num(g.winRate, 0)}%</td><td class="num ${g.pnl > 0 ? 'up' : g.pnl < 0 ? 'down' : ''}">${moneySigned(g.pnl, c)}</td></tr>`).join('')}</tbody></table>`;
  }

  function statsHtml() {
    const s = E.journalStats(app.state.journal, cfg());
    if (!s.trades) return `<section class="block"><h3>Review</h3><p class="muted">${esc(s.notes[0])}</p></section>`;
    const c = ccy();
    const cells = [
      ['Closed trades', String(s.trades)],
      ['Won', s.winRate != null ? `${num(s.winRate, 1)}%` : '–'],
      ['Net result', moneySigned(s.netPnl, c), s.netPnl > 0 ? 'up' : s.netPnl < 0 ? 'down' : ''],
      ['Average per trade', s.expectancyR != null ? signedR(s.expectancyR, 2) : moneySigned(s.expectancyPerTrade, c)],
      ['Profit factor', s.profitFactor != null ? num(s.profitFactor, 2) : '–'],
      ['Average win to loss', s.payoff != null ? num(s.payoff, 2) : '–'],
      ['Deepest drawdown', s.maxDrawdown ? `${MINUS}${money(s.maxDrawdown, c)}` : money(0, c)],
      ['Longest losing run', String(s.worstLosingStreak)],
    ];
    const grid = `<dl class="stat-grid">${cells.map(([k, v, cls]) => `<div><dt>${esc(k)}</dt><dd class="${cls || ''}">${esc(v)}</dd></div>`).join('')}</dl>`;
    const plan = s.planFollowed.trades || s.planBroken.trades
      ? `<p class="plan-split">Plan followed: <b class="${s.planFollowed.pnl >= 0 ? 'up' : 'down'}">${moneySigned(s.planFollowed.pnl, c)}</b> over ${plural(s.planFollowed.trades, 'trade')}. Plan broken: <b class="${s.planBroken.pnl >= 0 ? 'up' : 'down'}">${moneySigned(s.planBroken.pnl, c)}</b> over ${plural(s.planBroken.trades, 'trade')}.</p>`
      : '';
    const skillRows = [['Followed the skill', s.skill.followed], ['Ignored the skill', s.skill.ignored], ['Not checked', s.skill.unchecked]].filter(([, g]) => g.trades);
    const skill = `<h4>Did you follow the check?</h4><table class="group"><thead><tr><th scope="col"></th><th scope="col" class="num">Trades</th><th scope="col" class="num">Won</th><th scope="col" class="num">Average</th><th scope="col" class="num">Result</th></tr></thead><tbody>${skillRows.map(([n, g]) => `<tr><th scope="row">${n}</th><td class="num">${g.trades}</td><td class="num">${num(g.winRate, 0)}%</td><td class="num">${g.avgR == null ? '–' : signedR(g.avgR, 2)}</td><td class="num ${g.pnl > 0 ? 'up' : g.pnl < 0 ? 'down' : ''}">${moneySigned(g.pnl, c)}</td></tr>`).join('')}</tbody></table>`;
    return `<section class="block"><h3>Review</h3>${grid}${plan}
      ${skill}
      ${groupTable('By the verdict when you entered', s.byVerdict, (k) => VERDICT_NAMES[k] || k)}
      ${groupTable('By score when you entered', s.byScore, (k) => (k === 'unknown' ? 'Not checked' : k))}
      ${groupTable('By setup', s.bySetup, (k) => (k === 'unknown' ? 'No setup named' : k))}
      ${groupTable('By market', s.bySymbol)}
      ${s.mistakes.length ? `<h4>What mistakes cost</h4><table class="group"><tbody>${s.mistakes.map((x) => `<tr><th scope="row">${esc(x.mistake)}</th><td class="num ${x.pnl < 0 ? 'down' : ''}">${moneySigned(x.pnl, c)}</td></tr>`).join('')}</tbody></table>` : ''}
      <h4>Notes</h4><ul class="coach">${s.notes.map((n) => `<li>${esc(tidy(n))}</li>`).join('')}</ul></section>`;
  }

  function dataHtml() {
    return `<section class="block"><h3>Your journal file</h3>
      <p class="muted">The journal lives in this browser only. Export it to keep a copy, or to use it with the Claude skill (save it as journal.json in the .trade-guard-fx folder in your home folder).</p>
      <div class="file-row">
        <button type="button" class="btn quiet" data-act="export">Export journal</button>
        <button type="button" class="btn quiet" data-act="import">Import journal</button>
        <input type="file" accept=".json,application/json" data-file="journal" hidden>
      </div></section>`;
  }

  function render() {
    const focusId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.name : null;
    root.innerHTML = `<div class="view-head"><h2>Journal</h2></div>${stateHtml()}${openHtml()}${addHtml()}${closedHtml()}${statsHtml()}${dataHtml()}`;
    if (closing) {
      const f = root.querySelector('[data-form="close"] [name="exit"]');
      if (f) f.focus();
    } else if (focusId) {
      const el = root.querySelector(`[name="${focusId}"]`);
      if (el) el.focus();
    }
  }

  // ---- Actions -----------------------------------------------------------------

  function findTrade(id) { return app.state.journal.find((t) => t.id === id); }

  /** Put every Delete button that is asking "for good?" back to normal. */
  function disarm() {
    clearTimeout(armTimer);
    for (const b of root.querySelectorAll('[data-armed]')) {
      b.textContent = b.dataset.label;
      if (b.dataset.aria) b.setAttribute('aria-label', b.dataset.aria);
      b.classList.toggle('armed', false);
      delete b.dataset.armed;
    }
  }

  function arm(b) {
    disarm();
    b.dataset.armed = '1';
    b.dataset.label = b.textContent;
    const aria = b.getAttribute('aria-label');
    if (aria) { b.dataset.aria = aria; b.setAttribute('aria-label', `${aria}: click again to confirm`); }
    b.textContent = 'Delete for good?';
    b.classList.add('armed');
    armTimer = setTimeout(disarm, 4000);
  }

  async function removeTrade(id) {
    const t = findTrade(id);
    await app.saveJournal(app.state.journal.filter((x) => x.id !== id));
    if (t) app.toast(`Deleted the ${t.symbol} trade.`);
  }

  root.addEventListener('toggle', (e) => {
    if (e.target.matches('details.add')) addOpen = e.target.open;
  }, true);

  root.addEventListener('click', async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { app.show(go.dataset.go); return; }
    const seg = e.target.closest('.seg button');
    if (seg) {
      for (const b of seg.parentElement.querySelectorAll('button')) {
        const on = b === seg;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
      return;
    }
    const pill = e.target.closest('.pill');
    if (pill) { pill.setAttribute('aria-pressed', String(pill.getAttribute('aria-pressed') !== 'true')); return; }
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'close': closing = id; render(); break;
      case 'cancel-close': closing = null; render(); break;
      case 'delete':
        if (b.dataset.armed) { disarm(); await removeTrade(id); } else arm(b);
        break;
      case 'show-all': showAll = !showAll; render(); break;
      case 'export': {
        const stamp2 = E.zoned(app.now(), app.tz()).date;
        P.downloadJson(`trade-guard-fx-journal-${stamp2}.json`, { app: 'trade-guard-fx', version: 1, exportedAt: new Date().toISOString(), accountCurrency: ccy(), journal: app.state.journal });
        app.toast(`Exported ${plural(app.state.journal.length, 'trade')}.`);
        break;
      }
      case 'import': root.querySelector('[data-file="journal"]').click(); break;
      default: break;
    }
  });

  root.addEventListener('keydown', (e) => {
    const b = e.target.closest('.seg button');
    if (!b || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const btns = [...b.parentElement.querySelectorAll('button')];
    const next = btns[(btns.indexOf(b) + 1) % btns.length];
    next.click();
    next.focus();
  });

  root.addEventListener('change', async (e) => {
    const input = e.target.closest('[data-file="journal"]');
    if (!input || !input.files.length) return;
    try {
      const data = await P.readJsonFile(input.files[0]);
      const list = Array.isArray(data) ? data : Array.isArray(data.journal) ? data.journal : null;
      if (!list) throw new Error('No trades found in that file');
      const have = new Set(app.state.journal.map((t) => t.id));
      const added = [];
      let skipped = 0;
      for (const raw of list) {
        if (!raw || typeof raw !== 'object' || !raw.symbol || !(Number(raw.entry) > 0)) { skipped++; continue; }
        const t = { ...raw, id: raw.id ? String(raw.id) : newTradeId() };
        if (have.has(t.id)) { skipped++; continue; }
        have.add(t.id);
        added.push(t);
      }
      await app.saveJournal([...app.state.journal, ...added]);
      app.toast(`Imported ${plural(added.length, 'trade')}${skipped ? `; ${skipped} skipped (already here or incomplete)` : ''}.`);
    } catch (err) {
      app.toast(`Import failed: ${err.message}`);
    } finally {
      input.value = '';
    }
  });

  root.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const bad = (name, msg) => {
      const el = f.elements[name];
      if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
      app.toast(msg);
    };
    for (const el of f.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');

    if (f.dataset.form === 'close') {
      const t = findTrade(f.dataset.id);
      if (!t) return;
      const exit = Number(cleanNum(f.elements.exit.value));
      if (!(exit > 0)) { bad('exit', 'Enter the price you closed at.'); return; }
      const pnlRaw = cleanNum(f.elements.pnl.value);
      const pnl = pnlRaw === '' ? null : Number(pnlRaw);
      if (pnlRaw !== '' && !Number.isFinite(pnl)) { bad('pnl', 'Net result: type a number, such as -4.20 or 12.50.'); return; }
      const exitMs = fromLocalInput(f.elements.exitTime.value);
      const yes = f.querySelector('.seg[data-name="followed"] [aria-checked="true"]');
      const mistakes = [...f.querySelectorAll('.pill[aria-pressed="true"]')].map((b) => b.dataset.mistake);
      const note = f.elements.notes.value.trim();
      const done = { ...t, exit, exitTime: new Date(isNum(exitMs) ? exitMs : app.now()).toISOString() };
      if (pnl != null) done.pnl = pnl;
      if (yes) done.followedPlan = yes.dataset.value === 'yes';
      if (mistakes.length) done.mistakes = mistakes;
      if (note) done.notes = note;
      closing = null;
      const p = E.tradePnl(done, cfg());
      const r = E.tradeR(done, cfg());
      if (isNum(r)) done.resultR = E.round(r, 2);
      await app.saveJournal(app.state.journal.map((x) => (x.id === t.id ? done : x)));
      app.toast(`Closed ${t.symbol}: ${moneySigned(p, ccy())}${isNum(r) ? ` (${signedR(r)})` : ''}.`);
      return;
    }

    if (f.dataset.form === 'add') {
      const code = E.instrumentCode(f.elements.symbol.value);
      if (!code) { bad('symbol', 'Market: use XAUUSD, XAGUSD, USOIL, US30, EURUSD, GBPUSD, USDJPY, GBPJPY or another pair.'); return; }
      const val = (n) => { const v = cleanNum(f.elements[n].value); return v === '' ? null : Number(v); };
      const size = val('lots');
      const entry = val('entry');
      const stop = val('stop');
      const target = val('target');
      if (!(size > 0)) { bad('lots', 'Enter the lots, such as 0.01.'); return; }
      if (!(entry > 0)) { bad('entry', 'Enter the entry price.'); return; }
      if (!(stop > 0)) { bad('stop', 'Enter the stop-loss: R multiples and open risk are worked out from it.'); return; }
      if (target != null && !(target > 0)) { bad('target', 'Target: type a price, or leave it empty.'); return; }
      const segVal = (name) => (f.querySelector(`.seg[data-name="${name}"] [aria-checked="true"]`) || {}).dataset?.value;
      const entryMs = fromLocalInput(f.elements.entryTime.value);
      const t = {
        id: newTradeId(),
        symbol: code,
        side: segVal('side') === 'short' ? 'short' : 'long',
        lots: size,
        horizon: segVal('horizon') === 'swing' ? 'swing' : 'intraday',
        setup: f.elements.setup.value.trim() || null,
        entryTime: new Date(isNum(entryMs) ? entryMs : app.now()).toISOString(),
        entry,
        stop,
        target,
        notes: null,
      };
      const spec = specOf(code);
      const acct = ccy();
      if (spec && spec.quote !== acct && !(spec.base === 'USD' && acct === 'USD')) {
        try {
          const k = await quoteToAccount(spec, acct);
          if (k) t.quoteToAcct = k;
        } catch { /* stored without a rate: the result then needs your platform's figure */ }
      }
      addOpen = false;
      await app.saveJournal([...app.state.journal, t]);
      app.toast(`Added: ${t.side === 'long' ? 'bought' : 'sold'} ${lots(size)} lots of ${code}.${spec && spec.quote !== acct && !t.quoteToAcct && !(spec.base === 'USD' && acct === 'USD') ? ' No exchange rate loaded: enter your platform\'s result when you close it.' : ''}`);
    }
  });

  app.on('journal', render);
  app.on('config', render);
  // The news lines change by the minute; leave a form someone is filling in alone.
  app.on('managed', () => { if (!closing && !root.contains(document.activeElement)) render(); });
  render();

  return { show() { render(); } };
}
