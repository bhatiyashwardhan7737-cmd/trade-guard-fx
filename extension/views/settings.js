// Settings tab: your account, your limits, the checklist's thresholds, your
// broker's spreads and swaps, and the panel's own preferences. The same keys
// as the Claude skill's config.json, so one file works in both.

import { esc, cleanNum, isNum, plural } from '../lib/format.js';

const SECTIONS = [
  {
    title: 'Your account',
    fields: [
      { key: 'balance', label: 'Account balance', type: 'money', min: 0, help: 'The balance your platform shows. Lot sizes and loss limits are worked out from it.' },
      { key: 'accountCurrency', label: 'Account currency', type: 'ccy', help: 'Three letters, such as USD, EUR, GBP or AED.' },
      { key: 'leverage', label: 'Leverage', type: 'leverage', optional: true, placeholder: 'Retail limits', help: 'As your broker writes it, such as 1:30 or 1:500. Empty uses the European retail limits: 30:1 for major pairs, 20:1 for gold and US30, 10:1 for silver and oil.' },
      { key: 'timeZone', label: 'Your time zone', type: 'tz', optional: true, placeholder: 'This computer\'s', help: 'Such as Asia/Dubai or Europe/London. Times on every tab are shown in it.' },
      { key: 'commissionPerLot', label: 'Commission per lot', type: 'money', min: 0, help: 'Round turn, per 1.00 lot. Raw-spread accounts often charge 6 to 7; standard accounts 0.' },
      { key: 'maxMarginUsePct', label: 'Most margin one trade may use', unit: '% of balance', type: 'num', min: 1, max: 100 },
    ],
  },
  {
    title: 'Risk limits',
    fields: [
      { key: 'riskPerTradePct', label: 'Risk per trade', unit: '% of balance', type: 'num', min: 0.05, max: 5, help: 'What one stopped-out trade may cost. Traders who last mostly risk 0.5 to 1%.' },
      { key: 'riskTolerancePct', label: 'The smallest lot may go over that by', unit: '%', type: 'num', min: 0, max: 100, help: 'Small accounts: 0.01 lot can cost a little more than your risk per trade. Past this, the trade is refused.' },
      { key: 'dailyLossLimitPct', label: 'Daily loss limit', unit: '% of balance', type: 'num', min: 0.5, max: 20 },
      { key: 'weeklyLossLimitPct', label: 'Weekly loss limit', unit: '% of balance', type: 'num', min: 0.5, max: 30 },
      { key: 'monthlyLossLimitPct', label: 'Monthly loss limit', unit: '% of balance', type: 'num', min: 0.5, max: 50 },
      { key: 'maxTradesPerDay', label: 'Most trades in a day', type: 'int', min: 1, max: 50 },
      { key: 'maxConsecutiveLossesPerDay', label: 'Stop for the day after this many losses in a row', type: 'int', min: 1, max: 10 },
      { key: 'revengeCooldownMinutes', label: 'Pause after a loss', unit: 'min', type: 'int', min: 0, max: 240 },
      { key: 'reduceSizeAfterLosses', label: 'Halve size after this many losses in a row', type: 'int', min: 1, max: 20 },
      { key: 'maxOpenRiskPct', label: 'Risk across all open trades', unit: '% of balance', type: 'num', min: 0.5, max: 30 },
      { key: 'maxSameDirectionTrades', label: 'Trades betting on one currency', type: 'int', min: 1, max: 10, help: 'Buying EURUSD and GBPUSD are both bets against the dollar; gold usually moves with them.' },
    ],
  },
  {
    title: 'Checklist',
    fields: [
      { key: 'minRewardRisk', label: 'Lowest reward to risk', unit: 'after costs', type: 'num', min: 0.5, max: 10, help: 'A warning below this. Below 1.0 the trade is always refused.' },
      { key: 'goScore', label: 'Setup score for GO', type: 'int', min: 0, max: 100 },
      { key: 'minScoreToTrade', label: 'Refuse setups scoring under', type: 'int', min: 0, max: 100 },
      { key: 'maxWarningsForGo', label: 'Warnings allowed with a GO', type: 'int', min: 0, max: 10 },
      { key: 'maxEntryDistanceAtr', label: 'Wait when price is this far from your entry', unit: '× average range', type: 'num', min: 0.1, max: 5, help: 'In 15-minute average ranges for intraday trades, daily ones for swing trades.' },
      { key: 'spreadWarnPctOfStop', label: 'Warn when the spread is', unit: '% of the stop', type: 'num', min: 1, max: 100 },
      { key: 'spreadBlockPctOfStop', label: 'Refuse when the spread is', unit: '% of the stop', type: 'num', min: 1, max: 100 },
    ],
  },
  {
    title: 'Timing and news',
    fields: [
      { key: 'newsBlackoutBeforeMin', label: 'No entries before high-impact news', unit: 'min', type: 'int', min: 0, max: 240 },
      { key: 'newsBlackoutAfterMin', label: 'and for at least this long after', unit: 'min', type: 'int', min: 0, max: 240, help: 'Entries also wait until one full 1-hour candle has closed after the release, if that is longer.' },
      { key: 'newsManageBeforeMin', label: 'Say to close open trades before high-impact news', unit: 'min ahead', type: 'int', min: 15, max: 240 },
      { key: 'verdictExpiryMin', label: 'A verdict is valid for at most', unit: 'min', type: 'int', min: 5, max: 120, help: 'Less when a news blackout starts or the session changes first.' },
      { key: 'lateEntryNy', label: 'Warn on intraday entries after', unit: 'New York', type: 'time', help: 'New York closes the trading day at 17:00.' },
      { key: 'swingHoldNights', label: 'Nights a swing trade is held', type: 'int', min: 1, max: 60, help: 'Used for swap and for news while you hold, unless a check says otherwise.' },
      { key: 'swapMarkupPct', label: 'Broker markup in swap estimates', unit: '% a year', type: 'num', min: 0, max: 10, help: 'Only where you have not entered your broker\'s swaps below.' },
      { key: 'watchlist', label: 'Watchlist', type: 'list', help: 'Markets on the Market tab and in the scan, separated by commas.' },
    ],
  },
];

const FIELD_KEYS = SECTIONS.flatMap((s) => s.fields.map((f) => f.key));

export function initSettings(app) {
  const { E, P } = app;
  const root = document.getElementById('view-settings');
  let dirty = false;
  let brokerOpen = false;
  let resetArmed = false;
  let resetTimer = null;

  const user = () => app.state.config;

  // ---- Values in and out -------------------------------------------------------

  function shown(f, cfg) {
    const raw = user()[f.key];
    switch (f.type) {
      case 'leverage':
        if (typeof raw === 'number') return `1:${raw}`;
        if (raw && typeof raw === 'object') return JSON.stringify(raw);
        return '';
      case 'tz': return raw || '';
      case 'list': return (cfg.watchlist || []).join(', ');
      default: return cfg[f.key] == null ? '' : String(cfg[f.key]);
    }
  }

  function parseField(f, raw) {
    const s = raw.trim();
    if (s === '') {
      if (f.optional) return undefined;
      throw new Error('Fill this in');
    }
    switch (f.type) {
      case 'money':
      case 'num':
      case 'int': {
        const n = Number(cleanNum(s));
        if (!Number.isFinite(n)) throw new Error('Type a number');
        if (f.type === 'int' && !Number.isInteger(n)) throw new Error('Type a whole number');
        if (f.min != null && n < f.min) throw new Error(`At least ${f.min}`);
        if (f.max != null && n > f.max) throw new Error(`At most ${f.max}`);
        return n;
      }
      case 'ccy':
        if (!/^[A-Za-z]{3}$/.test(s)) throw new Error('Three letters, such as USD');
        return s.toUpperCase();
      case 'leverage': {
        if (/^\d+(\.\d+)?$/.test(s)) return checkLev(Number(s));
        const m = s.match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
        if (m) return checkLev(Math.max(Number(m[1]), Number(m[2])) / Math.min(Number(m[1]), Number(m[2])));
        if (s.startsWith('{')) {
          let o;
          try { o = JSON.parse(s); } catch { throw new Error('Not valid JSON'); }
          for (const [k, v] of Object.entries(o)) if (!(Number(v) >= 1)) throw new Error(`Leverage for ${k} must be a number`);
          return o;
        }
        throw new Error('Like 1:30, or 30');
      }
      case 'tz':
        try { new Intl.DateTimeFormat('en-US', { timeZone: s }); } catch { throw new Error('Not a time zone this browser knows, try Asia/Dubai'); }
        return s;
      case 'time': {
        const m = s.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
        if (!m) throw new Error('A time such as 15:00');
        return `${m[1].padStart(2, '0')}:${m[2]}`;
      }
      case 'list': {
        const codes = [];
        for (const part of s.split(/[\s,;]+/).filter(Boolean)) {
          const c = E.instrumentCode(part);
          if (!c) throw new Error(`"${part}" is not a market Trade Guard FX knows`);
          if (!codes.includes(c)) codes.push(c);
        }
        if (!codes.length) throw new Error('Add at least one market');
        return codes;
      }
      default: return s;
    }
  }

  function checkLev(n) {
    if (!(n >= 1) || n > 3000) throw new Error('Between 1:1 and 1:3000');
    return Math.round(n * 100) / 100;
  }

  /** Markets in the broker table: the eight presets, your watchlist, and any you already set. */
  function brokerCodes(cfg) {
    return [...new Set([...E.DEFAULT_WATCHLIST, ...(cfg.watchlist || []), ...Object.keys(user().instruments || {})])];
  }

  const pointSize = (code, cfg) => {
    try { return 10 ** -E.resolveInstrument(code, cfg).digits; } catch { return 1e-5; }
  };
  const builtInSpread = (code) => {
    const base = E.INSTRUMENTS[code];
    if (base) return base.spread;
    try { return E.resolveInstrument(code, {}).spread; } catch { return null; }
  };
  const roundPts = (x) => Math.round(x * 10) / 10;

  // Brokers agree on little about US30, so its whole contract can be set here.
  const HOURS = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;
  const US30_FIELDS = [
    { key: 'contractSize', label: 'Contract size', unit: 'per point, 1 lot', help: 'What 1.00 lot makes or loses when the index moves one point. Often 1, at some brokers 5 or 10.', parse: (s) => { const n = Number(cleanNum(s)); if (!(n > 0)) throw new Error('A number above 0'); return n; } },
    { key: 'hours', label: 'Trading hours', unit: 'New York', help: 'Opening and closing time, such as 18:00-17:00 for nearly round the clock or 09:30-16:00.', parse: (s) => { const t = s.replace(/\s/g, '').replace('–', '-'); if (!HOURS.test(t)) throw new Error('Like 18:00-17:00'); const [a, b] = t.split('-'); if (a === b) throw new Error('Opening and closing time must differ'); return t; } },
    { key: 'yahoo', label: 'Price data', unit: 'Yahoo symbol', help: 'YM=F is the Dow future, which trades almost round the clock. ^DJI is the index itself, in New York hours only.', parse: (s) => { if (!/^[\^A-Za-z0-9.=-]{1,15}$/.test(s)) throw new Error('A Yahoo Finance symbol'); return s.toUpperCase(); } },
  ];

  // ---- Rendering -------------------------------------------------------------------

  function fieldHtml(f, cfg) {
    const id = `s-${f.key}`;
    const help = f.help ? `<span class="help" id="${id}-h">${esc(f.help)}</span>` : '';
    const unit = f.type === 'money' ? cfg.accountCurrency : f.unit;
    const mode = f.type === 'int' ? 'numeric' : ['money', 'num'].includes(f.type) ? 'decimal' : 'text';
    const wide = ['list', 'tz', 'leverage'].includes(f.type);
    return `<div class="set-row${wide ? ' wide' : ''}">
      <label for="${id}"><span class="lbl">${esc(f.label)}</span>${help}</label>
      <span class="set-input"><input id="${id}" name="${f.key}" inputmode="${mode}" value="${esc(shown(f, cfg))}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${f.help ? ` aria-describedby="${id}-h ${id}-e"` : ` aria-describedby="${id}-e"`} spellcheck="false" autocomplete="off">${unit ? `<span class="unit">${esc(unit)}</span>` : wide ? '' : '<span class="unit" aria-hidden="true"></span>'}</span>
      <span class="err" id="${id}-e"></span>
    </div>`;
  }

  function brokerHtml(cfg) {
    const over = user().instruments || {};
    const rows = brokerCodes(cfg).map((code) => {
      const o = over[code] || {};
      const pt = pointSize(code, cfg);
      const def = builtInSpread(code);
      const val = (x) => (x == null || x === '' ? '' : esc(String(x)));
      return `<tr><th scope="row">${esc(code)}</th>
        <td><input name="b-spread-${code}" inputmode="decimal" aria-label="${esc(code)} spread in points" value="${isNum(o.spread) ? roundPts(o.spread / pt) : ''}" placeholder="${def != null ? roundPts(def / pt) : ''}" autocomplete="off"></td>
        <td><input name="b-swapLong-${code}" inputmode="decimal" aria-label="${esc(code)} swap for a buy, points" value="${val(o.swapLong)}" placeholder="estimate" autocomplete="off"></td>
        <td><input name="b-swapShort-${code}" inputmode="decimal" aria-label="${esc(code)} swap for a sell, points" value="${val(o.swapShort)}" placeholder="estimate" autocomplete="off"></td></tr>`;
    }).join('');
    return `<details class="folded broker"${brokerOpen ? ' open' : ''}><summary>Your broker's spreads and swaps</summary>
      <p class="help">In MetaTrader, right-click the market in Market Watch and choose Specification. Spread in points, as MetaTrader shows it (30 points of gold is $0.30). Swap in points per lot per night; a minus means you pay. Empty boxes use the built-in typical spread and a swap estimated from interest rates.</p>
      <table class="broker"><thead><tr><th scope="col">Market</th><th scope="col">Spread</th><th scope="col">Swap, buy</th><th scope="col">Swap, sell</th></tr></thead><tbody>${rows}</tbody></table>
      <h4>US30</h4>
      <p class="help">US30 in points of 0.01: a spread of 2.5 index points is 250 here. Check all of it against your broker's specification.</p>
      ${US30_FIELDS.map((f) => `<div class="set-row">
        <label for="u-${f.key}"><span class="lbl">${esc(f.label)}</span><span class="help" id="u-${f.key}-h">${esc(f.help)}</span></label>
        <span class="set-input"><input id="u-${f.key}" name="u-${f.key}" value="${(over.US30 || {})[f.key] != null ? esc(String(over.US30[f.key])) : ''}" placeholder="${esc(String(E.INSTRUMENTS.US30[f.key]))}" aria-describedby="u-${f.key}-h u-${f.key}-e" spellcheck="false" autocomplete="off"><span class="unit">${esc(f.unit)}</span></span>
        <span class="err" id="u-${f.key}-e"></span>
      </div>`).join('')}
    </details>`;
  }

  function prefsHtml() {
    const p = app.state.prefs;
    const theme = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]
      .map(([v, t]) => `<button type="button" role="radio" data-value="${v}" aria-checked="${p.theme === v}" tabindex="${p.theme === v ? 0 : -1}">${t}</button>`).join('');
    return `<fieldset class="settings"><legend>This panel</legend>
      <div class="set-row choice"><span class="lbl" id="theme-l">Appearance</span><div class="seg" role="radiogroup" aria-labelledby="theme-l" data-name="theme">${theme}</div></div>
      <label class="tick"><input type="checkbox" data-pref="autoRecheck"${p.autoRecheck ? ' checked' : ''}> Re-check the verdict every minute while the market is open</label>
      <label class="tick"><input type="checkbox" data-pref="followTab"${p.followTab ? ' checked' : ''}${P.inExtension ? '' : ' disabled'}> Suggest the market shown on the tab I'm looking at</label>
      <p class="help">${P.inExtension ? 'Chrome asks for permission to read your tabs\' addresses when you turn this on. They are read in this browser and never sent anywhere.' : 'Available in the installed extension.'}</p>
    </fieldset>`;
  }

  function dataHtml() {
    return `<fieldset class="settings"><legend>Your data</legend>
      <p class="help">Settings and journal are stored in this browser. The only requests that leave it are for prices (Yahoo Finance) and the news calendar (ForexFactory).</p>
      <div class="file-row">
        <button type="button" class="btn quiet" data-act="export">Export settings</button>
        <button type="button" class="btn quiet" data-act="import">Import settings</button>
        <input type="file" accept=".json,application/json" data-file="settings" hidden>
      </div>
      <p class="help">Import takes a file exported here, or the Claude skill's config.json from the .trade-guard-fx folder in your home folder.</p>
      <div class="file-row">
        <button type="button" class="btn quiet" data-act="clear-cache">Clear saved price history</button>
        <button type="button" class="btn link danger" data-act="reset">${resetArmed ? 'Reset everything in Settings?' : 'Reset settings'}</button>
      </div>
    </fieldset>`;
  }

  function render() {
    const cfg = app.cfg();
    const sections = SECTIONS.map((s) => `<fieldset class="settings"><legend>${esc(s.title)}</legend>${s.fields.map((f) => fieldHtml(f, cfg)).join('')}</fieldset>`).join('');
    root.innerHTML = `<div class="view-head"><h2>Settings</h2></div>
      <form id="settings-form" novalidate>
        ${sections}
        ${brokerHtml(cfg)}
        <div class="save-bar"${dirty ? '' : ' hidden'}><span>Unsaved changes</span><button type="submit" class="btn primary">Save settings</button><button type="button" class="btn quiet" data-act="discard">Discard</button></div>
      </form>
      ${prefsHtml()}
      ${dataHtml()}
      <p class="fine">The same settings as the Claude skill's config.json. Anything not shown here, such as extra holidays or your own news events, can be set in that file and imported.</p>`;
  }

  function setDirty(on) {
    dirty = on;
    const bar = root.querySelector('.save-bar');
    if (bar) bar.hidden = !on;
  }

  // ---- Saving --------------------------------------------------------------------

  function collect() {
    const form = root.querySelector('#settings-form');
    const cfg = app.cfg();
    const next = { ...user() };
    const errors = [];
    const fail = (el, errId, msg) => {
      errors.push(el);
      el.setAttribute('aria-invalid', 'true');
      const e = root.querySelector(`#${errId}`);
      if (e) e.textContent = msg;
    };
    for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
    for (const e of form.querySelectorAll('.err')) e.textContent = '';

    for (const s of SECTIONS) {
      for (const f of s.fields) {
        const el = form.elements[f.key];
        try {
          const v = parseField(f, el.value);
          if (v === undefined) delete next[f.key];
          else next[f.key] = v;
        } catch (e) { fail(el, `s-${f.key}-e`, e.message); }
      }
    }
    const pick = (k) => next[k] ?? cfg[k];
    if (pick('minScoreToTrade') > pick('goScore')) fail(form.elements.minScoreToTrade, 's-minScoreToTrade-e', 'Must not be above the score for GO');
    if (pick('spreadWarnPctOfStop') > pick('spreadBlockPctOfStop')) fail(form.elements.spreadWarnPctOfStop, 's-spreadWarnPctOfStop-e', 'Must not be above the refuse level');

    const instruments = { ...(next.instruments || {}) };
    for (const code of brokerCodes(cfg)) {
      const o = { ...(instruments[code] || {}) };
      const read = (k) => form.elements[`b-${k}-${code}`];
      const spreadEl = read('spread');
      const sp = cleanNum(spreadEl.value);
      if (sp === '') delete o.spread;
      else if (Number(sp) > 0) o.spread = Number((Number(sp) * pointSize(code, cfg)).toPrecision(6));
      else { errors.push(spreadEl); spreadEl.setAttribute('aria-invalid', 'true'); }
      for (const k of ['swapLong', 'swapShort']) {
        const el = read(k);
        const v = cleanNum(el.value);
        if (v === '') delete o[k];
        else if (Number.isFinite(Number(v))) o[k] = Number(v);
        else { errors.push(el); el.setAttribute('aria-invalid', 'true'); }
      }
      if (code === 'US30') {
        for (const f of US30_FIELDS) {
          const el = form.elements[`u-${f.key}`];
          const v = el.value.trim();
          if (v === '') { delete o[f.key]; continue; }
          try { o[f.key] = f.parse(v); } catch (e) { fail(el, `u-${f.key}-e`, e.message); }
        }
      }
      if (Object.keys(o).length) instruments[code] = o;
      else delete instruments[code];
    }
    if (Object.keys(instruments).length) next.instruments = instruments;
    else delete next.instruments;
    return { next, errors };
  }

  async function save() {
    const { next, errors } = collect();
    if (errors.length) {
      const first = errors[0];
      if (first.closest('details')) { first.closest('details').open = true; brokerOpen = true; }
      first.focus();
      app.toast(`${plural(errors.length, 'setting')} to fix before saving.`);
      return;
    }
    dirty = false;
    await app.saveConfig(next);
    render();
    app.toast('Settings saved.');
  }

  /** Keep only keys Trade Guard FX knows, from our export or the skill's config.json. */
  function cleanImported(obj) {
    const src = obj && typeof obj === 'object' && obj.config && typeof obj.config === 'object' ? obj.config : obj;
    if (!src || typeof src !== 'object' || Array.isArray(src)) throw new Error('That file holds no settings');
    const out = {};
    for (const [k, v] of Object.entries(src)) {
      if (!(k in E.DEFAULT_CONFIG)) continue;
      const def = E.DEFAULT_CONFIG[k];
      if (typeof def === 'number' && !Number.isFinite(Number(v))) continue;
      out[k] = typeof def === 'number' ? Number(v) : v;
    }
    if (!Object.keys(out).length) throw new Error('No Trade Guard FX settings in that file');
    return out;
  }

  // ---- Events --------------------------------------------------------------------

  root.addEventListener('input', (e) => {
    if (e.target.closest('#settings-form')) {
      if (e.target.hasAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid');
      setDirty(true);
    }
  });
  root.addEventListener('toggle', (e) => {
    if (e.target.matches('details.broker')) brokerOpen = e.target.open;
  }, true);
  root.addEventListener('submit', (e) => {
    if (!e.target.closest('#settings-form')) return;
    e.preventDefault();
    save();
  });

  root.addEventListener('change', async (e) => {
    const pref = e.target.dataset.pref;
    if (pref === 'autoRecheck') { await app.savePrefs({ autoRecheck: e.target.checked }); return; }
    if (pref === 'followTab') {
      if (e.target.checked) {
        const ok = await P.requestTabAccess();
        if (!ok) { e.target.checked = false; app.toast('Chrome did not allow reading tabs, so this stays off.'); return; }
        await app.savePrefs({ followTab: true });
      } else {
        await P.dropTabAccess();
        await app.savePrefs({ followTab: false });
      }
      return;
    }
    const file = e.target.closest('[data-file="settings"]');
    if (file && file.files.length) {
      try {
        const data = await P.readJsonFile(file.files[0]);
        const cfg = cleanImported(data);
        dirty = false;
        await app.saveConfig(cfg);
        render();
        app.toast(`Imported ${plural(Object.keys(cfg).length, 'setting')}.`);
      } catch (err) {
        app.toast(`Import failed: ${err.message}`);
      } finally {
        file.value = '';
      }
    }
  });

  root.addEventListener('click', async (e) => {
    const seg = e.target.closest('.seg[data-name="theme"] button');
    if (seg) {
      await app.savePrefs({ theme: seg.dataset.value });
      for (const b of seg.parentElement.querySelectorAll('button')) {
        const on = b === seg;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
      return;
    }
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'discard': dirty = false; render(); break;
      case 'export':
        P.downloadJson('trade-guard-fx-settings.json', user());
        app.toast('Settings exported.');
        break;
      case 'import': root.querySelector('[data-file="settings"]').click(); break;
      case 'clear-cache': {
        const n = await P.clearStoredCache();
        app.toast(n ? `Cleared ${plural(n, 'saved download')}. Fresh history loads on the next check.` : 'Nothing saved to clear.');
        break;
      }
      case 'reset':
        if (!resetArmed) {
          resetArmed = true;
          b.textContent = 'Reset everything in Settings?';
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => { resetArmed = false; b.textContent = 'Reset settings'; }, 4000);
        } else {
          resetArmed = false;
          clearTimeout(resetTimer);
          dirty = false;
          await app.saveConfig({});
          render();
          app.toast('Settings are back to the defaults. Your journal is untouched.');
        }
        break;
      default: break;
    }
  });

  root.addEventListener('keydown', (e) => {
    const b = e.target.closest('.seg button');
    if (!b || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const btns = [...b.parentElement.querySelectorAll('button')];
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = btns[(btns.indexOf(b) + step + btns.length) % btns.length];
    next.click();
    next.focus();
  });

  app.on('config', () => { if (!dirty) render(); });
  render();

  return {
    show() { if (!dirty) render(); },
    keys: FIELD_KEYS,
  };
}
