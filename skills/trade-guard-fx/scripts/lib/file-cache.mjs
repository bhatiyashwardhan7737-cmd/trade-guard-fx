// A small JSON file cache for the CLI and the backtest: one file per key, each
// with its own expiry. Same interface as the engine's memoryCache(). It is
// best-effort: a broken or unwritable cache never breaks a check.

import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export function fileCache(dir) {
  try { mkdirSync(dir, { recursive: true }); } catch { /* reads and writes below fail softly */ }
  const pathFor = (key) => join(dir, `${createHash('sha1').update(key).digest('hex')}.json`);
  return {
    dir,
    async get(key) {
      try {
        const e = JSON.parse(readFileSync(pathFor(key), 'utf8'));
        return e.key === key && e.expires >= Date.now() ? e.value : undefined;
      } catch { return undefined; }
    },
    async set(key, value, ttlMs = 3600e3) {
      const p = pathFor(key);
      const tmp = `${p}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify({ key, expires: Date.now() + ttlMs, value }));
        renameSync(tmp, p); // readers never see half a file
      } catch { try { rmSync(tmp, { force: true }); } catch { /* ignore */ } }
    },
    /** Delete every cached file; returns how many were removed. */
    clear() {
      let n = 0;
      try {
        for (const f of readdirSync(dir)) if (f.endsWith('.json') || f.endsWith('.tmp')) { rmSync(join(dir, f), { force: true }); n++; }
      } catch { /* nothing to clear */ }
      return n;
    },
  };
}
