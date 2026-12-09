// The command line as a user runs it, against a throwaway home folder.
// Offline: EURUSD in a USD account needs no exchange rate, and status,
// config and the journal never touch the network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TG = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'trade-guard-fx', 'scripts', 'tg.mjs');
let home;

function tg(...args) {
  const r = spawnSync(process.execPath, [TG, ...args], {
    env: { ...process.env, TRADE_GUARD_FX_HOME: home, NO_COLOR: '1' },
    encoding: 'utf8',
    timeout: 30000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const json = (...args) => {
  const r = tg(...args, '--json');
  assert.equal(r.code, 0, r.err);
  return JSON.parse(r.out);
};

before(() => { home = mkdtempSync(join(tmpdir(), 'tgfx-cli-')); });
after(() => { rmSync(home, { recursive: true, force: true }); });

test('help exits 0 and says it never places orders; an unknown command exits 2', () => {
  const help = tg('help');
  assert.equal(help.code, 0);
  assert.match(help.out, /never places orders/);
  assert.equal(tg('buy-now').code, 2);
});

test('config: init saves the account; set refuses values that would break the checks', () => {
  assert.equal(tg('config', 'init', '--balance', '2000', '--currency', 'usd', '--tz', 'Asia/Dubai').code, 0);
  let cfg = json('config', 'show');
  assert.equal(cfg.balance, 2000);
  assert.equal(cfg.accountCurrency, 'USD');
  assert.equal(cfg.timeZone, 'Asia/Dubai');

  assert.equal(tg('config', 'set', 'goScore', '70').code, 0);
  assert.equal(tg('config', 'set', 'watchlist', 'gold, eurusd').code, 0);
  assert.equal(tg('config', 'set', 'instruments.gold.swapLong', '-52.3').code, 0, 'negative swap points');
  for (const bad of [['riskPerTradePct', 'abc'], ['riskPerTradePct', '25'], ['timeZone', 'Mars/Base'], ['instruments.XAUUSD.spread', 'wide'], ['nosuchkey', '1']]) {
    const r = tg('config', 'set', ...bad);
    assert.equal(r.code, 2, `${bad.join(' ')} is refused`);
    assert.match(r.err, /^error: /);
  }
  cfg = json('config', 'show');
  assert.equal(cfg.goScore, 70);
  assert.equal(cfg.riskPerTradePct, 1, 'the refused values were not saved');
  assert.deepEqual(cfg.watchlist, ['XAUUSD', 'EURUSD']);
  assert.equal(cfg.instruments.XAUUSD.swapLong, -52.3);
});

test('journal: open, close at the stop, cooldown, stats, export, remove and import', () => {
  const add = tg('journal', 'add', 'EURUSD', 'sell', '1.0858', '1.0878', '1.0818', '--lots', '0.04', '--setup', 'pullback');
  assert.equal(add.code, 0, add.err);
  let list = json('journal', 'list');
  assert.equal(list.length, 1);
  assert.equal(list[0].side, 'short');
  assert.equal(json('status').metrics.openRisk, 8, '20 pips on 0.04 lots');

  assert.equal(tg('journal', 'close', 'last', '--exit', '1.0878', '--followed', 'yes').code, 0);
  const status = json('status');
  assert.equal(status.status, 'WAIT', 'a loss starts the cooldown');
  assert.equal(status.allowedRisk, 20);
  const stats = json('journal', 'stats');
  assert.equal(stats.trades, 1);
  assert.equal(stats.netPnl, -8);
  assert.equal(stats.expectancyR, -1);

  const file = join(home, 'export.json');
  assert.equal(tg('journal', 'export', file).code, 0);
  assert.ok(existsSync(file));
  list = json('journal', 'list');
  assert.equal(tg('journal', 'remove', list[0].id).code, 0);
  assert.deepEqual(json('journal', 'list'), []);
  const imp = tg('journal', 'import', file);
  assert.equal(imp.code, 0);
  assert.match(imp.out, /Imported 1 new trade,/);
  assert.equal(json('journal', 'list')[0].id, list[0].id);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).journal.length, 1);
});
