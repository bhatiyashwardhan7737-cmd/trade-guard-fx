// Check tab: the plan form, the verdict and everything behind it.

import {
  esc, num, lots, money, moneySigned, pct, tidy, signedR, plural, ordinal, isNum, dateLong, cleanNum, newTradeId,
  dealerPrice, moveUnit, distance,
} from '../lib/format.js';
import { ladderRows } from '../lib/ladder.js';
import { detectFromTab } from '../lib/symbols.js';

const GROUPS = [
  ['stop', 'Stopped by your limits'],
  ['block', 'Breaks a rule'],
  ['wait', 'Not yet'],
  ['warn', 'Watch out'],
];
const COUNT_WORDS = { stop: ['limit hit', 'limits hit'], block: ['rule broken', 'rules broken'], wait: ['wait', 'waits'], warn: ['warning', 'warnings'], pass: ['passed', 'passed'] };
const FIELDS = ['symbol', 'entry', 'level', 'stop', 'target', 'brokerPrice', 'lots', 'setup', 'holdNights'];
const SEGS = ['side', 'horizon', 'mode'];
const PRICES = ['entry', 'level', 'stop', 'target', 'lots', 'brokerPrice']; // cleared when the market changes
const LOG_GRACE_MS = 15 * 60000; // a trade logged this long after its check expired still counts as checked
const FIELD_NAMES = { entry: 'Entry', level: 'Level swept', stop: 'Stop-loss', target: 'Target', brokerPrice: 'Price on your platform', lots: 'Lots', holdNights: 'Nights held' };
const DATA_NAMES = { 'DX-Y.NYB': 'dollar index', '^VIX': 'VIX', '^TNX': 'US 10-year yield', 'JPY=X': 'USDJPY' };
const INTERVALS = { '5m': '5-minute', '1h': 'hourly', '1d': 'daily' };
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The circuit breaker's `until` as a heading: "No new trades until next week". */
export function untilText(until) {
  const map = {
    'next trading day': 'No new trades until the next trading day',
    'next week': 'No new trades until next week',
    'next month': 'No new trades until next month',
    'when open risk falls': 'No new trades until your open risk falls',
  };
  return map[until] || 'No new trades';
}

export function initCheck(app) {
  const { E, P } = app;
  const form = document.getElementById('plan-form');
  const result = document.getElementById('result');
  const status = document.getElementById('check-status');
  const strip = document.getElementById('discipline-strip');
  const quoteEl = document.getElementById('quote');
  const tabNote = document.getElementById('tab-note');
  const checkBtn = document.getElementById('check-btn');
  const autoBox = document.getElementById('auto-recheck');
  const fromTabBtn = document.getElementById('from-tab');
  const platformRow = document.getElementById('platform-row');
  const platformHelp = document.getElementById('platform-help');
  const nightsField = document.getElementById('nights-field');
  const entryField = document.getElementById('entry-field');
  const levelField = document.getElementById('level-field');
  const setupField = document.getElementById('setup-field');
  const sweepHelp = document.getElementById('sweep-help');
  const symInput = form.elements.symbol;

  let current = null; // latest evaluateTrade() result
  let checkedPlan = null; // the plan behind it (what the minute re-check uses)
  let checkedAt = 0;
  let timer = null;
  let expiryTimer = null;
  let busy = false;
  let quoteSeq = 0;
  let lastQuote = null;
  let detected = null;
  let stopFollowing = () => {};

  const specOf = (raw) => {
    try { return raw ? E.resolveInstrument(raw, app.cfg()) : null; } catch { return null; }
  };

  // ---- Form ---------------------------------------------------------------

  const segBtn = (name, value) => form.querySelector(`.seg[data-name="${name}"] button[data-value="${value}"]`);
  function segValue(name) {
    const b = form.querySelector(`.seg[data-name="${name}"] [aria-checked="true"]`);
    return b ? b.dataset.value : null;
  }
  function setSeg(name, value) {
    if (!segBtn(name, value)) return;
    for (const b of form.querySelectorAll(`.seg[data-name="${name}"] button`)) {
      const on = b.dataset.value === value;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }

  const sweepMode = () => segValue('mode') === 'sweep';

  function syncForm() {
    const spec = specOf(symInput.value.trim());
    const proxy = !!(spec && spec.proxy);
    const sweep = sweepMode();
    entryField.hidden = sweep;
    levelField.hidden = !sweep;
    setupField.hidden = sweep; // the setup is the sweep
    sweepHelp.hidden = !sweep;
    form.elements.stop.placeholder = sweep ? 'Set for you' : '';
    platformRow.hidden = !proxy;
    if (proxy) {
      platformHelp.textContent = `${spec.code} data comes from ${spec.proxy}, which trades at a slightly different price from your broker's. Type the price your platform shows now and every level and distance check uses your prices.${sweep ? ' A sweep cannot be confirmed without it.' : ''}`;
    }
    nightsField.hidden = segValue('horizon') !== 'swing';
    form.elements.holdNights.placeholder = `${app.cfg().swingHoldNights}, your default`;
  }

  /** The plan as typed, plus the names of fields that hold something that is not a number. */
  function readForm() {
    const f = form.elements;
    const spec = specOf(f.symbol.value.trim());
    const plan = { symbol: String(f.symbol.value || '').trim().toUpperCase(), side: segValue('side'), horizon: segValue('horizon') };
    const sweep = sweepMode();
    const bad = [];
    for (const k of ['entry', 'level', 'stop', 'target', 'lots', 'brokerPrice', 'holdNights']) {
      if (k === (sweep ? 'entry' : 'level')) continue;
      if (k === 'brokerPrice' && !(spec && spec.proxy)) continue;
      if (k === 'holdNights' && plan.horizon !== 'swing') continue;
      const v = cleanNum(f[k].value);
      if (v === '') continue;
      const n = Number(v);
      const ok = Number.isFinite(n) && (k === 'holdNights' ? Number.isInteger(n) && n >= 0 : n > 0);
      if (ok) plan[k] = n;
      else bad.push(k);
    }
    const setup = sweep ? 'sweep' : String(f.setup.value || '').trim();
    if (setup) plan.setup = setup;
    return { plan, bad };
  }

  let saveTimer = null;
  function savePlan() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      P.store.set('plan', {
        fields: Object.fromEntries(FIELDS.map((k) => [k, form.elements[k].value])),
        segs: Object.fromEntries(SEGS.map((k) => [k, segValue(k)])),
      });
    }, 300);
  }

  async function restorePlan() {
    const saved = await P.store.get('plan', null);
    if (!saved) return;
    for (const [k, v] of Object.entries(saved.fields || {})) if (form.elements[k] && v != null) form.elements[k].value = v;
    for (const [k, v] of Object.entries(saved.segs || {})) if (v) setSeg(k, v);
    if (saved.fields && (saved.fields.lots || saved.fields.setup || saved.fields.holdNights)) document.getElementById('more').open = true;
  }

  function markInvalid(field) {
    for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
    if (!field || !form.elements[field]) return;
    if (['lots', 'setup', 'holdNights'].includes(field)) document.getElementById('more').open = true;
    form.elements[field].setAttribute('aria-invalid', 'true');
    form.elements[field].focus();
  }

  function say(text, tone = '') {
    status.textContent = text;
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  }

  form.addEventListener('click', (e) => {
    const b = e.target.closest('.seg button');
    if (!b) return;
    setSeg(b.closest('.seg').dataset.name, b.dataset.value);
    syncForm();
    savePlan();
  });
  form.addEventListener('keydown', (e) => {
    const b = e.target.closest('.seg button');
    if (!b || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const btns = [...b.parentElement.querySelectorAll('button')];
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = btns[(btns.indexOf(b) + step + btns.length) % btns.length];
    setSeg(b.parentElement.dataset.name, next.dataset.value);
    next.focus();
    syncForm();
    savePlan();
  });
  form.addEventListener('input', (e) => {
    if (e.target.hasAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid');
    savePlan();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    runCheck();
  });

  // ---- Live quote under the symbol ----------------------------------------

  let quoteTimer = null;
  symInput.addEventListener('input', () => {
    syncForm();
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(loadQuote, 700);
  });
  symInput.addEventListener('change', () => {
    clearTimeout(quoteTimer);
    loadQuote();
  });

  async function loadQuote() {
    const raw = symInput.value.trim();
    const seq = ++quoteSeq;
    lastQuote = null;
    syncForm();
    if (!raw) { quoteEl.innerHTML = ''; return; }
    const spec = specOf(raw);
    if (!spec) {
      quoteEl.textContent = `"${raw}" is not a market Trade Guard FX knows. Try XAUUSD, XAGUSD, USOIL, US30, EURUSD, GBPUSD, USDJPY, GBPJPY or another pair such as AUDUSD.`;
      return;
    }
    quoteEl.textContent = `Loading ${spec.code}…`;
    try {
      const d = await app.client.candles(spec, { interval: '1h', range: '5d' });
      if (seq !== quoteSeq) return;
      const days = E.tradingDaysFromBars(d.bars);
      const i = days.length - 1;
      if (i < 0) throw new Error('no data');
      const nowMs = app.now();
      const lastIsToday = days[i].date >= E.fxDate(nowMs);
      const open = E.marketState(nowMs, spec).open;
      const prev = days[lastIsToday || !open ? Math.max(0, i - 1) : i].c;
      const price = isNum(d.meta.price) ? d.meta.price : days[i].c;
      const ch = prev ? ((price - prev) / prev) * 100 : NaN;
      lastQuote = { price, code: spec.code, digits: spec.digits };
      const at = d.meta.time ? ` at ${E.zoned(d.meta.time * 1000, app.tz()).time}` : '';
      const name = spec.proxy ? `${spec.name} ${spec.feed}` : spec.name;
      quoteEl.innerHTML = `<span class="q-name">${esc(name)}</span> ${dealerPrice(spec, price)} <span class="num">${pct(ch)}</span><span class="q-at">${esc(at)}</span>`
        + (spec.proxy ? '' : ' <button type="button" class="btn link" data-act="use-price">Use as entry</button>');
    } catch (e) {
      if (seq !== quoteSeq) return;
      quoteEl.textContent = `Could not load the price: ${e.message}`;
    }
  }

  quoteEl.addEventListener('click', (e) => {
    if (!e.target.closest('[data-act="use-price"]') || !lastQuote) return;
    if (sweepMode()) setSeg('mode', 'price');
    syncForm();
    form.elements.entry.value = lastQuote.price.toFixed(lastQuote.digits);
    form.elements.entry.focus();
    savePlan();
  });

  // ---- Market from the tab you are on ---------------------------------------

  async function detect({ fromClick = false } = {}) {
    const tab = await P.readActiveTab();
    if (!tab) {
      if (fromClick) {
        tabNote.hidden = false;
        tabNote.innerHTML = 'Chrome has not shared this tab\'s address with Trade Guard FX. <button type="button" class="btn link" data-act="grant-tabs">Allow it</button>';
      }
      return;
    }
    const d = detectFromTab(tab);
    detected = d;
    if (!d) {
      if (fromClick) {
        tabNote.hidden = false;
        tabNote.textContent = 'No market found on this tab. Trade Guard FX reads TradingView, Investing.com, Yahoo Finance, Google Finance, FXStreet and MetaTrader web terminal pages.';
      } else tabNote.hidden = true;
      return;
    }
    if (fromClick) { applyDetected(d); return; }
    // While following your tab, suggest; never overwrite what you typed.
    if (d.input === symInput.value.trim().toUpperCase()) { tabNote.hidden = true; return; }
    tabNote.hidden = false;
    tabNote.innerHTML = `${esc(d.source)} shows <b>${esc(d.input)}</b>${d.price ? ` at ${esc(String(d.price))}` : ''}. <button type="button" class="btn link" data-act="use-detected">Use it</button>`;
  }

  function applyDetected(d) {
    const changed = symInput.value.trim().toUpperCase() !== d.input;
    symInput.value = d.input;
    if (changed) for (const k of PRICES) form.elements[k].value = '';
    const spec = specOf(d.input);
    let note = '';
    if (d.price && spec && spec.proxy && !form.elements.brokerPrice.value) {
      form.elements.brokerPrice.value = String(d.price);
      note = `Platform price set to ${d.price} from ${d.source}. Check that it matches your broker's price.`;
    }
    syncForm();
    savePlan();
    loadQuote();
    tabNote.hidden = !note;
    tabNote.textContent = note;
    form.elements[sweepMode() ? 'level' : 'entry'].focus();
  }

  fromTabBtn.hidden = !P.inExtension;
  fromTabBtn.addEventListener('click', () => detect({ fromClick: true }));
  tabNote.addEventListener('click', async (e) => {
    if (e.target.closest('[data-act="use-detected"]') && detected) applyDetected(detected);
    if (e.target.closest('[data-act="grant-tabs"]')) {
      const ok = await P.requestTabAccess();
      if (ok) detect({ fromClick: true });
      else tabNote.textContent = 'Not allowed. Type the market instead, or allow it later in Settings.';
    }
  });

  async function setupFollow() {
    stopFollowing();
    stopFollowing = () => {};
    if (!app.state.prefs.followTab || !(await P.hasTabAccess())) return;
    let t = null;
    stopFollowing = P.onActiveTabChange(() => { clearTimeout(t); t = setTimeout(() => detect(), 400); });
    detect();
  }

  // ---- The check -----------------------------------------------------------

  /** The data client, reporting each download so the status line can say what is happening. */
  function tracking(client, onStep) {
    const name = (s) => {
      if (typeof s !== 'string') return s.code;
      if (DATA_NAMES[s]) return DATA_NAMES[s];
      const ccy = s.match(/^([A-Z]{3})=X$/);
      return ccy ? `${ccy[1]} exchange rate` : s;
    };
    return {
      candles: (s, o = {}) => { onStep(`${name(s)}${/exchange rate$/.test(name(s)) ? '' : ` ${INTERVALS[o.interval] || ''} prices`}`); return client.candles(s, o); },
      dailyBars: (s) => { onStep(`${name(s)} daily history`); return client.dailyBars(s); },
      calendar: () => { onStep('the economic calendar'); return client.calendar(); },
    };
  }

  async function runCheck({ auto = false } = {}) {
    if (busy) return;
    let raw;
    if (auto && checkedPlan) raw = checkedPlan;
    else {
      const { plan, bad } = readForm();
      if (bad.length) {
        say(`${FIELD_NAMES[bad[0]]}: type a number, such as 1.0870 or 3790.50.`, 'error');
        markInvalid(bad[0]);
        return;
      }
      if (sweepMode() && !(plan.level > 0)) {
        say('Level swept: type the high or low that price has to run through.', 'error');
        markInvalid('level');
        return;
      }
      raw = plan;
    }
    try { E.normalizePlan(raw); } catch (e) {
      if (!auto) {
        say(e.message, 'error');
        markInvalid(/instrument|market/i.test(e.message) ? 'symbol' : /entry/i.test(e.message) ? 'entry' : null);
      }
      return;
    }
    markInvalid(null);
    busy = true;
    checkBtn.disabled = true;
    if (!auto) say('Fetching prices', 'busy');
    try {
      const client = tracking(app.client, (what) => { if (!auto) say(`Fetching ${what}`, 'busy'); });
      const r = await E.checkTrade(client, { plan: raw, config: app.state.config, journal: app.state.journal, nowMs: app.now() });
      const samePlan = checkedPlan && JSON.stringify(checkedPlan) === JSON.stringify(raw);
      const changed = !!(current && samePlan && current.verdict !== r.verdict);
      current = r;
      checkedPlan = raw;
      checkedAt = Date.now();
      render({ changed });
      say('');
      P.setBadge(r.verdict);
      app.setLamp(r.verdict);
      if (changed) app.announce(`Verdict changed to ${r.verdictLabel}. ${tidy(r.reason)}`);
      else if (!auto) app.announce(`${r.verdictLabel}. ${tidy(r.reason)}`);
      if (!auto) {
        const v = result.querySelector('.verdict');
        if (v) v.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
      }
    } catch (e) {
      say(`Check failed: ${e.message}`, 'error');
    } finally {
      busy = false;
      checkBtn.disabled = false;
      schedule();
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!app.state.prefs.autoRecheck || !current) return;
    if (!app.session().open) return; // nothing moves while the market is shut
    timer = setTimeout(() => {
      const visible = document.visibilityState === 'visible' && !document.getElementById('view-check').hidden;
      if (visible) runCheck({ auto: true });
      else schedule();
    }, 60000);
  }

  // A verdict is only good for a while: 30 minutes, the next news blackout or the end of the
  // session. Past that it is struck out until the check runs again.
  const expired = (r) => app.now() >= r.expires.at;

  function watchExpiry() {
    clearTimeout(expiryTimer);
    const r = current;
    if (!r) return;
    const band = result.querySelector('.verdict');
    const until = result.querySelector('.verdict-until');
    if (!expired(r)) { expiryTimer = setTimeout(watchExpiry, Math.min(r.expires.at - app.now() + 250, 2 ** 31 - 1)); return; }
    if (!band || band.classList.contains('expired')) return;
    band.classList.add('expired');
    if (until) until.textContent = `Expired at ${r.expires.local}. Run the check again.`;
    P.setBadge(null);
    app.setLamp(null);
    app.announce(`The ${r.verdictLabel} verdict has expired. Run the check again.`);
  }

  // ---- Rendering -------------------------------------------------------------

  function render({ changed = false } = {}) {
    const r = current;
    if (!r) { clearTimeout(expiryTimer); result.innerHTML = emptyHtml(); return; }
    const cfg = app.cfg();
    result.innerHTML = [
      verdictHtml(r, cfg),
      `<p class="reason">${esc(tidy(r.reason))}</p>`,
      keysHtml(r, cfg),
      hintsHtml(r),
      checksHtml(r),
      scoreHtml(r, cfg),
      ladderHtml(r),
      sizeHtml(r, cfg),
      contextHtml(r),
      eventsHtml(r),
      takeHtml(r),
      fineHtml(r),
    ].join('');
    if (changed) result.querySelector('.verdict').classList.add('changed');
    watchExpiry();
  }

  function emptyHtml() {
    const nudge = app.cfg().balance ? '' : '<p class="nudge">Start in <button type="button" class="btn link" data-go="settings">Settings</button>: your balance, account currency and leverage. Lot sizes and loss limits are worked out from them.</p>';
    return `<div class="empty">
      ${nudge}
      <p class="lede">Enter a market, your entry, stop-loss and target, then check the trade.</p>
      <dl class="verdict-key">
        <div><dt><span class="chip v-GO">GO</span></dt><dd>Every check passed and the setup scores at or above your bar.</dd></div>
        <div><dt><span class="chip v-CAUTION">CAUTION</span></dt><dd>Allowed at half size: against the daily trend, a level in the way, a weaker setup or several warnings.</dd></div>
        <div><dt><span class="chip v-WAIT">WAIT</span></dt><dd>Not yet: news, a sweep that is not confirmed, price stretched or away from your entry, rollover, a cooldown, the weekend.</dd></div>
        <div><dt><span class="chip v-NO_TRADE">NO TRADE</span></dt><dd>Breaks one of your rules, goes against both the daily trend and the dollar, or scores too low.</dd></div>
        <div><dt><span class="chip v-STOP">STOP</span></dt><dd>Your loss or trade limits are hit. No new trades.</dd></div>
      </dl>
      <p class="fine">Verdicts apply the rules in Settings to live market data. Trade Guard FX never places orders: you decide, and you place the order on your platform. Not investment advice.</p>
    </div>`;
  }

  function verdictHtml(r, cfg) {
    const p = r.plan;
    const nights = p.horizon === 'swing' ? (p.holdNights ?? cfg.swingHoldNights) : 0;
    const after = p.setup === 'sweep' && isNum(p.level) ? ` after a sweep of ${E.fmtPrice(r.spec, p.level)}` : '';
    const what = `${p.side === 'long' ? 'Buy' : 'Sell'} ${r.symbol.code}${after}, ${p.horizon === 'swing' ? `swing, ${plural(nights, 'night')}` : 'intraday'}`;
    let px = '';
    if (isNum(r.price)) {
      if (!r.symbol.proxy) px = `${dealerPrice(r.spec, r.price)} ${pct(r.dayChangePct)}`;
      else if (isNum(r.brokerPrice)) px = `${dealerPrice(r.spec, r.brokerPrice)} ${pct(r.dayChangePct)}`;
      else px = `${r.spec.feed} ${dealerPrice(r.spec, r.price)}`;
    }
    return `<div class="verdict v-${r.verdict}">
      <div class="verdict-what"><span>${esc(what)}</span><span class="num">${px}</span></div>
      <div class="verdict-word">${esc(r.verdictLabel)}</div>
      <div class="verdict-sub">${esc(r.verdictTitle)}</div>
      <div class="verdict-until">Valid until ${esc(r.expires.local)} (${esc(r.expires.why)}). After that, run the check again.</div>
      <div class="verdict-record">${recordHtml(r.trackRecord)}</div>
    </div>`;
  }

  /** The check's own results on prices set aside for the test. The number people ask for comes first. */
  function recordHtml(t) {
    const [head, ...rest] = tidy(t.text).split(/(?<=\d%) /);
    return `<b>${esc(head)}</b> ${esc(rest.join(' '))}`;
  }

  function keysHtml(r, cfg) {
    const s = r.sizing;
    const ccy = r.account.currency;
    let size = '–';
    let sizeNote = '';
    const pending = !!(r.sweep && r.sweep.pending);
    if (!s) sizeNote = pending ? 'once the sweep confirms' : r.plan.stop == null ? 'needs a stop-loss' : 'fix the plan first';
    else if (s.error) sizeNote = cfg.balance ? s.error : 'set your balance';
    else {
      const q = s.suggestedLots;
      size = q ? lots(q) : '0';
      if (!q) sizeNote = ['STOP', 'NO_TRADE'].includes(r.verdict) ? 'no trade' : 'over your budget';
      else if (s.halved) sizeNote = `half size${r.verdict === 'WAIT' ? ' once the wait is over' : ''}`;
      else sizeNote = 'full size';
    }

    let loss = '–';
    let lossNote = '';
    if (s && !s.error) {
      const q = s.suggestedLots;
      if (q) {
        const amt = q * s.lossPerLot;
        loss = money(amt, ccy);
        lossNote = cfg.balance ? `${num((100 * amt) / cfg.balance, 2)}% of your balance` : '';
      } else if (isNum(s.minLotRisk)) lossNote = `${lots(s.minLot)} lot would lose ${money(s.minLotRisk, ccy)}`;
    }

    let rr = '–';
    let rrNote = r.plan.target == null ? 'no target set' : pending ? 'once the sweep confirms' : '';
    if (r.rr && isNum(r.rr.rrNet)) {
      rr = num(r.rr.rrNet, 2);
      rrNote = `after costs, ${num(r.rr.rr, 2)} before`;
    }
    return `<dl class="keys">
      <div><dt>Suggested lots</dt><dd>${size}<small>${esc(sizeNote)}</small></dd></div>
      <div><dt>Loss if stopped</dt><dd>${loss}<small>${esc(lossNote)}</small></dd></div>
      <div><dt>Reward to risk</dt><dd>${rr}<small>${esc(rrNote)}</small></dd></div>
    </dl>`;
  }

  const hintsHtml = (r) => (r.hints.length ? `<ul class="hints">${r.hints.map((h) => `<li>${esc(tidy(h))}</li>`).join('')}</ul>` : '');

  function checkItem(c) {
    return `<li><span class="mark ${c.status}" aria-hidden="true"></span><div><div class="check-title">${esc(tidy(c.title))}</div>${c.detail ? `<div class="check-detail">${esc(tidy(c.detail))}</div>` : ''}</div></li>`;
  }

  function checksHtml(r) {
    const by = (s) => r.checks.filter((c) => c.status === s);
    const parts = [];
    let problems = 0;
    for (const [s, title] of GROUPS) {
      const list = by(s);
      problems += list.length;
      if (list.length) parts.push(`<p class="group-h">${title}</p><ul class="checks">${list.map(checkItem).join('')}</ul>`);
    }
    const passed = by('pass');
    const info = by('info');
    if (passed.length) parts.push(`<details class="folded"${problems ? '' : ' open'}><summary>Passed (${passed.length})</summary><ul class="checks">${passed.map(checkItem).join('')}</ul></details>`);
    if (info.length) parts.push(`<details class="folded"><summary>Notes (${info.length})</summary><ul class="checks">${info.map(checkItem).join('')}</ul></details>`);
    const counts = ['stop', 'block', 'wait', 'warn', 'pass']
      .map((s) => [s, by(s).length])
      .filter(([, n]) => n)
      .map(([s, n]) => `${n} ${COUNT_WORDS[s][n === 1 ? 0 : 1]}`)
      .join(', ');
    return `<section class="block"><h3>Checks <span class="aside">${counts}</span></h3>${parts.join('')}</section>`;
  }

  function scoreHtml(r, cfg) {
    if (r.score == null) return '';
    const segs = r.components.map((c) => `<span style="flex:${c.max} 1 0" title="${esc(c.label)}: ${c.pts} of ${c.max}"><i style="width:${((100 * c.pts) / c.max).toFixed(1)}%"></i></span>`).join('');
    const rows = r.components.map((c) => `<tr class="${c.pts < c.max * 0.5 ? 'weak' : ''}"><th>${esc(c.label)}</th><td>${esc(tidy(c.detail || ''))}</td><td class="p">${c.pts}/${c.max}</td></tr>`).join('');
    return `<section class="block"><h3>Setup score <span class="aside">${r.score}/100, grade ${r.grade}. GO needs ${cfg.goScore}</span></h3>
      <div class="ribbon" role="img" aria-label="Setup score ${r.score} out of 100">${segs}</div>
      <table class="legend">${rows}</table></section>`;
  }

  function ladderHtml(r) {
    if (r.levels && r.levels.terms === 'futures') {
      return `<section class="block"><h3>Your plan among the levels</h3><p class="muted">Type the price on your platform above the Check button to see your entry, stop and target among the chart's levels. Without it the levels are ${esc(r.spec.feed)} prices, which sit a little away from yours.</p></section>`;
    }
    const rows = ladderRows(r);
    if (rows.length < 2) return '';
    const p = r.plan;
    const spec = r.spec;
    const within = (a, b, x, y) => Math.min(a, b) >= Math.min(x, y) - 1e-9 && Math.max(a, b) <= Math.max(x, y) + 1e-9;
    const zone = (a, b) => {
      if (!isNum(p.stop)) return '';
      if (isNum(p.target) && within(a, b, p.entry, p.target)) return 'reward';
      if (within(a, b, p.entry, p.stop)) return 'risk';
      return '';
    };
    const items = rows.map((x, i) => {
      const za = i > 0 ? zone(rows[i - 1].price, x.price) : '';
      const zb = i < rows.length - 1 ? zone(x.price, rows[i + 1].price) : '';
      const cls = [`lv-${x.kind}`, za && `za-${za}`, zb && `zb-${zb}`].filter(Boolean).join(' ');
      const label = x.labels.join(', ');
      return `<li class="${cls}"><span class="lv-price">${num(x.price, spec.digits, { min: spec.digits })}</span><span class="lv-rail"><span class="lv-dot"></span></span><span class="lv-label" title="${esc(label)}">${esc(label)}</span><span class="lv-r">${x.r != null ? signedR(x.r) : ''}</span><span class="lv-dist">${x.kind === 'now' ? '' : distance(spec, x.fromNow)}</span></li>`;
    }).join('');
    const unit = { fx: 'pips', index: 'points' }[spec.kind] || 'dollars';
    return `<section class="block"><h3>Your plan among the levels <span class="aside">R from entry, ${unit} from now</span></h3><ol class="ladder">${items}</ol></section>`;
  }

  function budgetNote(r, cfg) {
    const br = r.discipline;
    if (br.sizeMultiplier < 1) return 'halved after your losing streak';
    const normal = (cfg.balance * cfg.riskPerTradePct) / 100;
    if (isNum(br.allowedRisk) && br.allowedRisk < normal - 0.005) return 'cut to fit your loss limits';
    return `${cfg.riskPerTradePct}% of your balance`;
  }

  function sizeHtml(r, cfg) {
    const s = r.sizing;
    const rr = r.rr;
    const k = r.costs;
    if (!s && !rr && !k) return '';
    const ccy = r.account.currency;
    const spec = { ...r.spec, code: r.symbol.code };
    const rows = [];
    const row = (label, v, sub = '') => rows.push(`<tr><th>${esc(label)}</th><td>${v}${sub ? `<small>${esc(sub)}</small>` : ''}</td></tr>`);
    if (s && s.error) row('Position size', '–', s.error);
    else if (s) {
      const capNote = s.bindingConstraint === 'margin' ? `capped by your ${s.maxMarginUsePct}% margin limit` : s.overBudget ? 'the smallest lot, a little over budget' : '';
      row('Full size by your risk rule', `${lots(s.lots)} lots`, capNote);
      if (s.lots) row('Loss at full size if stopped', money(s.riskAmount, ccy), `${num(s.riskPctOfBalance, 2)}% of your balance, spread included`);
      row('Risk budget for this trade', money(s.riskBudget, ccy), budgetNote(r, cfg));
      if (s.lots) row('Margin at full size', money(s.margin, ccy), `${s.leverage}:1 leverage, ${num(s.marginPctOfBalance, 1)}% of your balance`);
      else if (isNum(s.minLotMargin)) row(`Margin for ${lots(s.minLot)} lot`, money(s.minLotMargin, ccy), `${s.leverage}:1 leverage`);
    }
    const q2a = r.account.quoteToAcct;
    if (isNum(q2a)) {
      const u = moveUnit(spec);
      const at = (s && (s.suggestedLots || s.lots)) || r.plan.lots || r.spec.minLot;
      const per = r.spec.contractSize * u.size * q2a;
      row(`Value of a ${u.label}`, money(per * at, ccy), `at ${lots(at)} lots; ${money(per * 0.01, ccy)} per 0.01 lot`);
    }
    if (rr) {
      row('Break-even win rate', `${num(rr.breakevenWinRate, 0)}%`, 'win more often than this to come out ahead');
      if (isNum(rr.costShareOfReward)) row('Costs as a share of the reward', `${num(rr.costShareOfReward, 0)}%`);
    }
    if (k) {
      row('Spread', money(k.spread, ccy), `about ${E.fmtDistance(spec, r.spec.spread)} at ${lots(k.lots)} lots`);
      if (k.commission) row('Commission', money(k.commission, ccy), 'round turn');
      if (k.swap && k.swap.nights) {
        const how = k.swap.basis === 'broker' ? 'your broker\'s swap rates' : 'estimated from interest rates';
        row('Swap while held', moneySigned(k.swap.total, ccy), `${plural(k.swap.nights, 'night')}${k.swap.triple ? `, ${k.swap.triple} charged triple` : ''}; ${how}`);
      }
    }
    const aside = cfg.balance ? `balance ${money(cfg.balance, ccy)}` : 'set your balance in Settings';
    return `<section class="block"><h3>Size and costs <span class="aside">${esc(aside)}</span></h3><table class="kv">${rows.join('')}</table></section>`;
  }

  function contextHtml(r) {
    if (!r.timeframes) return '';
    const rows = [];
    const t = r.timeframes;
    rows.push(['Long-term trend', t.longTerm]);
    rows.push(['Daily trend', t.daily]);
    if (t.h1) rows.push(['1-hour trend', t.h1]);
    if (t.m15) rows.push(['15-minute trend', t.m15]);
    if (t.m5) rows.push(['5-minute trend', t.m5]);
    const b = r.backdrop || {};
    if (b.driver) {
      const dv = b.driver;
      const dir = r.plan.side === 'short' ? -1 : 1;
      const w = dv.sign * dv.trend.state * dir;
      const side = w > 0 ? 'on your side' : w < 0 ? 'against your trade' : 'no clear push either way';
      rows.push([dv.label, `${num(dv.price, dv.symbol === 'DXY' ? 2 : 3, { min: dv.symbol === 'DXY' ? 2 : 3 })} ${pct(dv.changePct)}`, `${dv.trend.label}, ${side}`]);
    }
    if (b.vix) rows.push(['VIX', num(b.vix.level, 1, { min: 1 }), isNum(b.vix.percentile1y) ? `${b.vix.label}, ${ordinal(b.vix.percentile1y)} percentile of the year` : b.vix.label]);
    if (r.session) rows.push(['Session', r.session.label]);
    if (r.tags && r.tags.length) rows.push(['On the chart', r.tags.join(', ')]);
    return `<section class="block"><h3>Trend and backdrop</h3><table class="kv">${rows.map(([k, v, sub]) => `<tr><th>${esc(k)}</th><td>${esc(tidy(v))}${sub ? `<small>${esc(sub)}</small>` : ''}</td></tr>`).join('')}</table></section>`;
  }

  function eventsHtml(r) {
    const nowMs = r.asOf.epochMs;
    const list = E.groupEvents((r.events || []).filter((e) => e.at >= nowMs - 15 * 60000 && e.impact !== 'holiday')).slice(0, 8);
    if (!list.length) return '';
    const title = r.plan.horizon === 'swing' ? 'News while you hold' : 'News before the trading day ends';
    const rows = list.map((e) => `<tr><td class="num">${esc(E.localStamp(e.at, r.asOf.tz, nowMs, { withZone: false }))}</td><td class="ccy"><span class="imp imp-${esc(e.impact)}" title="${esc(e.impact)} impact"></span>${esc(e.currency)}</td><td>${esc(e.title)}${e.approxTime ? ' <span class="muted">(usual time)</span>' : ''}</td></tr>`).join('');
    return `<section class="block"><h3>${title} <span class="aside">your time, high and medium impact</span></h3><table class="events">${rows}</table></section>`;
  }

  function takeHtml(r) {
    const ok = r.verdict === 'GO' || r.verdict === 'CAUTION';
    const s = r.sizing;
    const q = r.plan.lots || (s && (s.suggestedLots || s.lots)) || '';
    const lead = ok
      ? 'If you take it, put the stop-loss on the order itself, then log it here.'
      : 'Took it anyway? Log it, so your review can show how trades against the verdict turn out.';
    return `<div class="take"><p>${lead}</p>
      <button type="button" class="btn quiet" data-act="log-open">Log this trade</button>
      <form class="mini-form" data-act="log-form" hidden novalidate>
        <label class="field"><span class="lbl">Filled at</span><input name="fill" inputmode="decimal" value="${esc(r.plan.entry)}"></label>
        <label class="field"><span class="lbl">Lots</span><input name="lots" inputmode="decimal" value="${esc(q ? lots(q) : '')}"></label>
        <label class="field"><span class="lbl">Setup</span><input name="setup" list="setup-list" value="${esc(r.plan.setup || '')}"></label>
        <button type="submit" class="btn primary">Add to journal</button>
      </form></div>`;
  }

  function fineHtml(r) {
    const live = app.state.prefs.autoRecheck && app.session().open;
    return `<p class="fine">Checked at ${esc(r.asOf.local)} (${esc(r.asOf.ny)} New York)${live ? ', re-checking every minute while this tab is showing' : ''}. Instrument specs as of ${dateLong(r.rulesAsOf)}; enter your broker's spreads and swaps in Settings. Your own rules applied to market data, not investment advice. You decide and you place the order.</p>`;
  }

  result.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { app.show(go.dataset.go); return; }
    const open = e.target.closest('[data-act="log-open"]');
    if (open) {
      const f = result.querySelector('[data-act="log-form"]');
      f.hidden = false;
      open.hidden = true;
      f.elements.fill.focus();
    }
  });
  result.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-act="log-form"]');
    if (!f || !current) return;
    e.preventDefault();
    const fill = Number(cleanNum(f.elements.fill.value));
    const size = Number(cleanNum(f.elements.lots.value));
    if (!(fill > 0) || !(size > 0)) { app.toast('Enter the price you got and the lots.'); return; }
    const p = current.plan;
    const acct = current.account.currency;
    // A check that ran out well before the trade says nothing about it: log it as not checked.
    const stale = app.now() > current.expires.at + LOG_GRACE_MS;
    const t = {
      id: newTradeId(),
      symbol: p.symbol,
      side: p.side,
      lots: size,
      horizon: p.horizon,
      setup: f.elements.setup.value.trim() || null,
      entryTime: new Date(app.now()).toISOString(),
      entry: fill,
      stop: p.stop ?? null,
      target: p.target ?? null,
      verdictAtEntry: stale ? null : current.verdict,
      scoreAtEntry: stale ? null : current.score,
      scoreParts: stale ? null : Object.fromEntries(current.components.map((c) => [c.key, c.pts])),
      checkedAt: stale ? null : new Date(current.asOf.epochMs).toISOString(),
      notes: null,
    };
    const followed = E.followedSkill(t);
    if (followed != null) t.followedVerdict = followed;
    // The exchange rate at entry, for P&L in your account currency (as the CLI stores it).
    const q2a = current.account.quoteToAcct;
    if (isNum(q2a) && current.spec.quote !== acct && !(current.spec.base === 'USD' && acct === 'USD')) t.quoteToAcct = q2a;
    await app.saveJournal([...app.state.journal, t]);
    const how = stale ? ' That check had expired, so it counts as not checked.' : followed === false ? ' Recorded as taken against the verdict.' : '';
    app.toast(`Logged: ${t.side === 'long' ? 'bought' : 'sold'} ${lots(size)} lots of ${t.symbol} at ${fill}.${how} Close it in Journal when you exit.`);
    f.hidden = true;
    const btn = result.querySelector('[data-act="log-open"]');
    if (btn) { btn.hidden = false; btn.textContent = 'Log it again'; }
  });

  // ---- Discipline strip -------------------------------------------------------

  function renderStrip() {
    const br = app.breaker();
    if (br.status === 'GREEN') { strip.innerHTML = ''; return; }
    const tone = { AMBER: 'amber', WAIT: 'wait', RED: 'red' }[br.status];
    const head = { AMBER: 'Note', WAIT: 'Cooling down', RED: untilText(br.until) }[br.status];
    const noBalance = !app.cfg().balance;
    const first = br.reasons[0] ? tidy(br.reasons[0].msg).replace(/ Set it in settings\.$/, '') : '';
    const more = br.reasons.length > 1 ? ` ${plural(br.reasons.length - 1, 'more reason')} in Journal.` : '';
    strip.innerHTML = `<div class="strip ${tone}"><b>${esc(head)}.</b> ${esc(first)}${esc(more)} <button type="button" class="btn link" data-go="${noBalance ? 'settings' : 'journal'}">${noBalance ? 'Open Settings' : 'Open Journal'}</button></div>`;
  }
  strip.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) app.show(b.dataset.go);
  });

  // ---- Start -------------------------------------------------------------------

  autoBox.checked = !!app.state.prefs.autoRecheck;
  autoBox.addEventListener('change', () => { app.savePrefs({ autoRecheck: autoBox.checked }); });

  restorePlan().then(() => {
    syncForm();
    if (symInput.value) loadQuote();
  });
  syncForm();
  render();
  renderStrip();
  setupFollow();

  const refresh = () => {
    renderStrip();
    if (current && !busy) runCheck({ auto: true });
    else if (!current) render();
  };
  app.on('journal', refresh);
  app.on('config', () => { syncForm(); refresh(); });
  app.on('prefs', () => {
    autoBox.checked = !!app.state.prefs.autoRecheck;
    schedule();
    setupFollow();
  });

  return {
    show() {
      renderStrip();
      if (current && app.state.prefs.autoRecheck && Date.now() - checkedAt > 60000 && app.session().open) runCheck({ auto: true });
    },
    /** Load a market from elsewhere (the scan) and get ready for the levels. */
    loadSymbol(symbol, { side = 'long', horizon = 'intraday' } = {}) {
      // A stop and target written for the other direction would be upside down.
      const changed = symInput.value.trim().toUpperCase() !== symbol || segValue('side') !== side;
      symInput.value = symbol;
      setSeg('side', side);
      setSeg('horizon', horizon);
      setSeg('mode', 'price');
      if (changed) {
        for (const k of PRICES) form.elements[k].value = '';
        // The verdict on screen was for the old plan: clear it rather than re-check it.
        current = null;
        checkedPlan = null;
        clearTimeout(timer);
        say('');
        render();
        P.setBadge(null);
        app.setLamp(null);
      }
      syncForm();
      savePlan();
      loadQuote();
      app.show('check');
      form.elements.entry.focus();
    },
  };
}
