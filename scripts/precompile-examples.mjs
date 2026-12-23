// Precompile the built-in examples with XC16 for the hosted web demo.
// The browser cannot run the native XC16 toolchain, so GitHub Pages serves these
// prebuilt ELF/disassembly results and the renderer looks them up by source hash.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCompiler } from '../src/main/compiler.js';
import { hashSource } from '../src/renderer/source-hash.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES_DIR = path.join(ROOT, 'examples');
const OUT_DIR = path.join(ROOT, 'public', 'precompiled');
const OPT_LEVELS = ['0', '1', '2', 's'];

const xc16Dir = path.join(ROOT, 'vendor', 'xc16');
const compiler = createCompiler({
  xc16Dir,
  workDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pic24lab-web-')),
});
if (!compiler.available()) {
  console.error(`XC16 toolchain not found at ${xc16Dir}. Run "npm run fetch:xc16" first.`);
  process.exit(1);
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const entries = {};
const sources = fs.readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('.c')).sort();

for (const file of sources) {
  const code = fs.readFileSync(path.join(EXAMPLES_DIR, file), 'utf8');
  const hash = hashSource(code);
  for (const optLevel of OPT_LEVELS) {
    const res = await compiler.compile({ code, optLevel });
    if (!res.ok) {
      console.error(`Failed to compile ${file} at -O${optLevel}:\n${res.log}`);
      process.exit(1);
    }
    const name = `${hash}-O${optLevel}.json`;
    fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify({
      source: file,
      optLevel,
      log: res.log || '',
      problems: res.problems || [],
      elf: res.elf,
    }));
    entries[`${hash}|${optLevel}`] = name;
    console.log(`built ${file} -O${optLevel} -> ${name} (${res.duration} ms)`);
  }
}

fs.writeFileSync(path.join(ROOT, 'src', 'renderer', 'precompiled-manifest.json'), JSON.stringify({
  version: 1,
  optLevels: OPT_LEVELS,
  entries,
}, null, 2));
console.log(`Wrote ${Object.keys(entries).length} precompiled builds to ${path.relative(ROOT, OUT_DIR)}`);
