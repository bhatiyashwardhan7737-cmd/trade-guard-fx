#!/usr/bin/env node
// Builds the two release files in dist/:
//   trade-guard-fx-skill.zip      the Claude skill, for claude.ai (Settings > Capabilities > Skills)
//   trade-guard-fx-extension.zip  the Chrome side panel, manifest at the root (unzip, then Load unpacked)
// Zero dependencies: a small ZIP writer over node:zlib. Output is reproducible
// (fixed timestamps, sorted entries), so the same sources give the same bytes.

import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = /(^|\/)(\.DS_Store|node_modules|Thumbs\.db)(\/|$)/;

// The engine is copied into the skill and the extension; refuse to package stale copies.
const check = spawnSync(process.execPath, [join(ROOT, 'tools/sync-engine.mjs'), '--check'], { stdio: 'inherit' });
if (check.status !== 0) {
  console.error('Engine copies are out of date. Run `npm run sync` first.');
  process.exit(1);
}
if (!existsSync(join(ROOT, 'extension/icons/icon128.png'))) {
  console.error('Extension icons are missing. Run `npm run icons` first.');
  process.exit(1);
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (SKIP.test(full.split(sep).join('/'))) continue;
    if (statSync(full).isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out;
}

// 2026-12-11 00:00:00 in MS-DOS format.
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 11;
const DOS_TIME = 0;

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // made by: Unix, spec 3.0 (keeps file modes)
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(((0o100644 << 16) >>> 0), 38); // -rw-r--r--
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function bundle(srcDir, prefix) {
  const base = join(ROOT, srcDir);
  return files(base).map((f) => ({
    name: prefix + relative(base, f).split(sep).join('/'),
    data: readFileSync(f),
  }));
}

mkdirSync(join(ROOT, 'dist'), { recursive: true });
const outputs = [
  ['dist/trade-guard-fx-skill.zip', bundle('skills/trade-guard-fx', 'trade-guard-fx/')],
  ['dist/trade-guard-fx-extension.zip', bundle('extension', '')],
];
for (const [out, entries] of outputs) {
  const buf = zip(entries);
  writeFileSync(join(ROOT, out), buf);
  console.log(`${out}  ${entries.length} files, ${(buf.length / 1024).toFixed(0)} KB`);
}
