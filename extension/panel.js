// Trade Guard FX side panel: the app shell. Holds settings, journal and
// preferences, runs the clock and the tabs, and shares one data client
// (one request queue, one cache) between the views.

import * as E from './engine/index.js';
import * as P from './lib/platform.js';
import { initCheck } from './views/check.js';
import { initMarket } from './views/market.js';
import { initJournal } from './views/journal.js';
import { initSettings } from './views/settings.js';
import { esc, tidy } from './lib/format.js';

const DEFAULT_PREFS = { theme: 'system', autoRecheck: true, followTab: false };

const listeners = new Map();

const app = {
  E,
  P,
  now: P.now,
  state: { config: {}, journal: [], prefs: { ...DEFAULT_PREFS } },
  client: E.createDataClient({ ...P.dataClientOptions(), cache: P.panelCache(E.memoryCache()), minIntervalMs: 650 }),
  views: {},

  cfg() { return E.resolveConfig(this.state.config); },
  tz() { return E.userZone(this.cfg()); },
  breaker() { return E.circuitBreaker(this.state.journal, this.cfg(), this.now()); },
  /** Whether the currency market as a whole is open (weekend, holidays, rollover). */
  session() { return E.marketState(this.now(), {}, this.cfg().extraHolidays); },
  /** What to do with each open trade around high-impact news, by trade id. Filled by watchNews(). */
  managed: new Map(),

  async saveConfig(config) {
    this.state.config = config;
    await P.store.set('config', config);
    this.emit('config');
  },
  async saveJournal(journal) {
    this.state.journal = journal;
    await P.store.set('journal', journal);
    this.emit('journal');
  },
  async savePrefs(patch) {
    this.state.prefs = { ...this.state.prefs, ...patch };
    await P.store.set('prefs', this.state.prefs);
    applyTheme();
    this.emit('prefs');
  },

  on(evt, fn) {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt).add(fn);
  },
  emit(evt) {
    for (const fn of listeners.get(evt) || []) {
      try { fn(); } catch (e) { console.error(e); }
    }
  },

  toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.hidden = true; }, 3200);
  },
  announce(msg) {
    const a = document.getElementById('announce');
    a.textContent = '';
    requestAnimationFrame(() => { a.textContent = msg; });
  },
  setLamp(verdict) {
    if (verdict) document.body.dataset.verdict = verdict;
    else delete document.body.dataset.verdict;
  },
  show(name) { selectTab(name, true); },
};

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function applyTheme() {
  const t = app.state.prefs.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

// ---------------------------------------------------------------------------
// Clock: your time, the session, and New York time (the trading day rolls at
// 17:00 New York), refreshed every 10 seconds
// ---------------------------------------------------------------------------

const PHASE_SHORT = {
  asia: 'Asian session',
  london: 'London session',
  overlap: 'London and New York',
  newyork: 'New York session',
  late: 'Late New York',
};

function sessionShort(ms) {
  switch (ms.state) {
    case 'open':
      if (ms.minutesToWeekClose != null && ms.minutesToWeekClose <= 90) return { text: `Closes in ${ms.minutesToWeekClose} min`, tone: 'pre' };
      return { text: PHASE_SHORT[ms.phase] || 'Open', tone: ms.phase === 'overlap' || ms.phase === 'london' || ms.phase === 'newyork' ? 'open' : 'quiet' };
    case 'rollover': return { text: 'Rollover', tone: 'pre' };
    case 'weekend': return { text: 'Weekend', tone: 'off' };
    case 'holiday': return { text: 'Holiday', tone: 'off' };
    default: return { text: 'Closed', tone: 'off' };
  }
}

function tick() {
  const nowMs = app.now();
  const tz = app.tz();
  const z = E.zoned(nowMs, tz);
  const ny = E.zoned(nowMs, E.NY);
  const ms = app.session();
  const s = sessionShort(ms);
  const sess = document.getElementById('sess');
  sess.textContent = s.text;
  sess.dataset.tone = s.tone;
  const clock = document.getElementById('clock');
  clock.textContent = z.time;
  clock.dateTime = new Date(nowMs).toISOString();
  document.getElementById('tz').textContent = E.zoneLabel(tz, nowMs);
  document.getElementById('clock-box').title = `${ms.label}. New York ${ny.time}; the trading day rolls over at 17:00 New York.${P.clockIsSimulated ? ' Simulated clock (preview only).' : ''}`;
}

// ---------------------------------------------------------------------------
// Open trades around high-impact news. A check only covers new trades; this says
// when to close the one you already have. It shows on every tab, and only while
// the panel is open. It never closes anything.
// ---------------------------------------------------------------------------

const CALENDAR_RETRY_MS = 10 * 60000;
let calendar = null;
let calendarTriedAt = -Infinity;
let saidAlert = '';

async function watchNews() {
  const open = app.state.journal.filter(E.isOpen);
  if (open.length && (calendar || Date.now() - calendarTriedAt > CALENDAR_RETRY_MS)) {
    calendarTriedAt = Date.now();
    // Without the feed the built-in dates (central banks, jobs, oil stocks) still count.
    try { calendar = await app.client.calendar(); } catch { calendar = null; }
  }
  const was = JSON.stringify([...app.managed.values()].map((m) => m.title));
  app.managed = new Map();
  for (const t of open) {
    try { app.managed.set(t.id, E.manageTrade({ trade: { ...t, kind: 'trade' }, calendar, config: app.state.config, nowMs: app.now() })); } catch { /* a market this version does not know */ }
  }
  const acts = [...app.managed.values()].filter((m) => m.status === 'ACT').sort((a, b) => a.deadline.at - b.deadline.at);
  const strip = document.getElementById('news-strip');
  strip.innerHTML = acts.map((m) => `<div class="strip red"><b>${esc(tidy(m.title))}.</b> ${esc(tidy(m.text))}. ${esc(tidy(m.detail))} ${esc(tidy(m.notes[0] || ''))}</div>`).join('');
  const say = acts.map((m) => `${m.title}. ${m.text}.`).join(' ');
  if (say && say !== saidAlert) app.announce(say);
  saidAlert = say;
  if (JSON.stringify([...app.managed.values()].map((m) => m.title)) !== was) app.emit('managed');
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

const TABS = ['check', 'market', 'journal', 'settings'];

function selectTab(name, focus = false) {
  for (const t of TABS) {
    const btn = document.getElementById(`tab-${t}`);
    const view = document.getElementById(`view-${t}`);
    const on = t === name;
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
    view.hidden = !on;
    if (on && focus) btn.focus();
  }
  window.scrollTo(0, 0);
  const v = app.views[name];
  if (v && v.show) v.show();
}

function wireTabs() {
  const list = document.querySelector('.tabs');
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[role="tab"]');
    if (b) selectTab(b.id.replace('tab-', ''));
  });
  list.addEventListener('keydown', (e) => {
    const i = TABS.findIndex((t) => document.getElementById(`tab-${t}`).getAttribute('aria-selected') === 'true');
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
    if (e.key === 'ArrowLeft') j = (i - 1 + TABS.length) % TABS.length;
    if (e.key === 'Home') j = 0;
    if (e.key === 'End') j = TABS.length - 1;
    if (j != null) { e.preventDefault(); selectTab(TABS[j], true); }
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function start() {
  const [config, journal, prefs] = await Promise.all([
    P.store.get('config', {}),
    P.store.get('journal', []),
    P.store.get('prefs', {}),
  ]);
  app.state.config = config && typeof config === 'object' ? config : {};
  app.state.journal = Array.isArray(journal) ? journal : [];
  app.state.prefs = { ...DEFAULT_PREFS, ...(prefs || {}) };
  applyTheme();

  tick();
  setInterval(tick, 10000);
  wireTabs();

  app.views.check = initCheck(app);
  app.views.market = initMarket(app);
  app.views.journal = initJournal(app);
  app.views.settings = initSettings(app);
  app.on('config', tick);
  app.on('config', watchNews);
  app.on('journal', watchNews);
  watchNews();
  setInterval(watchNews, 30000);

  // Another copy of the panel (another window) changed the data.
  if (P.inExtension) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.journal) { app.state.journal = changes.journal.newValue || []; app.emit('journal'); }
      if (changes.config) { app.state.config = changes.config.newValue || {}; app.emit('config'); }
    });
  }
  // A verdict on the toolbar icon goes stale once the panel is gone.
  window.addEventListener('pagehide', () => P.setBadge(null));

  const first = new URLSearchParams(location.search).get('tab');
  selectTab(TABS.includes(first) ? first : 'check');
}

start().catch((e) => {
  console.error(e);
  const s = document.getElementById('check-status');
  s.dataset.tone = 'error';
  s.textContent = `Trade Guard FX could not start: ${e.message}`;
});
