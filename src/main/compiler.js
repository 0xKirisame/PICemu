// XC16 build driver for the IDE. The compiler itself is Microchip's MPLAB XC16 (invoked from the
// vendor/xc16 directory in development or Resources/xc16 in the packaged app).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseElf, parseObjdump } from './elf.js';

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: String(err?.message || err), error: err });
      return;
    }
    let stdout = '', stderr = '', done = false;
    const timer = setTimeout(() => {
      if (!done) { try { child.kill('SIGKILL'); } catch {} }
    }, opts.timeoutMs ?? 45000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      if (done) return; done = true; clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String(err?.message || err), error: err });
    });
    child.on('close', (code, signal) => {
      if (done) return; done = true; clearTimeout(timer);
      resolve({ code: code ?? -1, signal, stdout, stderr });
    });
  });
}

function cleanLog(text) {
  return text.split(/\r?\n/)
    .filter((l) => l.trim() && !/^Info: Loading file:/.test(l))
    .join('\n');
}

/** Parse gcc/ld diagnostics from XC16's stderr into structured problems. */
export function parseDiagnostics(log) {
  const problems = [];
  const seen = new Set();
  const lines = String(log).split(/\r?\n/);
  for (const line of lines) {
    let m = line.match(/^(.*?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.*)$/);
    if (m) {
      const file = m[1].split('/').pop();
      const p = { file, line: Number(m[2]), col: m[3] ? Number(m[3]) : 0, severity: m[4].includes('error') ? 'error' : m[4], message: m[5] };
      const key = `${p.file}:${p.line}:${p.col}:${p.severity}:${p.message}`;
      if (!seen.has(key)) { seen.add(key); problems.push(p); }
      continue;
    }
    if (/undefined reference to|multiple definition of|region `.*' overflowed|cannot find -l|unrecognized option|No such file/.test(line)) {
      const msg = line.replace(/^.*?: (?=undefined reference|multiple definition)/, '').trim().replace(/^: /, '');
      if (!problems.some((p) => p.message === msg)) problems.push({ file: '', line: 0, col: 0, severity: 'error', message: msg });
    }
  }
  return problems;
}

export function createCompiler({ xc16Dir, workDir }) {
  const bin = (name) => path.join(xc16Dir, 'bin', name);
  const gcc = () => bin('xc16-gcc');
  const objdump = () => bin('xc16-objdump');
  const gld = () => path.join(xc16Dir, 'support', 'PIC24H', 'gld', 'p24HJ32GP202.gld');

  function available() {
    return fs.existsSync(gcc()) && fs.existsSync(gld());
  }

  async function compileNow({ code, optLevel = 1 }) {
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    if (!available()) {
      return {
        ok: false, duration: elapsed(), log: `XC16 toolchain not found at ${xc16Dir}. Run "npm run fetch:xc16" or reinstall the app.`, problems: [],
      };
    }
    fs.mkdirSync(workDir, { recursive: true });
    const src = path.join(workDir, 'main.c');
    const elfPath = path.join(workDir, 'main.elf');
    fs.writeFileSync(src, code, 'utf8');
    try { fs.unlinkSync(elfPath); } catch {}
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
    const opt = ['0', '1', '2', 's'].includes(String(optLevel)) ? String(optLevel) : '1';
    const args = [
      '-mcpu=24HJ32GP202', `-O${opt}`, '-g', '-Wall',
      `-Wl,--script=${gld()}`, '-o', 'main.elf', 'main.c',
    ];
    const res = await run(gcc(), args, { cwd: workDir, env });
    const rawLog = cleanLog(`${res.stdout || ''}\n${res.stderr || ''}`);
    const problems = parseDiagnostics(rawLog);
    const exists = fs.existsSync(elfPath);
    if (res.code !== 0 || !exists) {
      if (!problems.length) problems.push({ file: '', line: 0, col: 0, severity: 'error', message: rawLog.split('\n').pop() || 'Compilation failed' });
      return { ok: false, duration: elapsed(), log: rawLog || 'Compilation failed', problems };
    }

    let elf;
    try {
      elf = parseElf(fs.readFileSync(elfPath));
    } catch (err) {
      return { ok: false, duration: elapsed(), log: `${rawLog}\nCould not read ELF output: ${err.message}`, problems: [{ file: '', line: 0, col: 0, severity: 'error', message: `ELF parse error: ${err.message}` }] };
    }

    const dump = await run(objdump(), ['-d', '-l', 'main.elf'], { cwd: workDir, env });
    let listing = { instructions: [], addrToLine: {}, lineToAddr: {}, labels: {} };
    if (dump.code === 0) {
      try { listing = parseObjdump(dump.stdout); } catch (err) { /* disassembly is optional */ }
    }
    return {
      ok: true,
      duration: elapsed(),
      log: rawLog,
      problems,
      elf: {
        words: elf.words, config: elf.config, symbols: elf.symbols, loadedWords: elf.loadedWords,
        instructions: listing.instructions, addrToLine: listing.addrToLine, lineToAddr: listing.lineToAddr,
        labels: listing.labels,
      },
    };
  }

  // Serialise builds: they share main.c/main.elf in workDir, and a renderer reload while a build is
  // in flight must not let two compiles overwrite each other's output.
  let chain = Promise.resolve();
  function compile(args) {
    const job = chain.then(() => compileNow(args));
    chain = job.then(() => undefined, () => undefined);
    return job;
  }

  return { compile, available, xc16Dir, workDir };
}
