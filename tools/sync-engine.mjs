#!/usr/bin/env node
// Copy the canonical engine/ into the skill and the extension, which must be
// self-contained when installed. `--check` fails if any copy is out of date.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'engine');
const targets = [join(root, 'skills/trade-guard-fx/scripts/engine'), join(root, 'extension/engine')];
const check = process.argv.includes('--check');
const files = readdirSync(src).filter((f) => f.endsWith('.js')).sort();
const stale = [];

for (const dst of targets) {
  if (check) {
    // A file left over from an engine module that no longer exists is stale too.
    if (existsSync(dst)) for (const f of readdirSync(dst)) if (!files.includes(f)) stale.push(join(dst, f).replace(`${root}/`, ''));
  } else {
    if (existsSync(dst)) rmSync(dst, { recursive: true });
    mkdirSync(dst, { recursive: true });
  }
  for (const f of files) {
    const body = readFileSync(join(src, f), 'utf8');
    const out = `// GENERATED COPY of engine/${f} - edit engine/ and run \`npm run sync\`.\n${body}`;
    const p = join(dst, f);
    if (check) {
      if (!existsSync(p) || readFileSync(p, 'utf8') !== out) stale.push(p.replace(`${root}/`, ''));
    } else writeFileSync(p, out);
  }
}

if (check) {
  if (stale.length) {
    console.error(`Engine copies are stale: ${stale.join(', ')}\nRun: npm run sync`);
    process.exit(1);
  }
  console.log('engine copies in sync');
} else console.log(`synced ${files.length} engine files to ${targets.length} targets`);
