// GENERATED COPY of engine/scan.js - edit engine/ and run `npm run sync`.
// Rank instruments by how well each lines up right now, for longs and shorts,
// without a trade plan. Uses the same score as the gate.

import { gatherContext, buildSnapshot, quickScore } from './gate.js';
import { fmtDistance, fmtPrice } from './instruments.js';
import { round } from './analysis.js';

export async function scanInstruments(client, codes, { horizon = 'intraday', config = {}, nowMs = Date.now(), onProgress } = {}) {
  const rows = [];
  let k = 0;
  for (const code of codes) {
    k++;
    try {
      const ctx = await gatherContext(client, { symbol: code, side: 'long', horizon, entry: 1, stop: 0.9 }, nowMs, config, { withCalendar: false });
      const snap = buildSnapshot(ctx);
      if (!snap.daily) throw new Error(snap.dataErrors.join('; ') || 'no data');
      const L = quickScore(snap, 1, horizon, config);
      const S = quickScore(snap, -1, horizon, config);
      const spec = snap.spec;
      rows.push({
        symbol: spec.code,
        name: spec.name,
        proxy: spec.proxy || null,
        price: snap.price,
        priceText: fmtPrice(spec, snap.price),
        changePct: snap.dayChangePct,
        dailyTrend: snap.daily.medium.label,
        m15Trend: snap.m15 ? snap.m15.trend.label : null,
        atrText: fmtDistance(spec, horizon === 'intraday' && snap.m15 ? snap.m15.atr : snap.daily.atr),
        atrPctile: snap.daily.atrPctile,
        driver: snap.driver ? `${snap.driver.label} ${snap.driver.trend.label}` : null,
        long: L ? L.score : null,
        short: S ? S.score : null,
        rsi: round(horizon === 'intraday' && snap.m15 ? snap.m15.rsi : snap.daily.rsi, 0),
        tags: snap.tags,
      });
    } catch (e) {
      rows.push({ symbol: String(code).toUpperCase(), error: e.message });
    }
    if (onProgress) onProgress(k, codes.length);
  }
  const best = (r) => Math.max(r.long ?? -1, r.short ?? -1);
  return rows.sort((a, b) => best(b) - best(a));
}
