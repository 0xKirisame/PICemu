// Recursive-descent parser for the C subset used by CEN318 labs and the PIC24 Lab examples.

import { lex } from './lexer.js';
import { preprocess } from './preprocess.js';

export class CError extends Error {
  constructor(message, line = 1) { super(message); this.line = line; this.name = 'CError'; }
}

const T = {
  void: { kind: 'void' },
  float: { kind: 'float' },
  int: (bits = 16, signed = true) => ({ kind: 'int', bits, signed }),
  ptr: (to) => ({ kind: 'ptr', to }),
  array: (elem, len) => ({ kind: 'array', elem, len }),
  struct: { kind: 'struct' },
};

const STORAGE_WORDS = { static: 'static', extern: 'extern', inline: 'inline', register: 'register', typedef: 'typedef' };
const QUALS = new Set(['const', 'volatile', 'restrict', '__prog__', '__extension__']);
const TYPE_WORDS = new Set(['void', 'char', 'short', 'int', 'long', 'signed', 'unsigned', 'float', 'double', 'struct', 'union', 'enum']);
const CONFIG_CALLS = new Set(['_FOSCSEL', '_FOSC', '_FWDT', '_FPOR', '_FICD', '_FGS', '_FBS']);

export function typeSize(t) {
  if (!t) return 2;
  if (t.kind === 'array') return typeSize(t.elem) * (t.len ?? 0);
  if (t.kind === 'ptr') return 2;
  if (t.kind === 'void') return 2;
  if (t.kind === 'int') return t.bits / 8;
  if (t.kind === 'float') return 4;
  if (t.kind === 'struct') return 2;
  return 2;
}

export function isIntegerType(t) { return t && (t.kind === 'int' || t.kind === 'float'); }
export function isLongType(t) { return t && t.kind === 'int' && t.bits === 32; }
export function isUnsignedType(t) { return t && t.kind === 'int' && !t.signed; }
export function promoteType(t) {
  if (!t) return T.int(16, true);
  if (t.kind === 'array') return T.ptr(t.elem);
  if (t.kind === 'int' && t.bits === 8) return T.int(16, t.signed);
  if (t.kind === 'ptr') return T.int(16, false);
  return t;
}

function foldLiteral(node) {
  if (!node) return node;
  if (node.kind === 'num') return node;
  if (node.kind === 'cast' && node.expr.kind === 'num') {
    const v = convertConst(node.expr.value, node.type, node.expr.float);
    return { kind: 'num', value: v, float: false, line: node.line };
  }
  if (node.kind === 'un' && node.expr.kind === 'num') {
    const v = node.expr.value;
    let r;
    switch (node.op) {
      case '+': r = v; break;
      case '-': r = -v; break;
      case '!': r = v ? 0 : 1; break;
      case '~': r = ~(v | 0); break;
      default: return node;
    }
    return { kind: 'num', value: r, float: node.expr.float && node.op !== '!', line: node.line };
  }
  if (node.kind === 'bin' && node.left.kind === 'num' && node.right.kind === 'num') {
    const a = node.left.value, b = node.right.value;
    const fl = node.left.float || node.right.float;
    let r;
    switch (node.op) {
      case '+': r = a + b; break;
      case '-': r = a - b; break;
      case '*': r = a * b; break;
      case '/': if (b === 0) return node; r = fl ? a / b : Math.trunc(a / b); break;
      case '%': if (b === 0) return node; r = a % b; break;
      case '<<': r = (a << b) & 0xffffffff; break;
      case '>>': r = a >> b; break;
      case '<': r = a < b ? 1 : 0; break;
      case '<=': r = a <= b ? 1 : 0; break;
      case '>': r = a > b ? 1 : 0; break;
      case '>=': r = a >= b ? 1 : 0; break;
      case '==': r = a === b ? 1 : 0; break;
      case '!=': r = a !== b ? 1 : 0; break;
      case '&': r = (a & b) >>> 0; break;
      case '|': r = (a | b) >>> 0; break;
      case '^': r = (a ^ b) >>> 0; break;
      case '&&': r = a && b ? 1 : 0; break;
      case '||': r = a || b ? 1 : 0; break;
      default: return node;
    }
    return { kind: 'num', value: r, float: fl && !['<', '<=', '>', '>=', '==', '!=', '&&', '||'].includes(node.op), line: node.line };
  }
  if (node.kind === 'cond' && node.test.kind === 'num') {
    const chosen = node.test.value ? node.cons : node.alt;
    if (chosen.kind === 'num') return chosen;
  }
  return node;
}

export function convertConst(value, type, isFloat = false) {
  if (!type) return Math.trunc(value);
  if (type.kind === 'int') {
    if (type.bits === 8) {
      const v = (Math.trunc(value) & 0xff);
      return type.signed && (v & 0x80) ? v - 0x100 : v;
    }
    if (type.bits === 16) {
      const v = Math.trunc(value) & 0xffff;
      return type.signed && (v & 0x8000) ? v - 0x10000 : v;
    }
    if (type.bits === 32) {
      const v = Math.trunc(value) >>> 0;
      return type.signed && (v & 0x80000000) ? v - 0x100000000 : v;
    }
  }
  if (type.kind === 'ptr') return Math.trunc(value) & 0xffff;
  return value;
}

export function parse(source) {
  const pre = preprocess(source);
  const tokens = lex(pre.code);
  let pos = 0;

  const typedefs = new Map([
    ['uint8', T.int(8, false)], ['int8', T.int(8, true)],
    ['uint16', T.int(16, false)], ['int16', T.int(16, true)],
    ['uint32', T.int(32, false)], ['int32', T.int(32, true)],
    ['uint64', T.int(32, false)], ['int64', T.int(32, true)],
    ['uint8_t', T.int(8, false)], ['int8_t', T.int(8, true)],
    ['uint16_t', T.int(16, false)], ['int16_t', T.int(16, true)],
    ['uint32_t', T.int(32, false)], ['int32_t', T.int(32, true)],
  ]);
  const enums = new Map();
  const functions = new Map(); // name -> {name, returnType, params, attrs, isStatic, line}
  const config = { fnosc: pre.config.fnosc, fnoscValue: null, alti2c: pre.config.alti2c };
  const items = [];

  const peek = (k = 0) => tokens[Math.min(pos + k, tokens.length - 1)];
  const at = (value, k = 0) => peek(k).value === value && (peek(k).type === 'op' || peek(k).type === 'id');
  const atId = (value, k = 0) => peek(k).type === 'id' && peek(k).value === value;
  const next = () => tokens[pos++];
  const expect = (value) => {
    const t = peek();
    if (t.value !== value) throw new CError(`Expected '${value}' but found '${t.value || 'end of file'}'`, t.line);
    return next();
  };
  const expectId = () => {
    const t = peek();
    if (t.type !== 'id') throw new CError(`Expected identifier but found '${t.value || 'end of file'}'`, t.line);
    return next();
  };
  const eat = (value) => { if (at(value)) { next(); return true; } return false; };

  function parseAttribute() {
    // current token is __attribute__
    const attrs = [];
    next();
    if (!at('(')) return attrs;
    let depth = 0;
    do {
      const t = next();
      if (t.value === '(') depth++;
      else if (t.value === ')') depth--;
      else if (t.type === 'id' && ['interrupt', 'auto_psv', 'shadow', 'inline'].includes(t.value)) attrs.push(t.value);
      if (t.type === 'eof') break;
    } while (depth > 0);
    return attrs;
  }

  function skipBalanced(open, close) {
    expect(open);
    let depth = 1;
    while (depth > 0 && peek().type !== 'eof') {
      const t = next();
      if (t.value === open) depth++;
      else if (t.value === close) depth--;
    }
  }

  function parseEnum() {
    next(); // enum
    if (peek().type === 'id') next(); // tag
    if (at('{')) {
      next();
      let value = 0;
      while (!at('}') && peek().type !== 'eof') {
        const name = expectId().value;
        if (eat('=')) {
          const e = parseAssignment();
          const v = constEval(e);
          if (v !== null) value = Math.trunc(v);
        }
        enums.set(name, value++);
        if (!eat(',')) break;
      }
      expect('}');
    }
  }

  function parseDeclSpecs() {
    const storage = { static: false, extern: false, inline: false, typedef: false };
    let signed = false, unsigned = false, longCount = 0, short = false;
    let base = null; // 'void' | 'char' | 'int' | 'float' | 'struct'
    let typedefType = null;
    const attrs = [];
    let sawType = false;
    while (true) {
      const t = peek();
      if (t.type !== 'id') break;
      const v = t.value;
      if (v === '__attribute__') { attrs.push(...parseAttribute()); continue; }
      if (v === '__extension__' || v === '__prog__' || v === '__sfr__' || v === '__packed__') { next(); continue; }
      if (STORAGE_WORDS[v]) { storage[STORAGE_WORDS[v]] = true; next(); continue; }
      if (QUALS.has(v) || v === 'const' || v === 'volatile') { next(); continue; }
      if (v === 'signed') { signed = true; next(); continue; }
      if (v === 'unsigned') { unsigned = true; next(); continue; }
      if (v === 'long') { longCount++; next(); sawType = true; continue; }
      if (v === 'short') { short = true; next(); sawType = true; continue; }
      if (v === 'char') { base = 'char'; sawType = true; next(); continue; }
      if (v === 'int') { base = base || 'int'; sawType = true; next(); continue; }
      if (v === 'void') { base = 'void'; sawType = true; next(); continue; }
      if (v === 'float' || v === 'double') { base = 'float'; sawType = true; next(); continue; }
      if (v === 'struct' || v === 'union') {
        next();
        if (peek().type === 'id') next();
        if (at('{')) skipBalanced('{', '}');
        base = 'struct'; sawType = true;
        continue;
      }
      if (v === 'enum') {
        parseEnum();
        base = 'int'; sawType = true;
        continue;
      }
      if (typedefs.has(v) && !sawType && !typedefType) {
        typedefType = typedefs.get(v);
        next();
        sawType = true;
        // allow qualifiers after typedef
        continue;
      }
      break;
    }
    let type;
    if (typedefType && !base && longCount === 0 && !short && !signed && !unsigned) type = typedefType;
    else if (base === 'void') type = T.void;
    else if (base === 'float') type = T.float;
    else if (base === 'struct') type = T.struct;
    else if (base === 'char') type = T.int(8, signed && !unsigned);
    else if (longCount > 0) type = T.int(32, !unsigned);
    else if (short) type = T.int(16, !unsigned);
    else if (sawType || !typedefType) type = T.int(16, !unsigned);
    else type = typedefType;
    return { type, storage, attrs };
  }

  function looksLikeType(k = 0) {
    const t = peek(k);
    if (t.type !== 'id') return false;
    return TYPE_WORDS.has(t.value) || t.value === 'const' || t.value === 'volatile' || t.value === 'struct' ||
      t.value === 'union' || t.value === 'enum' || typedefs.has(t.value);
  }

  function parseDeclarator(baseType, { abstract = false } = {}) {
    let type = baseType;
    let attrs = [];
    while (at('*')) {
      next();
      type = T.ptr(type);
      while (peek().type === 'id' && (QUALS.has(peek().value) || peek().value === 'const' || peek().value === 'volatile')) next();
    }
    let name = null;
    if (peek().type === 'id' && !CONFIG_CALLS.has(peek().value)) {
      name = next().value;
    } else if (peek().type === 'id' && abstract) {
      name = null;
    } else if (!abstract) {
      throw new CError(`Expected declarator name but found '${peek().value}'`, peek().line);
    }
    let params = null;
    let isFunction = false;
    if (at('(')) {
      isFunction = true;
      next();
      params = [];
      if (at(')')) { next(); }
      else if (atId('void') && at(')', 1)) { next(); next(); }
      else {
        while (!at(')') && peek().type !== 'eof') {
          const ds = parseDeclSpecs();
          let pname = null, ptype = ds.type;
          if (at(',') || at(')')) {
            pname = `arg${params.length}`;
          } else {
            const d = parseDeclarator(ds.type, { abstract: true });
            pname = d.name || `arg${params.length}`;
            ptype = d.type;
          }
          if (ptype.kind === 'array') ptype = T.ptr(ptype.elem);
          params.push({ name: pname, type: ptype, line: peek().line });
          if (!eat(',')) break;
          if (at('...')) { next(); break; }
        }
        expect(')');
      }
    }
    type = baseType; // pointer stars already wrapped? re-run carefully:
    // (handled below by tracking separately)
    return { name, type: null, params, isFunction, attrs, _base: baseType, _stars: [] };
  }

  // A cleaner declarator that supports pointer stars, name, function params and arrays in order.
  function parseDeclaratorFull(baseType, { abstract = false } = {}) {
    const stars = [];
    while (at('*')) {
      next();
      while (peek().type === 'id' && (QUALS.has(peek().value) || peek().value === 'const' || peek().value === 'volatile')) next();
      stars.push('*');
    }
    let type = baseType;
    for (let i = 0; i < stars.length; i++) type = T.ptr(type);
    // Note: `char *a, b` pointer applies to that declarator only.
    let name = null;
    if (peek().type === 'id') name = next().value;
    else if (!abstract) throw new CError(`Expected declarator name but found '${peek().value || 'end'}'`, peek().line);
    let params = null, isFunction = false;
    if (at('(')) {
      isFunction = true;
      next();
      params = [];
      if (at(')')) next();
      else if (atId('void') && at(')', 1)) { next(); next(); }
      else {
        while (!at(')') && peek().type !== 'eof') {
          const ds = parseDeclSpecs();
          let pname, ptype;
          if (at(',') || at(')')) { pname = `arg${params.length}`; ptype = ds.type; }
          else {
            const d = parseDeclaratorFull(ds.type, { abstract: true });
            pname = d.name || `arg${params.length}`;
            ptype = d.type;
          }
          if (ptype.kind === 'array') ptype = T.ptr(ptype.elem);
          params.push({ name: pname, type: ptype, line: peek().line });
          if (!eat(',')) break;
          if (at('...')) { next(); break; }
        }
        expect(')');
      }
    }
    while (at('[')) {
      next();
      let len = null;
      if (!at(']')) {
        const e = parseAssignment();
        const v = constEval(e);
        len = v === null ? null : Math.trunc(v);
        if (len === null) throw new CError('Array size must be a constant integer', peek().line);
      }
      expect(']');
      type = T.array(type, len);
    }
    return { name, type, params, isFunction };
  }

  function parseInitializer() {
    if (at('{')) {
      next();
      const items = [];
      while (!at('}') && peek().type !== 'eof') {
        items.push(parseInitializer());
        if (!eat(',')) break;
      }
      expect('}');
      return { kind: 'initList', items };
    }
    return parseAssignment();
  }

  function parseExternal() {
    // configuration macro call: _FOSCSEL(...) etc.
    if (peek().type === 'id' && CONFIG_CALLS.has(peek().value)) {
      const call = next().value;
      expect('(');
      const argTokens = [];
      let depth = 1;
      while (depth > 0 && peek().type !== 'eof') {
        const t = next();
        if (t.value === '(') depth++;
        else if (t.value === ')') { depth--; if (depth === 0) break; }
        argTokens.push(t);
      }
      eat(';');
      if (call === '_FOSCSEL') {
        const num = argTokens.find((t) => t.type === 'num');
        if (num) config.fnoscValue = Math.trunc(num.value) & 7;
      }
      return null;
    }
    const ds = parseDeclSpecs();
    if (at(';')) { next(); return null; }
    if (ds.storage.typedef) {
      while (true) {
        const d = parseDeclaratorFull(ds.type, { abstract: false });
        if (d.name) typedefs.set(d.name, d.type);
        if (!eat(',')) break;
      }
      expect(';');
      return null;
    }
    if (!ds.type) throw new CError('Expected a type', peek().line);
    const first = parseDeclaratorFull(ds.type, { abstract: false });
    if (first.isFunction) {
      let attrs = [...ds.attrs];
      while (atId('__attribute__')) attrs.push(...parseAttribute());
      const sig = {
        kind: 'func', name: first.name, returnType: first.type, params: first.params,
        attrs, isStatic: ds.storage.static, line: peek().line, body: null,
      };
      functions.set(first.name, sig);
      if (at(';')) { next(); return null; }
      if (at('{')) {
        sig.body = parseBlock();
        return sig;
      }
      throw new CError(`Expected function body or ';' for ${first.name}`, peek().line);
    }
    const decls = [];
    const addVar = (d) => {
      let init = null;
      if (eat('=')) init = parseInitializer();
      decls.push({ name: d.name, type: d.type, init, line: peek().line });
    };
    addVar(first);
    while (eat(',')) {
      const d = parseDeclaratorFull(ds.type, { abstract: false });
      addVar(d);
    }
    expect(';');
    return { kind: 'decl', storage: ds.storage, attrs: ds.attrs, decls, line: peek().line };
  }

  function parseBlock() {
    const open = expect('{');
    const items = [];
    while (!at('}') && peek().type !== 'eof') {
      if (isDeclStart()) items.push(parseLocalDecl());
      else items.push(parseStatement());
    }
    expect('}');
    return { kind: 'block', items, line: open.line };
  }

  function isDeclStart() {
    const t = peek();
    if (t.type !== 'id') return false;
    if (STORAGE_WORDS[t.value] || QUALS.has(t.value) || t.value === 'const' || t.value === 'volatile') return true;
    if (TYPE_WORDS.has(t.value)) {
      // expression statements can't start with type keywords
      return true;
    }
    if (t.value === '__attribute__' || t.value === '__extension__') return true;
    if (typedefs.has(t.value)) {
      // `uint8 x` is a declaration; `uint8` alone not an expression here, so safe
      return true;
    }
    return false;
  }

  function parseLocalDecl() {
    const ds = parseDeclSpecs();
    const decls = [];
    if (!at(';')) {
      while (true) {
        const d = parseDeclaratorFull(ds.type, { abstract: false });
        let init = null;
        if (eat('=')) init = parseInitializer();
        decls.push({ name: d.name, type: d.type, init, line: peek().line });
        if (!eat(',')) break;
      }
    }
    expect(';');
    if (ds.storage.typedef) {
      for (const d of decls) typedefs.set(d.name, d.type);
      return { kind: 'empty', line: decls[0]?.line || peek().line };
    }
    return { kind: 'decl', storage: ds.storage, decls, line: decls[0]?.line || peek().line };
  }

  function parseStatement() {
    const t = peek();
    if (at('{')) return parseBlock();
    if (at(';')) { next(); return { kind: 'empty', line: t.line }; }
    if (t.type === 'id') {
      switch (t.value) {
        case 'if': {
          next(); expect('('); const test = parseExpr(); expect(')');
          const cons = parseStatement();
          let alt = null;
          if (atId('else')) { next(); alt = parseStatement(); }
          return { kind: 'if', test, cons, alt, line: t.line };
        }
        case 'while': {
          next(); expect('('); const test = parseExpr(); expect(')');
          const body = parseStatement();
          return { kind: 'while', test, body, line: t.line };
        }
        case 'do': {
          next(); const body = parseStatement();
          if (!atId('while')) throw new CError("Expected 'while' after do body", peek().line);
          next(); expect('('); const test = parseExpr(); expect(')'); expect(';');
          return { kind: 'do', body, test, line: t.line };
        }
        case 'for': {
          next(); expect('(');
          let init = null;
          if (at(';')) next();
          else if (isDeclStart()) init = parseLocalDecl();
          else { init = { kind: 'expr', expr: parseExpr(), line: t.line }; expect(';'); }
          let test = null;
          if (!at(';')) test = parseExpr();
          expect(';');
          let update = null;
          if (!at(')')) update = parseExpr();
          expect(')');
          const body = parseStatement();
          return { kind: 'for', init, test, update, body, line: t.line };
        }
        case 'switch': {
          next(); expect('('); const expr = parseExpr(); expect(')');
          const body = parseStatement();
          return { kind: 'switch', expr, body, line: t.line };
        }
        case 'case': {
          next(); const expr = parseAssignment(); expect(':');
          const stmt = (!at('}') && !atId('case') && !atId('default')) ? parseStatement() : { kind: 'empty', line: t.line };
          return { kind: 'case', expr, stmt, line: t.line };
        }
        case 'default': {
          next(); expect(':');
          const stmt = (!at('}') && !atId('case') && !atId('default')) ? parseStatement() : { kind: 'empty', line: t.line };
          return { kind: 'default', stmt, line: t.line };
        }
        case 'break': next(); expect(';'); return { kind: 'break', line: t.line };
        case 'continue': next(); expect(';'); return { kind: 'continue', line: t.line };
        case 'return': {
          next();
          let expr = null;
          if (!at(';')) expr = parseExpr();
          expect(';');
          return { kind: 'return', expr, line: t.line };
        }
        case 'asm': {
          next(); expect('(');
          let s = '';
          if (peek().type === 'str') s = next().value;
          expect(')'); eat(';');
          return { kind: 'asm', text: s, line: t.line };
        }
        case 'goto': throw new CError('goto is not supported by the web compiler', t.line);
      }
    }
    const expr = parseExpr();
    expect(';');
    return { kind: 'expr', expr, line: t.line };
  }

  // ---- expressions
  function parseExpr() {
    let node = parseAssignment();
    while (at(',')) { next(); const right = parseAssignment(); node = { kind: 'bin', op: ',', left: node, right, line: node.line }; }
    return node;
  }

  function parseAssignment() {
    const left = parseConditional();
    const t = peek();
    if (t.type === 'op' && ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='].includes(t.value)) {
      next();
      const right = parseAssignment();
      return { kind: 'assign', op: t.value, left, right, line: t.line };
    }
    return left;
  }

  function parseConditional() {
    const test = parseBinary(1);
    if (at('?')) {
      next(); const cons = parseExpr(); expect(':'); const alt = parseConditional();
      return foldLiteral({ kind: 'cond', test, cons, alt, line: test.line });
    }
    return test;
  }

  const PREC = [
    ['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '<=', '>', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%'],
  ];
  function parseBinary(level) {
    if (level > PREC.length) return parseUnary();
    let left = parseBinary(level + 1);
    while (peek().type === 'op' && PREC[level - 1].includes(peek().value)) {
      const op = next().value;
      const right = parseBinary(level + 1);
      left = foldLiteral({ kind: 'bin', op, left, right, line: left.line });
    }
    return left;
  }

  function parseUnary() {
    const t = peek();
    if (t.type === 'op' && ['+', '-', '!', '~', '*', '&', '++', '--'].includes(t.value)) {
      next();
      const expr = parseUnary();
      if (t.value === '++' || t.value === '--') return { kind: 'update', op: t.value, prefix: true, expr, line: t.line };
      return foldLiteral({ kind: 'un', op: t.value, expr, line: t.line });
    }
    if (atId('sizeof')) {
      next();
      if (at('(') && looksLikeType(1)) {
        next(); const type = parseTypeName(); expect(')');
        return { kind: 'num', value: typeSize(type), float: false, line: t.line };
      }
      const expr = parseUnary();
      return { kind: 'sizeof', expr, line: t.line };
    }
    if (at('(') && looksLikeType(1)) {
      const save = pos;
      try {
        next();
        const type = parseTypeName();
        if (at(')')) {
          next();
          const expr = parseUnary();
          return foldLiteral({ kind: 'cast', type, expr, line: t.line });
        }
      } catch { /* not a cast */ }
      pos = save;
    }
    return parsePostfix();
  }

  function parseTypeName() {
    const ds = parseDeclSpecs();
    let type = ds.type;
    while (at('*')) { next(); type = T.ptr(type); }
    return type;
  }

  function parsePostfix() {
    let node = parsePrimary();
    while (true) {
      if (at('[')) {
        next(); const index = parseExpr(); expect(']');
        node = { kind: 'index', obj: node, index, line: node.line };
      } else if (at('(')) {
        next();
        const args = [];
        if (!at(')')) {
          do { args.push(parseAssignment()); } while (eat(','));
        }
        expect(')');
        node = { kind: 'call', callee: node, args, line: node.line };
      } else if (at('.')) {
        next(); const prop = expectId().value;
        node = { kind: 'member', obj: node, prop, arrow: false, line: node.line };
      } else if (at('->')) {
        next(); const prop = expectId().value;
        node = { kind: 'member', obj: node, prop, arrow: true, line: node.line };
      } else if (at('++') || at('--')) {
        const op = next().value;
        node = { kind: 'update', op, prefix: false, expr: node, line: node.line };
      } else break;
    }
    return node;
  }

  function parsePrimary() {
    const t = peek();
    if (t.type === 'num') {
      next();
      return { kind: 'num', value: t.value, float: t.isFloat, longSuffix: t.longSuffix, unsigned: t.unsigned, char: t.char, line: t.line };
    }
    if (t.type === 'str') {
      let s = '';
      while (peek().type === 'str') s += next().value;
      return { kind: 'str', value: s, line: t.line };
    }
    if (t.type === 'id') {
      next();
      if (enums.has(t.value)) return { kind: 'num', value: enums.get(t.value), float: false, line: t.line };
      return { kind: 'id', name: t.value, line: t.line };
    }
    if (at('(')) {
      next(); const e = parseExpr(); expect(')');
      return e;
    }
    throw new CError(`Unexpected token '${t.value || 'end of file'}'`, t.line);
  }

  function constEval(node) {
    if (!node) return null;
    if (node.kind === 'num') return node.value;
    if (node.kind === 'un' && node.expr) { const v = constEval(node.expr); if (v === null) return null; if (node.op === '-') return -v; if (node.op === '+') return v; if (node.op === '!') return v ? 0 : 1; if (node.op === '~') return ~v; return null; }
    if (node.kind === 'bin') {
      const a = constEval(node.left), b = constEval(node.right);
      if (a === null || b === null) return null;
      switch (node.op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': return b === 0 ? null : Math.trunc(a / b); case '%': return b === 0 ? null : a % b;
        case '<<': return a << b; case '>>': return a >> b;
        case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
        case '<': return a < b ? 1 : 0; case '<=': return a <= b ? 1 : 0;
        case '>': return a > b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
        default: return null;
      }
    }
    if (node.kind === 'cast') { const v = constEval(node.expr); return v === null ? null : convertConst(v, node.type); }
    if (node.kind === 'cond') { const c = constEval(node.test); if (c === null) return null; return constEval(c ? node.cons : node.alt); }
    return null;
  }

  // Parse the whole translation unit.
  while (peek().type !== 'eof') {
    const item = parseExternal();
    if (item) items.push(item);
  }

  return {
    kind: 'program', items, functions, config,
    warnings: pre.warnings,
    typedefs,
  };
}
