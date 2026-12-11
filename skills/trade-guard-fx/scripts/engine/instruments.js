// GENERATED COPY of engine/instruments.js - edit engine/ and run `npm run sync`.
// The instruments Trade Guard FX knows, with contract specs that match common
// MetaTrader 5 retail defaults. Brokers differ, so every field can be
// overridden per instrument in the config:
//   { "instruments": { "XAUUSD": { "contractSize": 100, "spread": 0.25, "swapLong": -52.1 } } }
//
// Prices come from Yahoo Finance. Spot gold, silver, oil and US30 are not available
// there, so those use the front-month futures as a proxy (see `proxy`): trends,
// volatility and momentum carry over, but the price level differs from your
// broker's by a "basis" of a few dollars. Give your platform's current price
// (plan.brokerPrice) and the levels are shifted into your broker's terms.

export const SPECS_AS_OF = '2026-12-11';

// Retail leverage caps under ESMA/FCA rules (2018 product intervention, now in
// national rules). Brokers outside Europe often allow far more; set yours.
export const LEVERAGE_DEFAULTS = { fxMajor: 30, fxMinor: 20, gold: 20, index: 20, commodity: 10 };

// Approximate central bank policy rates (% a year). Used only to estimate swap
// when you have not entered your broker's swap rates. USD from the FOMC
// "previous" value in the ForexFactory feed on 8 Dec 2026; EUR (deposit rate),
// GBP and JPY from an August 2026 Bloomberg table. Metals use a small lease
// rate; oil has no rate (its swap follows the futures curve).
export const POLICY_RATES = { USD: 4.0, EUR: 2.0, GBP: 3.75, JPY: 1.0, XAU: 0.5, XAG: 0.5, WTI: 0 };
export const RATES_AS_OF = '2026-12-08';

const MAJORS = new Set(['USD', 'EUR', 'JPY', 'GBP', 'CAD', 'CHF']);

export const INSTRUMENTS = {
  XAUUSD: {
    code: 'XAUUSD', name: 'Gold', kind: 'metal', base: 'XAU', quote: 'USD',
    yahoo: 'GC=F', proxy: 'COMEX gold futures (front month)',
    contractSize: 100, unit: 'oz', digits: 2, pip: 0.1, spread: 0.3, leverageClass: 'gold', tripleSwapDay: 3,
    dailyBreak: true, driver: { symbol: 'DXY', sign: -1 },
    aliases: ['GOLD', 'XAU', 'XAUUSD', 'GC', 'GC1', 'GCF'],
  },
  XAGUSD: {
    code: 'XAGUSD', name: 'Silver', kind: 'metal', base: 'XAG', quote: 'USD',
    yahoo: 'SI=F', proxy: 'COMEX silver futures (front month)',
    contractSize: 5000, unit: 'oz', digits: 3, pip: 0.01, spread: 0.03, leverageClass: 'commodity', tripleSwapDay: 3,
    dailyBreak: true, driver: { symbol: 'DXY', sign: -1 },
    aliases: ['SILVER', 'XAG', 'XAGUSD', 'SI', 'SI1', 'SIF'],
  },
  USOIL: {
    code: 'USOIL', name: 'US crude oil (WTI)', kind: 'energy', base: 'WTI', quote: 'USD',
    yahoo: 'CL=F', proxy: 'NYMEX WTI crude futures (front month)',
    contractSize: 1000, unit: 'barrels', digits: 2, pip: 0.01, spread: 0.04, leverageClass: 'commodity', tripleSwapDay: 5,
    dailyBreak: true, driver: null,
    aliases: ['USOIL', 'WTI', 'XTIUSD', 'WTIUSD', 'USOUSD', 'WTICOUSD', 'CL', 'CL1', 'CLF', 'OIL', 'CRUDE', 'CRUDEOIL', 'USCRUDE', 'OILUS', 'SPOTCRUDE'],
  },
  EURUSD: {
    code: 'EURUSD', name: 'Euro / US dollar', kind: 'fx', base: 'EUR', quote: 'USD',
    yahoo: 'EURUSD=X', contractSize: 100000, unit: 'EUR', digits: 5, pip: 0.0001, spread: 0.00012, leverageClass: 'fxMajor', tripleSwapDay: 3,
    driver: { symbol: 'DXY', sign: -1 },
    aliases: ['EURUSD', 'EURUSDX', 'FIBER'],
  },
  GBPUSD: {
    code: 'GBPUSD', name: 'British pound / US dollar', kind: 'fx', base: 'GBP', quote: 'USD',
    yahoo: 'GBPUSD=X', contractSize: 100000, unit: 'GBP', digits: 5, pip: 0.0001, spread: 0.00015, leverageClass: 'fxMajor', tripleSwapDay: 3,
    driver: { symbol: 'DXY', sign: -1 },
    aliases: ['GBPUSD', 'GBPUSDX', 'CABLE'],
  },
  USDJPY: {
    code: 'USDJPY', name: 'US dollar / Japanese yen', kind: 'fx', base: 'USD', quote: 'JPY',
    yahoo: 'JPY=X', contractSize: 100000, unit: 'USD', digits: 3, pip: 0.01, spread: 0.014, leverageClass: 'fxMajor', tripleSwapDay: 3,
    driver: { symbol: 'DXY', sign: 1 },
    aliases: ['USDJPY', 'JPYX', 'USDJPYX'],
  },
  GBPJPY: {
    code: 'GBPJPY', name: 'British pound / Japanese yen', kind: 'fx', base: 'GBP', quote: 'JPY',
    yahoo: 'GBPJPY=X', contractSize: 100000, unit: 'GBP', digits: 3, pip: 0.01, spread: 0.03, leverageClass: 'fxMajor', tripleSwapDay: 3,
    // No dollar in this pair: the yen's direction (USDJPY's trend) stands in.
    driver: { symbol: 'USDJPY', sign: 1 },
    aliases: ['GBPJPY', 'GBPJPYX', 'GEPPY', 'GUPPY'],
  },
  US30: {
    // Brokers differ more on index CFDs than on anything else here, so treat every
    // number as a starting point. Contract size, smallest trade, tick and triple-swap
    // day are from IC Markets' index product sheet (Nov 2026). The spread is an
    // estimate for a standard account: IC Markets shows 1.4 points on average
    // (ic.com, December 2026). `hours` are New York time.
    code: 'US30', name: 'Wall Street 30 (Dow Jones)', kind: 'index', base: 'US30', quote: 'USD',
    yahoo: 'YM=F', proxy: 'CBOT E-mini Dow futures (front month)',
    contractSize: 1, unit: 'index', digits: 2, pip: 1, spread: 2.5, leverageClass: 'index', tripleSwapDay: 5,
    minLot: 0.1, lotStep: 0.1, hours: '18:00-17:00', dailyBreak: true,
    // No dollar driver: in the replay it moved the average by under 0.1R, and not always up.
    driver: null,
    aliases: ['US30', 'DJ30', 'DJI30', 'WS30', 'USA30', 'WALLSTREET', 'WALLSTREET30', 'DOW', 'DOW30', 'DOWJONES', 'DOWJONES30', 'DJI', 'DJIA', 'YM', 'YM1', 'YMF', 'MYM', 'USA30IDXUSD'],
  },
};

export const DEFAULT_WATCHLIST = ['XAUUSD', 'XAGUSD', 'USOIL', 'EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'US30'];

/** Market references used by the brief and the score (not tradable here). */
export const MARKET_SYMBOLS = {
  DXY: { code: 'DXY', name: 'US dollar index', yahoo: 'DX-Y.NYB' },
  US10Y: { code: 'US10Y', name: 'US 10-year yield', yahoo: '^TNX' },
  VIX: { code: 'VIX', name: 'VIX (S&P 500 volatility)', yahoo: '^VIX' },
};

const CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'SEK', 'NOK', 'DKK', 'SGD', 'HKD', 'ZAR', 'MXN', 'PLN', 'TRY', 'CNH', 'HUF', 'CZK']);

/** Letters and digits only, upper case. */
const squash = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const ALIAS = new Map();
for (const spec of Object.values(INSTRUMENTS)) for (const a of spec.aliases) ALIAS.set(a, spec.code);

/** A plain currency pair we have no preset for, with generic defaults. */
function genericPair(base, quote) {
  const jpy = quote === 'JPY';
  return {
    code: base + quote, name: `${base} / ${quote}`, kind: 'fx', base, quote,
    yahoo: base === 'USD' ? `${quote}=X` : `${base}${quote}=X`,
    contractSize: 100000, unit: base, digits: jpy ? 3 : 5, pip: jpy ? 0.01 : 0.0001, spread: (jpy ? 0.01 : 0.0001) * 2,
    leverageClass: MAJORS.has(base) && MAJORS.has(quote) ? 'fxMajor' : 'fxMinor', tripleSwapDay: 3,
    driver: base === 'USD' ? { symbol: 'DXY', sign: 1 } : quote === 'USD' ? { symbol: 'DXY', sign: -1 } : null,
    aliases: [], generic: true,
  };
}

/**
 * What the user typed (XAUUSD, GOLD, OANDA:XAU_USD, EURUSD.pro, eur/usd, JPY=X)
 * to an instrument code, or null. Broker suffixes (EURUSDm, XAUUSD.r) are dropped.
 */
export function instrumentCode(input) {
  let s = String(input || '').trim().toUpperCase();
  if (!s) return null;
  s = s.replace(/^[A-Z0-9_]+:/, ''); // TradingView / OANDA prefixes like OANDA:, FX_IDC:
  const sq = squash(s);
  if (ALIAS.has(sq)) return ALIAS.get(sq);
  // Known code followed by a short broker suffix: EURUSDM, XAUUSDPRO, USOILCASH, GOLDM.
  for (const [alias, code] of ALIAS) {
    if (alias.length >= 4 && sq.startsWith(alias) && sq.length - alias.length <= 4) return code;
  }
  // Any other pair of currencies: AUDUSD, EURGBP, USDCHF=X.
  const m = sq.replace(/X$/, '').match(/^([A-Z]{3})([A-Z]{3})/);
  if (m && CURRENCIES.has(m[1]) && CURRENCIES.has(m[2]) && m[1] !== m[2]) return m[1] + m[2];
  const usd = sq.match(/^([A-Z]{3})X$/); // Yahoo's JPY=X style
  if (usd && CURRENCIES.has(usd[1])) return `USD${usd[1]}`;
  return null;
}

/**
 * Full spec for an instrument, with the user's overrides applied and leverage
 * resolved. Throws a readable error for unknown symbols.
 */
export function resolveInstrument(input, config = {}) {
  const code = instrumentCode(input);
  if (!code) throw new Error(`Unknown instrument "${input}". Use XAUUSD, XAGUSD, USOIL, US30, EURUSD, GBPUSD, USDJPY, GBPJPY or another currency pair like AUDUSD.`);
  const base = INSTRUMENTS[code] || genericPair(code.slice(0, 3), code.slice(3, 6));
  const over = (config.instruments && config.instruments[code]) || {};
  const spec = { ...base, ...over, code };
  // Another data source than the built-in one: do not describe it as the built-in one.
  if (over.yahoo && over.yahoo !== base.yahoo && over.proxy === undefined && base.proxy) spec.proxy = `Yahoo Finance ${over.yahoo}`;
  // What to call those prices in a line of text.
  spec.feed = spec.proxy ? (/futures/i.test(spec.proxy) ? 'futures' : 'data feed') : null;
  spec.leverage = leverageFor(spec, config.leverage);
  spec.minLot = Number(over.minLot ?? config.minLot ?? base.minLot ?? 0.01);
  spec.lotStep = Number(over.lotStep ?? config.lotStep ?? base.lotStep ?? 0.01);
  spec.maxLots = Number(over.maxLots ?? 100);
  spec.input = input;
  return spec;
}

/** config.leverage may be a number (all), or { fxMajor, fxMinor, gold, commodity }, or { XAUUSD: 100 }. */
export function leverageFor(spec, lev) {
  if (spec.leverage && !lev) return spec.leverage;
  if (typeof lev === 'number' && lev > 0) return lev;
  if (lev && typeof lev === 'object') {
    if (lev[spec.code] > 0) return lev[spec.code];
    if (lev[spec.leverageClass] > 0) return lev[spec.leverageClass];
  }
  return LEVERAGE_DEFAULTS[spec.leverageClass] || 10;
}

/** Decimal places to show for a price of this instrument. */
export function priceDigits(spec) {
  return spec.digits ?? 5;
}

/** A price distance in the units traders use: pips for currencies, points for an index, dollars otherwise. */
export function fmtDistance(spec, d) {
  if (d == null || Number.isNaN(d)) return '-';
  const a = Math.abs(d);
  if (spec.kind === 'fx') {
    const pips = a / spec.pip;
    return `${pips >= 100 ? Math.round(pips) : Math.round(pips * 10) / 10} pips`;
  }
  if (spec.kind === 'index') return `${a >= 100 ? Math.round(a).toLocaleString('en-US') : Math.round(a * 10) / 10} points`;
  return `$${a.toFixed(spec.digits >= 3 ? 3 : 2)}`;
}

/** Price formatted with the instrument's decimals. */
export function fmtPrice(spec, p) {
  if (p == null || Number.isNaN(p)) return '-';
  return Number(p).toLocaleString('en-US', { minimumFractionDigits: priceDigits(spec), maximumFractionDigits: priceDigits(spec) });
}

/**
 * Currency exposure of a position, for correlation checks.
 * Long EURUSD = +EUR, -USD. Long XAUUSD = +XAU, -USD. Long USOIL = +WTI, -USD.
 * An index is a bet on shares, not on the dollar it is priced in: long US30 = +US30.
 */
export function exposures(spec, side) {
  const dir = side === 'short' ? -1 : 1;
  if (spec.kind === 'index') return { [spec.base]: dir };
  return { [spec.base]: dir, [spec.quote]: -dir };
}
