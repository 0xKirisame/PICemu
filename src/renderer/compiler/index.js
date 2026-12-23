// Browser C-subset compiler entry point. Produces the same build result shape as the XC16 compiler.

import { parse, CError } from './parser.js';
import { compileAst } from './codegen.js';


import { CEN318_STUB_HELPERS, CEN318_STUB_FUNCTIONS } from './cen318-stubs.js';

function withCourseStubs(source) {
  const src = String(source);
  let extra = '';
  for (const [name, code] of CEN318_STUB_FUNCTIONS) {
    const def = new RegExp(`\\b${name}\\s*\\([^;{}()]*\\)\\s*\\{`);
    if (!def.test(src)) extra += `\n${code}`;
  }
  if (!extra) return src;
  return `${src}\n// --- CEN318 lab support library (clean-room stand-ins) ---\n${CEN318_STUB_HELPERS}${extra}`;
}

export function compileC(code, { optLevel = '1' } = {}) {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsed = () => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(0, Math.round(now - started));
  };
  try {
    if (!String(code).trim()) {
      return {
        ok: false, duration: 0, log: 'main.c is empty.',
        problems: [{ file: 'main.c', line: 1, col: 1, severity: 'error', message: 'Source file is empty' }],
      };
    }
    const program = parse(withCourseStubs(code));
    const out = compileAst(program);
    const warnings = (out.warnings || []);
    const problems = warnings.map((w) => ({ file: 'main.c', line: w.line || 0, col: 0, severity: 'warning', message: w }));
    const log = [
      'PIC24 Lab built-in C compiler (C subset) — no XC16 required',
      `-mcpu=24HJ32GP202 -O${['0', '1', '2', 's'].includes(String(optLevel)) ? optLevel : '1'}`,
    ].join('\n');
    const duration = elapsed();
    return {
      ok: true, duration, log, problems,
      elf: {
        words: out.words, config: out.config, symbols: out.symbols, loadedWords: out.loadedWords,
        instructions: out.instructions, addrToLine: out.addrToLine, lineToAddr: out.lineToAddr,
        labels: out.labels,
      },
    };
  } catch (err) {
    const line = err instanceof CError ? err.line : 1;
    const message = err?.message || String(err);
    const duration = elapsed();
    const log = `main.c:${line}: error: ${message}`;
    return {
      ok: false, duration, log,
      problems: [{ file: 'main.c', line, col: 1, severity: 'error', message }],
    };
  }
}
