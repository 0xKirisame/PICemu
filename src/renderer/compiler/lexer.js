// Lexer for the C subset compiler.

const OPS = [
  '<<=', '>>=', '...', '->', '++', '--', '&&', '||', '==', '!=', '<=', '>=',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>',
];

function readEscape(src, i) {
  // src[i] is the char after '\'
  const c = src[i];
  const simple = { n: 10, r: 13, t: 9, b: 8, f: 12, v: 11, a: 7, '\\': 92, "'": 39, '"': 34, '?': 63 };
  if (c in simple) return { code: simple[c], next: i + 1 };
  if (c === 'x') {
    let j = i + 1, hex = '';
    while (j < src.length && /[0-9a-fA-F]/.test(src[j])) hex += src[j++];
    return { code: parseInt(hex || '0', 16), next: j };
  }
  if (/[0-7]/.test(c)) {
    let j = i, oct = '';
    while (j < src.length && oct.length < 3 && /[0-7]/.test(src[j])) oct += src[j++];
    return { code: parseInt(oct, 8), next: j };
  }
  return { code: c.charCodeAt(0), next: i + 1 };
}

export function lex(src) {
  const tokens = [];
  let i = 0, line = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      tokens.push({ type: 'id', value: src.slice(i, j), line });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i, isFloat = false;
      if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        j = i + 2;
        while (j < src.length && /[0-9a-fA-F]/.test(src[j])) j++;
      } else if (c === '0' && (src[i + 1] === 'b' || src[i + 1] === 'B')) {
        j = i + 2;
        while (j < src.length && /[01]/.test(src[j])) j++;
      } else {
        while (j < src.length && /[0-9]/.test(src[j])) j++;
        if (src[j] === '.') { isFloat = true; j++; while (j < src.length && /[0-9]/.test(src[j])) j++; }
        if (src[j] === 'e' || src[j] === 'E') {
          isFloat = true; j++;
          if (src[j] === '+' || src[j] === '-') j++;
          while (j < src.length && /[0-9]/.test(src[j])) j++;
        }
      }
      const raw = src.slice(i, j);
      let k = j;
      while (k < src.length && /[uUlL]/.test(src[k])) k++;
      const suffix = src.slice(j, k).toLowerCase();
      let value;
      if (isFloat) value = parseFloat(raw);
      else if (/^0[xX]/.test(raw)) value = parseInt(raw.slice(2), 16);
      else if (/^0[bB]/.test(raw)) value = parseInt(raw.slice(2), 2);
      else if (/^0[0-7]+$/.test(raw)) value = parseInt(raw, 8);
      else value = parseInt(raw, 10);
      tokens.push({
        type: 'num', value, isFloat, suffix,
        longSuffix: suffix.includes('l'), unsigned: suffix.includes('u'), line,
      });
      i = k;
      continue;
    }
    if (c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\n') break;
        if (src[j] === '\\') {
          const r = readEscape(src, j + 1);
          s += String.fromCharCode(r.code);
          j = r.next;
        } else s += src[j++];
      }
      if (src[j] === '"') j++;
      tokens.push({ type: 'str', value: s, line });
      i = j;
      continue;
    }
    if (c === "'") {
      let j = i + 1, code = 0;
      if (src[j] === '\\') {
        const r = readEscape(src, j + 1);
        code = r.code;
        j = r.next;
      } else { code = src.charCodeAt(j); j++; }
      while (j < src.length && src[j] !== "'" && src[j] !== '\n') j++;
      if (src[j] === "'") j++;
      tokens.push({ type: 'num', value: code, isFloat: false, suffix: '', longSuffix: false, unsigned: false, line, char: true });
      i = j;
      continue;
    }
    let matched = null;
    for (const op of OPS) {
      if (src.startsWith(op, i)) { matched = op; break; }
    }
    if (matched) {
      tokens.push({ type: 'op', value: matched, line });
      i += matched.length;
      continue;
    }
    if ('{}()[];,.:?~!%^&*+-=<>|/'.includes(c)) {
      tokens.push({ type: 'op', value: c, line });
      i++;
      continue;
    }
    // Unknown character: skip but record so the parser can report it if needed.
    tokens.push({ type: 'op', value: c, line });
    i++;
  }
  tokens.push({ type: 'eof', value: '', line });
  return tokens;
}
