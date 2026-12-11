// Work out which instrument a browser tab is showing, from its URL and title.
// Pure functions with no browser APIs, so they are unit-tested in Node.
//
// detectFromTab() returns null or
//   { input, symbol, source, confidence: 'high'|'low', price? }
// where `price` is the price the page's title shows (TradingView), which for
// gold, silver, oil and US30 is closer to a broker's price than futures data is.

import { instrumentCode } from '../engine/instruments.js';

// Futures and commodity names that stand for the instruments Trade Guard FX knows.
const NAMES = {
  'GC=F': 'XAUUSD', 'SI=F': 'XAGUSD', 'CL=F': 'USOIL',
  GCW00: 'XAUUSD', SIW00: 'XAGUSD', CLW00: 'USOIL',
  GOLD: 'XAUUSD', SILVER: 'XAGUSD', 'CRUDE-OIL': 'USOIL', 'WTI-CRUDE': 'USOIL', 'CRUDE OIL': 'USOIL', 'US-OIL': 'USOIL',
};

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** A code we know, from what a site calls it. */
export function codeFrom(raw) {
  const s = safeDecode(String(raw || '')).trim().toUpperCase();
  if (!s) return null;
  if (NAMES[s]) return NAMES[s];
  return instrumentCode(s.replace(/[-_/]/g, ''));
}

const toNumber = (s) => {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function detectFromTab({ url, title } = {}) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, '');
  const path = safeDecode(u.pathname);
  const q = u.searchParams;
  const hit = (code, source, confidence = 'high', price = null) => (code ? { input: code, symbol: code, source, confidence, ...(price ? { price } : {}) } : null);

  // TradingView: ?symbol=OANDA:XAUUSD, /symbols/XAUUSD/ or /symbols/OANDA-XAUUSD/,
  // and the chart title "XAUUSD 3,791.20 ▲ +0.42% Unnamed", which also gives the price.
  if (host.endsWith('tradingview.com')) {
    const t = String(title || '').match(/^([A-Z0-9_.!]{3,24})\s+([\d,]+(?:\.\d+)?)\s/);
    const titleCode = t ? codeFrom(t[1]) : null;
    const titlePrice = t ? toNumber(t[2]) : null;
    const p = q.get('symbol') || q.get('tvwidgetsymbol');
    if (p) {
      const code = codeFrom(p.replace(/^[A-Z0-9_]+:/i, ''));
      if (code) return hit(code, 'TradingView', 'high', code === titleCode ? titlePrice : null);
    }
    const m = path.match(/\/symbols\/(?:[A-Z0-9_]+-)?([A-Z0-9]+)\/?/i);
    if (m) {
      const code = codeFrom(m[1]);
      if (code) return hit(code, 'TradingView', 'high', code === titleCode ? titlePrice : null);
    }
    return titleCode ? hit(titleCode, 'TradingView', 'low', titlePrice) : null;
  }

  // Investing.com: /currencies/eur-usd, /commodities/gold, /commodities/crude-oil, /indices/us-30
  if (host.endsWith('investing.com')) {
    const c = path.match(/\/currencies\/([a-z]{3})-([a-z]{3})(?:\/|$)/i);
    if (c) return hit(codeFrom(c[1] + c[2]), 'Investing.com');
    const m = path.match(/\/(?:commodities|indices)\/([a-z0-9-]+?)(?:-futures)?(?:\/|$)/i);
    return m ? hit(codeFrom(m[1]), 'Investing.com') : null;
  }

  // Yahoo Finance: /quote/EURUSD=X/, /quote/GC=F/, /quote/JPY=X
  if (host.endsWith('finance.yahoo.com')) {
    const m = path.match(/\/quote\/([^/]+)/i);
    return m ? hit(codeFrom(m[1]), 'Yahoo Finance') : null;
  }

  // Google Finance: /finance/quote/EUR-USD, /finance/quote/GCW00:COMEX
  if (host.endsWith('google.com') && path.startsWith('/finance/quote/')) {
    const m = path.match(/\/finance\/quote\/([A-Z0-9-]+)(?::([A-Z]+))?/i);
    return m ? hit(codeFrom(m[1]), 'Google Finance') : null;
  }

  // FXStreet: /rates-charts/eurusd, /rates-charts/xauusd
  if (host.endsWith('fxstreet.com')) {
    const m = path.match(/\/rates-charts\/([a-z]+)/i);
    return m ? hit(codeFrom(m[1]), 'FXStreet') : null;
  }

  // MetaTrader web terminals put "EURUSD, H1" in the title.
  const mt = String(title || '').match(/^([A-Z][A-Z0-9._]{2,15}),\s*(M1|M5|M15|M30|H1|H4|D1|W1|MN1?)\b/);
  if (mt) return hit(codeFrom(mt[1]), 'MetaTrader', 'low');

  // Anything else with ?symbol= in its address.
  const s = q.get('symbol');
  return s ? hit(codeFrom(s.replace(/^[A-Z0-9_]+:/i, '')), host, 'low') : null;
}
