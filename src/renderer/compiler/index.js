// Browser C-subset compiler entry point. Produces the same build result shape as the XC16 compiler.

import { parse, CError } from './parser.js';
import { compileAst } from './codegen.js';


// Minimal clean-room stand-ins for the CEN318 lab support library (LCD / keypad).
// The hosted lab has no LCD or keypad hardware on the virtual bench, so these let course
// main.c files compile and run out of the box. If the user's source defines a function
// (e.g. includes lcd.c / keypad.c), that definition is used instead.
const COURSE_STUBS = [
  ['init_LCD', 'void init_LCD(void) { _LATB7 = 0; _LATB6 = 0; _LATB5 = 1; _LATA1 = 1; }'],
  ['clear_LCD', 'void clear_LCD(void) { }'],
  ['gotoxy', 'void gotoxy(uint8 x, uint8 y) { (void)x; (void)y; }'],
  ['print_char', 'void print_char(uint8 c) { (void)c; }'],
  ['write_command', 'void write_command(uint8 c) { (void)c; }'],
  ['print_string_xy', 'void print_string_xy(char *s, uint8 x, uint8 y) { (void)s; (void)x; (void)y; }'],
  ['print_string', 'void print_string(char *s) { (void)s; }'],
  ['print_byte_decimal_xy', 'void print_byte_decimal_xy(uint8 n, uint8 x, uint8 y) { (void)n; (void)x; (void)y; }'],
  ['print_byte_decimal2_xy', 'void print_byte_decimal2_xy(uint8 n, uint8 x, uint8 y) { (void)n; (void)x; (void)y; }'],
  ['print_byte_hex_xy', 'void print_byte_hex_xy(uint8 n, uint8 x, uint8 y) { (void)n; (void)x; (void)y; }'],
  ['print_word_hex_xy', 'void print_word_hex_xy(uint16 n, uint8 x, uint8 y) { (void)n; (void)x; (void)y; }'],
  ['read_cycle', 'uint8 read_cycle(uint8 rs) { (void)rs; return 0; }'],
  ['write_cycle', 'void write_cycle(uint8 rs, uint8 d) { (void)rs; (void)d; }'],
  ['init_keypad', 'void init_keypad(void) { }'],
  ['key_pressed', 'uint8 key_pressed(void) { return 0; }'],
  ['read_key', 'uint8 read_key(void) { return 0xff; }'],
];

function withCourseStubs(source) {
  const src = String(source);
  let extra = '';
  for (const [name, code] of COURSE_STUBS) {
    const def = new RegExp(`\\b${name}\\s*\\([^;{}()]*\\)\\s*\\{`);
    if (!def.test(src)) extra += `\n${code}`;
  }
  return extra ? `${src}\n// --- CEN318 lab support stubs ---${extra}` : src;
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
