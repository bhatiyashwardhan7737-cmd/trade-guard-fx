// The line every verdict carries: what these verdicts did on prices set aside for
// the final test. The numbers must be the ones the test scripts wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as E from '../engine/index.js';

const RESULTS = new URL('../backtest/results/', import.meta.url);
const newest = (re) => JSON.parse(readFileSync(new URL(readdirSync(RESULTS).filter((f) => re.test(f)).sort().at(-1), RESULTS), 'utf8'));
const TR = E.TRACK_RECORD;

test('the day-trade numbers are the locked results of the replay', () => {
  const res = newest(/^replay-\d{4}-\d\d-\d\d\.json$/);
  assert.deepEqual([TR.day.from, TR.day.to], res.parts.locked);
  const { wide } = res.groups.all;
  for (const [verdict, id] of [['GO', 'all'], ['CAUTION', 'cautionOnly']]) {
    [1, 1.5, 2].forEach((target, k) => {
      const s = wide[id].locked[k];
      assert.deepEqual(TR.day[verdict][target], [s.n, s.winPct, s.avgR, s.lo, s.hi], `${verdict} at 1:${target}`);
    });
  }
});

test('the swing numbers are the backtest\'s entries that scored 65 or more', () => {
  const { swing } = newest(/^backtest-\d{4}-\d\d-\d\d\.json$/);
  const s = swing.strategies.any_day.scoreAtLeast65;
  assert.deepEqual([TR.swing.from, TR.swing.to], [swing.window.from, swing.window.to]);
  assert.deepEqual(TR.swing.GO[2], [s.n, s.winRatePct, s.expectancyR, ...s.ci95R]);
});

test('every verdict shows a win rate next to an average result, the trades and the period', () => {
  for (const horizon of ['intraday', 'swing']) {
    for (const verdict of Object.keys(E.VERDICTS)) {
      for (const rrNet of [null, NaN, 0.4, 1, 1.4, 1.8, 5]) {
        const t = E.trackRecordFor({ verdict, horizon, rrNet });
        assert.match(t.text, /^Real win rate: \d\d\.\d% (even )?for .* at 1:[\d.]+, [+-]?\d\.\d\dR a trade after costs \([\d,]+ .* \d+ \w{3} (20\d\d )?to \d+ \w{3} 20\d\d/, `${verdict} ${horizon} ${rrNet}`);
        assert.equal(t.of, verdict === 'CAUTION' && horizon === 'intraday' ? 'CAUTION' : 'GO');
        if (t.avgR < 0) assert.match(t.text, /On average these trades lost money\.$/);
        else if (t.lo <= 0) assert.match(t.text, /no proof of a profit\.$/);
      }
    }
  }
});

test('the target nearest to the plan\'s reward:risk after costs is the one shown', () => {
  const at = (rrNet) => E.trackRecordFor({ verdict: 'GO', rrNet }).target;
  assert.deepEqual([null, 0.6, 1.2, 1.3, 1.6, 1.9, 4].map(at), [1, 1, 1, 1.5, 1.5, 2, 2]);
});

test('rounding never flatters: a half goes down', () => {
  const text = (verdict, rrNet) => E.trackRecordFor({ verdict, rrNet }).text;
  assert.match(text('GO', 1), /^Real win rate: 47\.0% for GO at 1:1, -0\.08R a trade after costs \(968 day trades on hourly prices set aside for the test, 19 Jun to 10 Dec 2026\)\. On average these trades lost money\.$/);
  assert.match(text('WAIT', 1.5), /^Real win rate: 41\.6% even for GO at 1:1\.5, -0\.06R /);
});

test('a check carries its record, in the result and in the text', () => {
  const r = E.evaluateTrade({ plan: { symbol: 'EURUSD', side: 'buy', entry: 1.1, stop: 1.097, target: 1.106 }, snapshot: null, config: { balance: 10000, timeZone: 'UTC' }, nowMs: Date.parse('2026-12-08T14:00:00Z') });
  assert.equal(r.trackRecord.of, r.verdict === 'CAUTION' ? 'CAUTION' : 'GO');
  assert.ok(E.formatCheck(r).includes(`\n${r.trackRecord.text}\n`));
});
