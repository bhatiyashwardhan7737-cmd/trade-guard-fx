// GENERATED COPY of engine/indicators.js - edit engine/ and run `npm run sync`.
// Technical indicators. Every function returns an array aligned with its input,
// with NaN where there is not enough data yet. Wilder smoothing is used for
// RSI, ATR and ADX, matching TradingView / Kite / most charting platforms.

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

export function last(arr, offset = 0) {
  return arr.length > offset ? arr[arr.length - 1 - offset] : NaN;
}

export function sma(values, n) {
  const out = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(values, n) {
  const out = new Array(values.length).fill(NaN);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = 0;
  for (let i = 0; i < n; i++) prev += values[i];
  prev /= n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's smoothing (RMA), seeded with a simple average. */
export function rma(values, n) {
  const out = new Array(values.length).fill(NaN);
  if (values.length < n) return out;
  let prev = 0;
  for (let i = 0; i < n; i++) prev += values[i];
  prev /= n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = (prev * (n - 1) + values[i]) / n;
    out[i] = prev;
  }
  return out;
}

export function rsi(close, n = 14) {
  const out = new Array(close.length).fill(NaN);
  if (close.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const ch = close[i] - close[i - 1];
    if (ch > 0) gain += ch; else loss -= ch;
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < close.length; i++) {
    const ch = close[i] - close[i - 1];
    gain = (gain * (n - 1) + Math.max(ch, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-ch, 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function trueRange(high, low, close) {
  return high.map((h, i) => (i === 0
    ? h - low[i]
    : Math.max(h - low[i], Math.abs(h - close[i - 1]), Math.abs(low[i] - close[i - 1]))));
}

export function atr(high, low, close, n = 14) {
  return rma(trueRange(high, low, close), n);
}

export function adx(high, low, close, n = 14) {
  const len = high.length;
  const plusDM = new Array(len).fill(0);
  const minusDM = new Array(len).fill(0);
  for (let i = 1; i < len; i++) {
    const up = high[i] - high[i - 1];
    const down = low[i - 1] - low[i];
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const tr = trueRange(high, low, close);
  const sTR = rma(tr.slice(1), n);
  const sPlus = rma(plusDM.slice(1), n);
  const sMinus = rma(minusDM.slice(1), n);
  const plusDI = new Array(len).fill(NaN);
  const minusDI = new Array(len).fill(NaN);
  const dx = [];
  for (let j = 0; j < sTR.length; j++) {
    if (!isNum(sTR[j]) || sTR[j] === 0) { dx.push(NaN); continue; }
    const p = (100 * sPlus[j]) / sTR[j];
    const m = (100 * sMinus[j]) / sTR[j];
    plusDI[j + 1] = p;
    minusDI[j + 1] = m;
    dx.push(p + m === 0 ? 0 : (100 * Math.abs(p - m)) / (p + m));
  }
  const firstValid = dx.findIndex(isNum);
  const adxOut = new Array(len).fill(NaN);
  if (firstValid >= 0) {
    const sm = rma(dx.slice(firstValid), n);
    for (let j = 0; j < sm.length; j++) adxOut[j + firstValid + 1] = sm[j];
  }
  return { adx: adxOut, plusDI, minusDI };
}

export function macd(close, fast = 12, slow = 26, signal = 9) {
  const ef = ema(close, fast);
  const es = ema(close, slow);
  const line = close.map((_, i) => ef[i] - es[i]);
  const firstValid = line.findIndex(isNum);
  const sig = new Array(close.length).fill(NaN);
  if (firstValid >= 0) {
    const s = ema(line.slice(firstValid), signal);
    for (let i = 0; i < s.length; i++) sig[i + firstValid] = s[i];
  }
  const hist = line.map((v, i) => v - sig[i]);
  return { macd: line, signal: sig, hist };
}

export function bollinger(close, n = 20, mult = 2) {
  const mid = sma(close, n);
  const upper = new Array(close.length).fill(NaN);
  const lower = new Array(close.length).fill(NaN);
  const width = new Array(close.length).fill(NaN);
  for (let i = n - 1; i < close.length; i++) {
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (close[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
    width[i] = mid[i] ? ((upper[i] - lower[i]) / mid[i]) * 100 : NaN;
  }
  return { mid, upper, lower, width };
}

/** Supertrend. dir = 1 (up) or -1 (down). */
export function supertrend(high, low, close, n = 10, mult = 3) {
  const a = atr(high, low, close, n);
  const len = close.length;
  const line = new Array(len).fill(NaN);
  const dir = new Array(len).fill(0);
  let fu = NaN;
  let fl = NaN;
  for (let i = 0; i < len; i++) {
    if (!isNum(a[i])) continue;
    const hl2 = (high[i] + low[i]) / 2;
    const bu = hl2 + mult * a[i];
    const bl = hl2 - mult * a[i];
    const prevClose = i > 0 ? close[i - 1] : close[i];
    fu = !isNum(fu) || bu < fu || prevClose > fu ? bu : fu;
    fl = !isNum(fl) || bl > fl || prevClose < fl ? bl : fl;
    let d;
    if (dir[i - 1] === 0 || dir[i - 1] === undefined) d = close[i] >= hl2 ? 1 : -1;
    else if (dir[i - 1] === 1) d = close[i] < fl ? -1 : 1;
    else d = close[i] > fu ? 1 : -1;
    dir[i] = d;
    line[i] = d === 1 ? fl : fu;
  }
  return { line, dir };
}

/** Session VWAP that resets each trading day. `days` gives each bar's date. */
export function vwapSession(high, low, close, volume, days) {
  const out = new Array(close.length).fill(NaN);
  let pv = 0;
  let vol = 0;
  let day = null;
  for (let i = 0; i < close.length; i++) {
    if (days[i] !== day) { pv = 0; vol = 0; day = days[i]; }
    const tp = (high[i] + low[i] + close[i]) / 3;
    pv += tp * (volume[i] || 0);
    vol += volume[i] || 0;
    out[i] = vol > 0 ? pv / vol : NaN;
  }
  return out;
}

export function highest(values, n, end = values.length - 1) {
  let m = -Infinity;
  for (let i = Math.max(0, end - n + 1); i <= end; i++) if (values[i] > m) m = values[i];
  return m;
}

export function lowest(values, n, end = values.length - 1) {
  let m = Infinity;
  for (let i = Math.max(0, end - n + 1); i <= end; i++) if (values[i] < m) m = values[i];
  return m;
}

export function pctChange(a, b) {
  return b ? ((a - b) / b) * 100 : NaN;
}

/** Classic floor pivots plus the Central Pivot Range from one session's H/L/C. */
export function pivots(h, l, c) {
  const P = (h + l + c) / 3;
  let BC = (h + l) / 2;
  let TC = 2 * P - BC;
  if (TC < BC) [TC, BC] = [BC, TC];
  return {
    P,
    R1: 2 * P - l,
    S1: 2 * P - h,
    R2: P + (h - l),
    S2: P - (h - l),
    R3: h + 2 * (P - l),
    S3: l - 2 * (h - P),
    TC,
    BC,
    cprWidthPct: P ? ((TC - BC) / P) * 100 : NaN,
  };
}

/** Fractal swing highs/lows: a bar higher (lower) than `k` bars on each side. */
export function swingPoints(high, low, k = 2) {
  const highs = [];
  const lows = [];
  for (let i = k; i < high.length - k; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= k; j++) {
      if (!(high[i] > high[i - j] && high[i] >= high[i + j])) isH = false;
      if (!(low[i] < low[i - j] && low[i] <= low[i + j])) isL = false;
    }
    if (isH) highs.push({ i, price: high[i] });
    if (isL) lows.push({ i, price: low[i] });
  }
  return { highs, lows };
}
