// GENERATED COPY of engine/scan.js - edit engine/ and run `npm run sync`.
// Rank instruments by how well each lines up right now, for longs and shorts,
// without a trade plan. Uses the same score as the gate, and names the rule that
// would hold a trade back whatever its score.

import { gatherContext, buildSnapshot, quickScore, againstTrend } from './gate.js';
import { resolveConfig } from './config.js';
import { fmtDistance, fmtPrice } from './instruments.js';
import { round } from './analysis.js';

/** The limit the gate would put on a trade in this direction now, or null. */
export function limitFor(snap, dir, horizon, cfg) {
  const a = againstTrend(snap, dir, horizon);
  if (a && a.driver) return { verdict: 'NO_TRADE', why: `against the ${a.which} trend and the ${a.driver.name}` };
  const m = horizon === 'intraday' ? snap.m15 : null;
  if (m && m.atr > 0 && (dir * (snap.price - m.ema21)) / m.atr >= cfg.stretchWaitAtr) return { verdict: 'WAIT', why: 'stretched on the 15-minute chart' };
  return a ? { verdict: 'CAUTION', why: `against the ${a.which} trend` } : null;
}

export async function scanInstruments(client, codes, { horizon = 'intraday', config = {}, nowMs = Date.now(), onProgress } = {}) {
  const rows = [];
  const cfg = resolveConfig(config);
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
        longLimit: limitFor(snap, 1, horizon, cfg),
        shortLimit: limitFor(snap, -1, horizon, cfg),
        rsi: round(horizon === 'intraday' && snap.m15 ? snap.m15.rsi : snap.daily.rsi, 0),
        tags: snap.tags,
      });
    } catch (e) {
      rows.push({ symbol: String(code).toUpperCase(), error: e.message });
    }
    if (onProgress) onProgress(k, codes.length);
  }
  // A side the gate would refuse does not lift a market up the list.
  const side = (score, limit) => (limit && limit.verdict === 'NO_TRADE' ? -1 : score ?? -1);
  const best = (r) => Math.max(side(r.long, r.longLimit), side(r.short, r.shortLimit));
  return rows.sort((a, b) => best(b) - best(a));
}
