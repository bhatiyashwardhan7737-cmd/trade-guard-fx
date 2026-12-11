// GENERATED COPY of engine/track-record.js - edit engine/ and run `npm run sync`.
// What the check's own verdicts did on prices set aside for the final test. It is
// shown with every verdict, the win rate next to the average result, so that
// nobody has to guess what a GO is worth.
//
// `day` comes from scripts/replay.mjs --locked, opened once on 11 December 2026:
// day trades on all eight markets, entered between 08:00 London and 13:00 New
// York, after spread and slippage (backtest/results/replay-2026-12-11.json in the
// repository). It had hourly prices only; live checks also read 5-minute ones. `swing` is the nearest thing there is for swing trades: entries on
// every day, both ways, that scored 65 or more in scripts/backtest.mjs. The rest
// of the check was not replayed for those, and no part of that test was set aside.
//
// To update a block, rerun its script on prices from after `to` and replace all of
// it. tests/track-record.test.mjs compares both blocks with the result files.

// At each reward:risk: [trades, % won, average R after costs, low and high end of its 95% range].
export const TRACK_RECORD = {
  day: {
    from: '2026-06-19',
    to: '2026-12-10',
    GO: { 1: [968, 47, -0.075, -0.139, -0.002], 1.5: [1179, 41.6, -0.06, -0.128, 0.011], 2: [1229, 39, -0.048, -0.126, 0.034] },
    CAUTION: { 1: [3817, 47.9, -0.064, -0.095, -0.033], 1.5: [3111, 41.2, -0.059, -0.106, -0.019], 2: [2741, 38.5, -0.044, -0.097, 0.008] },
  },
  swing: {
    from: '2024-12-31',
    to: '2026-12-10',
    GO: { 2: [2651, 42.21, 0.003, -0.149, 0.162] },
  },
};

// A half rounds down, so rounding never makes a result look better.
const signed = (x) => { const v = Math.ceil(x * 100 - 0.5 - 1e-9) / 100; return `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(2)}R`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMonth = (iso) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const period = (a, b) => `${dayMonth(a)}${a.slice(0, 4) === b.slice(0, 4) ? '' : ` ${a.slice(0, 4)}`} to ${dayMonth(b)} ${b.slice(0, 4)}`;

/**
 * The record that belongs to a verdict: its own for GO and CAUTION, that of GO
 * for the others, at the target nearest to the plan's reward:risk after costs.
 */
export function trackRecordFor({ verdict, horizon = 'intraday', rrNet = null } = {}) {
  const swing = horizon === 'swing';
  const book = swing ? TRACK_RECORD.swing : TRACK_RECORD.day;
  const of = verdict === 'CAUTION' && book.CAUTION ? 'CAUTION' : 'GO';
  const targets = Object.keys(book[of]).map(Number).sort((a, b) => a - b);
  const want = Number.isFinite(rrNet) ? rrNet : targets[0];
  const target = targets.reduce((best, t) => (Math.abs(t - want) < Math.abs(best - want) ? t : best));
  const [trades, winPct, avgR, lo, hi] = book[of][target];
  const what = swing ? 'for swing entries that scored 65 or more' : `${of === verdict ? 'for' : 'even for'} ${of}`;
  const source = swing
    ? `${trades.toLocaleString('en-US')} entries, ${period(book.from, book.to)}; only the score was tested, not the other checks`
    : `${trades.toLocaleString('en-US')} day trades on hourly prices set aside for the test, ${period(book.from, book.to)}`;
  const meaning = avgR < 0 ? ' On average these trades lost money.' : lo <= 0 ? ' That is no proof of a profit.' : '';
  return {
    of, target, trades, winPct, avgR, lo, hi, from: book.from, to: book.to,
    text: `Real win rate: ${winPct.toFixed(1)}% ${what} at 1:${target}, ${signed(avgR)} a trade after costs (${source}).${meaning}`,
  };
}
