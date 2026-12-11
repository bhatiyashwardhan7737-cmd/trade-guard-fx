// Formatting for the panel: money in the account currency, a true minus sign,
// prices split the way dealing screens show them, and HTML escaping for
// anything that came from a server.

export const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
export const MINUS = '−';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const isZero = (s) => Number(String(s).replace(/[^\d.]/g, '')) === 0;

export function num(x, d = 2, { min = 0 } = {}) {
  if (!isNum(x)) return '–';
  const s = Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: Math.min(min, d) });
  return x < 0 && !isZero(s) ? MINUS + s : s;
}

/** Lots as MetaTrader shows them: 0.01, 0.10, 1.00. */
export const lots = (x) => num(x, 2, { min: 2 });

const SYMBOLS = { USD: '$', EUR: '€', GBP: '£', JPY: '¥' };

/** $1,234.56, €12.30, ¥1,250, AED 450.00; negative as −$400.00. */
export function money(x, ccy = 'USD', d = 2) {
  if (!isNum(x)) return '–';
  const digits = ccy === 'JPY' ? 0 : d;
  const body = Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = x < 0 && !isZero(body) ? MINUS : '';
  return SYMBOLS[ccy] ? `${sign}${SYMBOLS[ccy]}${body}` : `${sign}${ccy} ${body}`;
}

/** Signed money for P&L: +$12.40 / −$8.00 */
export function moneySigned(x, ccy = 'USD', d = 2) {
  if (!isNum(x)) return '–';
  const s = money(x, ccy, d);
  return x > 0 && !isZero(s) ? `+${s}` : s;
}

export function pct(x, d = 2) {
  if (!isNum(x)) return '–';
  const s = Math.abs(x).toFixed(d);
  if (Number(s) === 0) return `${s}%`;
  return `${x > 0 ? '+' : MINUS}${s}%`;
}

export function signedR(x, d = 1) {
  if (!isNum(x)) return '';
  const s = Math.abs(x).toFixed(d);
  if (Number(s) === 0) return `${s}R`;
  return `${x > 0 ? '+' : MINUS}${s}R`;
}

/** The engine writes "-$2.00" and "(-0.4%)" for terminals; use a true minus. */
export function tidy(text) {
  return String(text ?? '').replace(/(^|[\s(])-(?=[$€£¥]|\d)/g, `$1${MINUS}`);
}

/**
 * A price the way dealing screens print it: the "big figure" in plain type,
 * the two digits that move pip by pip in bold, a fractional pip raised small.
 * EURUSD 1.08720 -> 1.08 | 72 | 0; USDJPY 160.723 -> 160. | 72 | 3. Returns HTML.
 */
export function dealerPrice(spec, price) {
  if (!isNum(price)) return '–';
  const digits = spec.digits ?? 5;
  const text = price.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const pipDecimals = Math.max(0, Math.round(-Math.log10(spec.pip || 10 ** -digits)));
  const tail = Math.min(Math.max(0, digits - pipDecimals), 1);
  const cut = text.length - tail;
  let j = cut;
  let seen = 0;
  while (j > 0 && seen < 2) {
    j--;
    if (/\d/.test(text[j])) seen++;
  }
  const pipette = text.slice(cut);
  return `<span class="dp"><span class="sr-only">${esc(text)}</span><span class="dp-big" aria-hidden="true">${esc(text.slice(0, j))}</span><span class="dp-pips" aria-hidden="true">${esc(text.slice(j, cut))}</span>${pipette ? `<span class="dp-pt" aria-hidden="true">${esc(pipette)}</span>` : ''}</span>`;
}

/** What one "move" means for an instrument: a pip for currencies, a point for an index, $1 for gold, 10 cents otherwise. */
export function moveUnit(spec) {
  if (spec.kind === 'fx') return { size: spec.pip, label: 'pip' };
  if (spec.kind === 'index') return { size: 1, label: 'point' };
  if (spec.code === 'XAUUSD') return { size: 1, label: '$1 move' };
  return { size: 0.1, label: '10-cent move' };
}

/** A signed price distance in pips (currencies), points (an index) or dollars, for compact columns. */
export function distance(spec, d) {
  if (!isNum(d)) return '';
  const sign = d > 0 ? '+' : d < 0 ? MINUS : '';
  const a = Math.abs(d);
  if (spec.kind === 'fx') {
    const p = a / spec.pip;
    return `${sign}${p >= 100 ? Math.round(p) : p.toFixed(1)}`;
  }
  if (spec.kind === 'index') return `${sign}${a >= 10 ? Math.round(a).toLocaleString('en-US') : a.toFixed(1)}`;
  return `${sign}${a.toFixed(a >= 100 ? 0 : 2)}`;
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-09" -> "Wed 9 Dec" (add the year when it is not `thisYear`). */
export function day(dateStr, thisYear) {
  if (!dateStr) return '–';
  const [y, m, d] = dateStr.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WD[wd]} ${d} ${MO[m - 1]}${thisYear && y !== Number(thisYear) ? ` ${y}` : ''}`;
}

/** "2026-12-08" -> "8 Dec 2026" */
export function dateLong(dateStr) {
  if (!dateStr) return '–';
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${MO[m - 1]} ${y}`;
}

/**
 * What people type around numbers, cleaned to a plain decimal string:
 * "3,794.50" -> "3794.50" (thousands), "1,0870" -> "1.0870" (decimal comma),
 * currency signs and spaces dropped.
 */
export function cleanNum(v) {
  const s = String(v ?? '').trim().replace(/[\s$€£¥]/g, '').replace(/^−/, '-');
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return s.replace(/,/g, '');
  if (/^-?\d+,\d+$/.test(s)) return s.replace(',', '.');
  return s.replace(/,/g, '');
}

/** Journal ids in the same shape as the CLI's: base-36 time + 4 hex digits. */
export function newTradeId() {
  const b = new Uint8Array(2);
  crypto.getRandomValues(b);
  return `${Date.now().toString(36)}${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** 1st, 2nd, 63rd, 11th */
export const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

/** Sentence-case the first letter. */
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function plural(n, word, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}
