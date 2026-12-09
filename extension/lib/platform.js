// Everything that differs between the installed extension and the local
// preview page served by tools/dev-server.mjs: storage, where requests go,
// reading the active tab, the toolbar badge and file downloads.

import { zonedEpoch, NY } from '../engine/clock.js';

export const inExtension = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);

// Preview only: ?now=2026-12-09T08:30 runs the panel's clock from that New York
// time (or give a full ISO time with an offset), so sessions, rollover and the
// weekend can be checked at any hour.
let clockOffset = 0;
if (!inExtension) {
  const at = new URLSearchParams(location.search).get('now');
  if (at) {
    let target = NaN;
    if (/(Z|[+-]\d\d:?\d\d)$/i.test(at)) target = Date.parse(at);
    else {
      const [d, t = '08:30'] = at.split('T');
      if (/^\d{4}-\d\d-\d\d$/.test(d) && /^\d\d:\d\d/.test(t)) target = zonedEpoch(d, t.slice(0, 5), NY);
    }
    if (Number.isFinite(target)) clockOffset = target - Date.now();
  }
}
export const now = () => Date.now() + clockOffset;
export const clockIsSimulated = clockOffset !== 0;

const PREFIX = 'tgfx:';

export const store = {
  async get(key, fallback) {
    if (inExtension) {
      const o = await chrome.storage.local.get(key);
      return o[key] === undefined ? fallback : o[key];
    }
    const raw = localStorage.getItem(PREFIX + key);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  },
  async set(key, value) {
    if (inExtension) return chrome.storage.local.set({ [key]: value });
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return undefined;
  },
  async keys() {
    if (inExtension) return Object.keys(await chrome.storage.local.get(null));
    return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
  },
  async remove(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    if (inExtension) return chrome.storage.local.remove(list);
    for (const k of list) localStorage.removeItem(PREFIX + k);
    return undefined;
  },
};

// Kept in storage so they survive closing the panel: the daily history built
// from two years of hourly bars (a 1 MB download, refreshed every 6 hours) and
// the week's calendar (the feed asks for gentle use).
const PERSIST = /^(fxd|ff):/;

/** Engine cache: everything in memory, the slow downloads also in storage. */
export function panelCache(memory) {
  return {
    async get(key) {
      const m = await memory.get(key);
      if (m !== undefined) return m;
      if (!PERSIST.test(key)) return undefined;
      const e = await store.get(`cache:${key}`, null);
      if (!e || e.expires < Date.now()) return undefined;
      await memory.set(key, e.value, e.expires - Date.now());
      return e.value;
    },
    async set(key, value, ttlMs) {
      await memory.set(key, value, ttlMs);
      if (PERSIST.test(key)) await store.set(`cache:${key}`, { value, expires: Date.now() + ttlMs });
    },
  };
}

export async function clearStoredCache() {
  const keys = (await store.keys()).filter((k) => k.startsWith('cache:'));
  await store.remove(keys);
  return keys.length;
}

/**
 * Where data requests go. The extension calls Yahoo and the calendar feed
 * directly (its background script sets an honest User-Agent on them). The
 * preview page cannot, so it goes through the dev server's proxy.
 */
export function dataClientOptions() {
  if (inExtension) return { isBrowser: true };
  const o = location.origin;
  return {
    isBrowser: true,
    yahooBases: [`${o}/proxy/yahoo1`, `${o}/proxy/yahoo2`],
    calendarUrl: `${o}/proxy/ff/ff_calendar_thisweek.json`,
  };
}

// ---------------------------------------------------------------------------
// The tab you are looking at
// ---------------------------------------------------------------------------

/** URL and title of the active tab, or null if Chrome does not let us see it. */
export async function readActiveTab() {
  if (!inExtension || !chrome.tabs) return null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || !tab.url) return null;
    return { url: tab.url, title: tab.title || '' };
  } catch {
    return null;
  }
}

export async function hasTabAccess() {
  if (!inExtension) return false;
  try { return await chrome.permissions.contains({ permissions: ['tabs'] }); } catch { return false; }
}

/** Must run inside a click handler: Chrome shows its own permission prompt. */
export async function requestTabAccess() {
  if (!inExtension) return false;
  try { return await chrome.permissions.request({ permissions: ['tabs'] }); } catch { return false; }
}

export async function dropTabAccess() {
  if (!inExtension) return false;
  try { return await chrome.permissions.remove({ permissions: ['tabs'] }); } catch { return false; }
}

/** Call fn when the user switches tabs or the active tab navigates. */
export function onActiveTabChange(fn) {
  if (!inExtension || !chrome.tabs) return () => {};
  const activated = () => fn();
  const updated = (id, info, tab) => { if (tab && tab.active && (info.url || info.title)) fn(); };
  chrome.tabs.onActivated.addListener(activated);
  chrome.tabs.onUpdated.addListener(updated);
  return () => {
    chrome.tabs.onActivated.removeListener(activated);
    chrome.tabs.onUpdated.removeListener(updated);
  };
}

// ---------------------------------------------------------------------------
// Toolbar badge: the latest verdict, cleared when the panel closes
// ---------------------------------------------------------------------------

const BADGE = {
  GO: { text: 'GO', color: '#17784A' },
  CAUTION: { text: 'HALF', color: '#B07A10' },
  WAIT: { text: 'WAIT', color: '#2C5F9E' },
  NO_TRADE: { text: 'NO', color: '#B4322A' },
  STOP: { text: 'STOP', color: '#8C1C15' },
};

export function setBadge(verdict) {
  if (!inExtension || !chrome.action) return;
  const b = BADGE[verdict];
  chrome.action.setBadgeText({ text: b ? b.text : '' }).catch(() => {});
  if (b) {
    chrome.action.setBadgeBackgroundColor({ color: b.color }).catch(() => {});
    if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#FFFFFF' }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function readJsonFile(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      try { resolve(JSON.parse(String(fr.result))); } catch { reject(new Error(`${file.name} is not valid JSON`)); }
    };
    fr.onerror = () => reject(new Error(`Could not read ${file.name}`));
    fr.readAsText(file);
  });
}
