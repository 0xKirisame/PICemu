// Small C preprocessor for the browser PIC24 compiler.
// Handles comments, #define/#undef (object and function-like), #if/#ifdef/#ifndef/#elif/#else/#endif,
// #pragma config (FNOSC/ALTI2C) and ignores #include (device headers are built into the compiler).

const BUILD_CONFIG = {
  FNOSC_FRC: 0, FNOSC_FRCPLL: 1, FNOSC_PRI: 2, FNOSC_PRIPLL: 3,
  FNOSC_SOSC: 4, FNOSC_LPRC: 5, FNOSC_FRCDIV16: 6, FNOSC_LPRCDIVN: 7,
};

export function preprocess(source) {
  const warnings = [];
  const config = { fnosc: null, alti2c: false };

  // Join backslash-newline continuations (keeping the leading line's newline out so line count
  // changes only for the joined line; diagnostics still use the original line numbers).
  const joined = String(source).replace(/\r\n/g, '\n').replace(/\\\n/g, ' ');
  const lines = joined.split('\n');

  // Strip comments while preserving newlines.
  const clean = [];
  let inBlock = false;
  for (const raw of lines) {
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i], n = raw[i + 1];
      if (inBlock) {
        if (c === '*' && n === '/') { inBlock = false; i++; out += '  '; }
        else out += ' ';
      } else if (c === '/' && n === '*') { inBlock = true; i++; out += '  '; }
      else if (c === '/' && n === '/') break;
      else if (c === '"' || c === "'") {
        out += c;
        let j = i + 1;
        while (j < raw.length) {
          const ch = raw[j];
          out += ch;
          if (ch === '\\' && j + 1 < raw.length) { out += raw[j + 1]; j += 2; continue; }
          j++;
          if (ch === c) break;
        }
        i = j - 1;
      } else out += c;
    }
    clean.push(out);
  }

  const macros = new Map();
  const define = (name, params, body) => macros.set(name, { name, params, body });
  // Built-ins matching the CEN318 / MPLAB headers that we intentionally do not include.
  define('Nop', [], '__builtin_nop()');
  define('Sleep', [], '__builtin_pwrsav(0)');
  define('Idle', [], '__builtin_pwrsav(1)');
  define('_ISR', null, '__attribute__((interrupt))');
  define('_ISRFAST', null, '__attribute__((interrupt, shadow))');
  define('NULL', null, '0');
  // lcd.h pin macros (headers are not loaded in the browser compiler)
  define('LCD_E', null, '_LATB7');
  define('LCD_RW', null, '_LATB6');
  define('LCD_RS', null, '_LATB5');
  define('LCD_LED', null, '_LATA1');
  define('WAIT_PRESS', null, '0');
  define('WAIT_RELEASE', null, '1');
  define('DEBOUNCE', null, '15');
  define('ENTER', null, '0xFF');
  define('ESC', null, '0xFE');
  for (const [k, v] of Object.entries(BUILD_CONFIG)) define(k, null, String(v));
  for (const k of ['FCKSM_CSECMD', 'FCKSM_CSECME', 'OSCIOFNC_OFF', 'OSCIOFNC_ON', 'POSCMD_XT', 'POSCMD_NONE',
    'FWDTEN_OFF', 'FPWRT_PWR128', 'ALTI2C_OFF', 'ALTI2C_ON', 'PWRTEN_OFF', 'GWRP_OFF', 'GCP_OFF',
    'IESO_OFF', 'JTAGEN_OFF', 'WDTEN_OFF']) define(k, null, '0');

  const outLines = [];
  const condStack = []; // { active, taken, parentActive }
  const isActive = () => condStack.every((c) => c.active);

  function expand(text, disabled = new Set()) {
    let out = '';
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === '"' || c === "'") {
        let j = i + 1;
        out += c;
        while (j < text.length) {
          out += text[j];
          if (text[j] === '\\' && j + 1 < text.length) { out += text[j + 1]; j += 2; continue; }
          if (text[j] === c) { j++; break; }
          j++;
        }
        i = j;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i + 1;
        while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
        const word = text.slice(i, j);
        const m = macros.get(word);
        if (m && !disabled.has(word)) {
          if (m.params) {
            let k = j;
            while (k < text.length && /\s/.test(text[k])) k++;
            if (text[k] !== '(') { out += word; i = j; continue; }
            // parse macro arguments
            let depth = 0, start = k + 1, args = [], cur = '';
            let p = k + 1, inStr = null;
            for (; p < text.length; p++) {
              const ch = text[p];
              if (inStr) { cur += ch; if (ch === '\\' && p + 1 < text.length) { cur += text[++p]; } else if (ch === inStr) inStr = null; continue; }
              if (ch === '"' || ch === "'") { inStr = ch; cur += ch; continue; }
              if (ch === '(') { depth++; cur += ch; continue; }
              if (ch === ')') {
                if (depth === 0) { args.push(cur); p++; break; }
                depth--; cur += ch; continue;
              }
              if (ch === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
              cur += ch;
            }
            if (m.params.length === 0) args = [];
            const expandedArgs = args.map((a) => expand(a, disabled));
            let body = m.body;
            for (let pi = 0; pi < m.params.length; pi++) {
              const pname = m.params[pi];
              const av = expandedArgs[pi] ?? '';
              body = body.replace(new RegExp(`\\b${pname}\\b`, 'g'), av);
            }
            const nextDisabled = new Set(disabled); nextDisabled.add(word);
            out += expand(body, nextDisabled);
            i = p;
            continue;
          }
          const nextDisabled = new Set(disabled); nextDisabled.add(word);
          out += expand(m.body, nextDisabled);
          i = j;
          continue;
        }
        out += word;
        i = j;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }

  function evalIf(expr) {
    let e = expr;
    e = e.replace(/\bdefined\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (_, n) => (macros.has(n) ? '1' : '0'));
    e = e.replace(/\bdefined\s+([A-Za-z_]\w*)/g, (_, n) => (macros.has(n) ? '1' : '0'));
    e = expand(e);
    e = e.replace(/\b[A-Za-z_]\w*\b/g, '0');
    // C integer operators that differ from JS
    e = e.replace(/&&/g, '&&').replace(/\|\|/g, '||');
    if (!/^[\d\s()+\-*/%<>=!&|^~?:xXa-fA-F.ULul]+$/.test(e)) return false;
    try {
      // eslint-disable-next-line no-new-func
      return Boolean(Function(`"use strict"; return (${e});`)());
    } catch {
      return false;
    }
  }

  for (let li = 0; li < clean.length; li++) {
    const raw = clean[li];
    const trimmed = raw.trim();
    if (trimmed.startsWith('#')) {
      const m = trimmed.match(/^#\s*(\w+)\s*(.*)$/);
      const directive = m ? m[1] : '';
      const rest = m ? m[2].trim() : '';
      if (directive === 'if' || directive === 'ifdef' || directive === 'ifndef') {
        const parentActive = isActive();
        let cond = false;
        if (parentActive) {
          if (directive === 'ifdef') cond = macros.has(rest.split(/\s+/)[0]);
          else if (directive === 'ifndef') cond = !macros.has(rest.split(/\s+/)[0]);
          else cond = evalIf(rest);
        }
        condStack.push({ parentActive, active: parentActive && cond, taken: parentActive && cond });
        outLines.push('');
        continue;
      }
      if (directive === 'elif') {
        const top = condStack[condStack.length - 1];
        if (top) {
          const take = top.parentActive && !top.taken && evalIf(rest);
          top.active = take;
          if (take) top.taken = true;
        }
        outLines.push('');
        continue;
      }
      if (directive === 'else') {
        const top = condStack[condStack.length - 1];
        if (top) { top.active = top.parentActive && !top.taken; if (top.active) top.taken = true; }
        outLines.push('');
        continue;
      }
      if (directive === 'endif') {
        condStack.pop();
        outLines.push('');
        continue;
      }
      if (!isActive()) { outLines.push(''); continue; }
      if (directive === 'define') {
        const dm = rest.match(/^([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/);
        if (dm) {
          const name = dm[1];
          const isFn = dm[2] !== undefined && rest[1 + name.length] === '(';
          const params = isFn ? dm[3].split(',').map((s) => s.trim()).filter(Boolean) : null;
          define(name, params, dm[4].trim());
        }
        outLines.push('');
        continue;
      }
      if (directive === 'undef') {
        const name = rest.split(/\s+/)[0];
        macros.delete(name);
        outLines.push('');
        continue;
      }
      if (directive === 'pragma') {
        const pm = rest.match(/^config\s+([A-Za-z0-9_]+)\s*=\s*([A-Za-z0-9_]+)/i);
        if (pm) {
          const key = pm[1].toUpperCase(), val = pm[2].toUpperCase();
          if (key === 'FNOSC' && (`FNOSC_${val}`) in BUILD_CONFIG) config.fnosc = val;
          if (key === 'ALTI2C') config.alti2c = val === 'ON';
        }
        outLines.push('');
        continue;
      }
      if (directive === 'error') {
        warnings.push(`#error ${rest}`);
        outLines.push('');
        continue;
      }
      // #include, #warning, #line ignored
      outLines.push('');
      continue;
    }
    if (!isActive()) { outLines.push(''); continue; }
    outLines.push(expand(raw));
  }
  return { code: outLines.join('\n'), config, warnings };
}
