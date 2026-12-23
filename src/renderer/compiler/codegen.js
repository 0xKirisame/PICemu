// Semantic resolution + PIC24 code generation for the browser C subset compiler.

import { CError, typeSize, promoteType } from './parser.js';
import { Emitter, INST } from './emitter.js';
import { SFR_ADDR, SFR_BITS, SFR_ALIASES } from './pic24-sfr.js';

const T = {
  void: { kind: 'void' },
  int: (bits = 16, signed = true) => ({ kind: 'int', bits, signed }),
  ptr: (to) => ({ kind: 'ptr', to }),
  array: (elem, len) => ({ kind: 'array', elem, len }),
};
const U16 = T.int(16, false);
const I16 = T.int(16, true);
const U8 = T.int(8, false);
const PET = (t) => (t.kind === 'array' ? T.ptr(t.elem) : t);

const IRQ_BY_NAME = {
  _INT0Interrupt: 0, _IC1Interrupt: 1, _OC1Interrupt: 2, _T1Interrupt: 3,
  _IC2Interrupt: 5, _OC2Interrupt: 6, _T2Interrupt: 7, _T3Interrupt: 8,
  _SPI1ErrInterrupt: 9, _SPI1EInterrupt: 9, _SPI1Interrupt: 10,
  _U1RXInterrupt: 11, _U1TXInterrupt: 12, _ADC1Interrupt: 13,
  _SI2C1Interrupt: 16, _MI2C1Interrupt: 17, _CNInterrupt: 19,
  _INT1Interrupt: 20, _IC7Interrupt: 22, _IC8Interrupt: 23,
  _INT2Interrupt: 29, _U1ErrInterrupt: 65,
};

const DATA_START = 0x0a00;
const DATA_END = 0x0fff;
const STACK_LIMIT = 0x0a00;
const CODE_START = 0x0200;

const alignUp = (v, a) => (v + a - 1) & ~(a - 1);
const slotSize = (t) => (t && t.kind === 'array' ? typeSize(t) : (t && t.kind === 'int' && t.bits === 32 ? 4 : 2));

function evalConstNode(node) {
  if (!node) return null;
  switch (node.kind) {
    case 'num': return node.value;
    case 'un': {
      const v = evalConstNode(node.expr); if (v === null) return null;
      if (node.op === '-') return -v; if (node.op === '+') return v;
      if (node.op === '!') return v ? 0 : 1; if (node.op === '~') return ~(v | 0);
      return null;
    }
    case 'bin': {
      const a = evalConstNode(node.left), b = evalConstNode(node.right);
      if (a === null || b === null) return null;
      switch (node.op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': return b === 0 ? null : Math.trunc(a / b);
        case '%': return b === 0 ? null : a % b;
        case '<<': return a << b; case '>>': return a >> b;
        case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
        case '<': return a < b ? 1 : 0; case '<=': return a <= b ? 1 : 0;
        case '>': return a > b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
        case '&&': return a && b ? 1 : 0; case '||': return a || b ? 1 : 0;
        default: return null;
      }
    }
    case 'cast': {
      const v = evalConstNode(node.expr); if (v === null) return null;
      return convConst(v, node.type);
    }
    case 'cond': {
      const c = evalConstNode(node.test); if (c === null) return null;
      return evalConstNode(c ? node.cons : node.alt);
    }
    case 'sizeof': {
      return null;
    }
    default: return null;
  }
}

function convConst(v, type) {
  if (!type) return Math.trunc(v);
  if (type.kind === 'int') {
    if (type.bits === 8) { const x = Math.trunc(v) & 0xff; return type.signed && (x & 0x80) ? x - 0x100 : x; }
    if (type.bits === 16) { const x = Math.trunc(v) & 0xffff; return type.signed && (x & 0x8000) ? x - 0x10000 : x; }
    if (type.bits === 32) { const x = Math.trunc(v) >>> 0; return type.signed && (x & 0x80000000) ? x - 0x100000000 : x; }
  }
  if (type.kind === 'ptr') return Math.trunc(v) & 0xffff;
  return Math.trunc(v);
}

function flattenType(t) {
  if (!t) return T.int(16, true);
  if (t.kind === 'float') return T.int(16, true);
  return t;
}
function isLong(t) { return t && t.kind === 'int' && t.bits === 32; }
function isSigned(t) { return t && ((t.kind === 'int' && t.signed) || t.kind === 'int' && t.bits === 8 && t.signed); }
function isChar(t) { return t && t.kind === 'int' && t.bits === 8; }
function isPtr(t) { return t && t.kind === 'ptr'; }
function isArray(t) { return t && t.kind === 'array'; }

function usualType(a, b) {
  a = flattenType(PET(promoteType(a)));
  b = flattenType(PET(promoteType(b)));
  if (a.kind === 'ptr') return U16;
  if (b.kind === 'ptr') return U16;
  const ab = a.kind === 'int' ? a.bits : 16;
  const bb = b.kind === 'int' ? b.bits : 16;
  if (ab === 32 || bb === 32) {
    const sa = a.kind === 'int' ? a.signed : true;
    const sb = b.kind === 'int' ? b.signed : true;
    if (ab === 32 && bb === 32) return T.int(32, sa && sb);
    return T.int(32, ab === 32 ? sa : sb);
  }
  const sa = a.kind === 'int' ? a.signed : true;
  const sb = b.kind === 'int' ? b.signed : true;
  return T.int(16, sa && sb);
}

export function compileAst(program) {
  const warnings = [...(program.warnings || [])];
  const emitter = new Emitter();
  const globals = new Map();
  const initWords = new Map(); // word byte address -> 16-bit value
  const stringPool = new Map();
  let dataCursor = DATA_START;
  const allocatedSymbols = [];

  function alloc(size, align = 2) {
    dataCursor = alignUp(dataCursor, align);
    const addr = dataCursor;
    dataCursor += Math.max(1, size);
    if (dataCursor - 1 > DATA_END) throw new CError('Out of data RAM (2 KB device RAM)', 1);
    return addr;
  }

  function resolvedType(t, init) {
    if (t.kind === 'array' && t.len === null) {
      let len = 0;
      if (init && init.kind === 'str' && isChar(t.elem)) len = init.value.length + 1;
      else if (init && init.kind === 'initList') len = init.items.length;
      if (!len) throw new CError('Array size is required when there is no initializer', 1);
      return T.array(t.elem, len);
    }
    return t;
  }

  function writeInitBytes(type, init, bytes, base) {
    if (!init) return;
    if (type.kind === 'array') {
      const elem = type.elem;
      const es = typeSize(elem);
      if (isChar(elem) && init.kind === 'str') {
        for (let i = 0; i < type.len; i++) {
          const ch = i < init.value.length ? init.value.charCodeAt(i) : 0;
          bytes[base + i] = ch & 0xff;
        }
        return;
      }
      if (init.kind === 'initList') {
        for (let i = 0; i < Math.min(type.len, init.items.length); i++) {
          const item = init.items[i];
          if (isChar(elem)) {
            const v = evalConstNode(item);
            if (v === null) throw new CError('Array initializer must be a constant', item?.line || 1);
            bytes[base + i] = Math.trunc(v) & 0xff;
          } else {
            writeInitBytes(elem, item, bytes, base + i * es);
          }
        }
        return;
      }
      if (init.kind === 'num' || init.kind === 'un' || init.kind === 'bin') {
        writeInitBytes(elem, init, bytes, base);
        return;
      }
      return;
    }
    let expr = init;
    if (expr && expr.kind === 'initList') expr = expr.items[0] || { kind: 'num', value: 0 };
    if (expr && expr.kind === 'str') return; // pointer-to-string global not supported
    const v = evalConstNode(expr);
    if (v === null) throw new CError('Global/static initializer must be a constant expression', init?.line || 1);
    if (isLong(type)) {
      const u = Math.trunc(v) >>> 0;
      bytes[base] = u & 0xff; bytes[base + 1] = (u >> 8) & 0xff;
      bytes[base + 2] = (u >> 16) & 0xff; bytes[base + 3] = (u >> 24) & 0xff;
    } else if (isChar(type)) {
      const c = convConst(v, type);
      const w = c & 0xffff;
      bytes[base] = w & 0xff; bytes[base + 1] = (w >> 8) & 0xff;
    } else {
      const w = Math.trunc(v) & 0xffff;
      bytes[base] = w & 0xff; bytes[base + 1] = (w >> 8) & 0xff;
    }
  }

  function makeInitBytes(type, init) {
    const size = slotSize(type);
    const bytes = new Array(size).fill(0);
    writeInitBytes(type, init, bytes, 0);
    for (let i = 0; i < size; i += 2) {
      const wordAddr = i & ~1;
      const lo = bytes[i] ?? 0, hi = bytes[i + 1] ?? 0;
      const w = (lo | (hi << 8)) & 0xffff;
      if (w) initWords.set((init._addrBase || 0) + i, w);
    }
    return bytes;
  }

  function allocateGlobal(name, type, storage, init, line) {
    type = resolvedType(type, init);
    const size = slotSize(type);
    const addr = alloc(size, 2);
    const sym = { name, type, addr, size, kind: 'global' };
    if (init) {
      const size2 = slotSize(type);
      const bytes = new Array(size2).fill(0);
      writeInitBytes(type, init, bytes, 0);
      for (let i = 0; i < size2; i += 2) {
        const w = ((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8)) & 0xffff;
        if (w) initWords.set(addr + i, w);
      }
    }
    globals.set(name, sym);
    allocatedSymbols.push(sym);
    return sym;
  }

  // ---- pass 1: top-level globals
  for (const item of program.items) {
    if (item.kind === 'decl') {
      for (const d of item.decls) {
        if (item.storage.extern) continue;
        allocateGlobal(d.name, d.type, item.storage, d.init, d.line);
      }
    }
  }

  // ---- pass 2: local/static allocation + frame offsets + switch temps
  const functions = program.functions;

  function allocLocalsInStmt(stmt, ctx) {
    if (!stmt) return;
    switch (stmt.kind) {
      case 'block': for (const it of stmt.items) allocLocalsInStmt(it, ctx); break;
      case 'decl':
        for (const d of stmt.decls) {
          d.type = resolvedType(d.type, d.init);
          if (stmt.storage.static) {
            const sym = allocateGlobal(`.${ctx.name}.${d.name}.${ctx.seq++}`, d.type, stmt.storage, d.init, d.line);
            d.sym = sym; d.sym.isStaticLocal = true; d.name = d.name; // keep original lookup name separately
            sym.localName = d.name;
            // bind under local name in codegen; globals map has unique key
            globals.delete(`.${ctx.name}.${d.name}.${ctx.seq - 1}`);
          } else {
            const size = slotSize(d.type);
            ctx.offset = alignUp(ctx.offset, 2);
            const sym = { name: d.name, type: d.type, kind: 'local', offset: ctx.offset, size };
            ctx.offset += size;
            d.sym = sym;
          }
        }
        break;
      case 'if': allocLocalsInStmt(stmt.cons, ctx); allocLocalsInStmt(stmt.alt, ctx); break;
      case 'while': allocLocalsInStmt(stmt.body, ctx); break;
      case 'do': allocLocalsInStmt(stmt.body, ctx); break;
      case 'for': allocLocalsInStmt(stmt.init, ctx); allocLocalsInStmt(stmt.body, ctx); break;
      case 'switch': {
        const size = 4;
        ctx.offset = alignUp(ctx.offset, 2);
        stmt._tempOffset = ctx.offset;
        ctx.offset += size;
        allocLocalsInStmt(stmt.body, ctx);
        break;
      }
      case 'case': allocLocalsInStmt(stmt.stmt, ctx); break;
      case 'default': allocLocalsInStmt(stmt.stmt, ctx); break;
      default: break;
    }
  }

  for (const item of program.items) {
    if (item.kind !== 'func' || !item.body) continue;
    item._isInterrupt = item.attrs?.includes('interrupt') || item.name in IRQ_BY_NAME;
    item._irq = IRQ_BY_NAME[item.name];
    let totalParams = 0;
    for (const p of item.params) totalParams += slotSize(p.type);
    let running = 0;
    for (const p of item.params) {
      const size = slotSize(p.type);
      const offset = -(totalParams + 6) + running;
      p.sym = { name: p.name, type: p.type, kind: 'param', offset, size };
      running += size;
    }
    const ctx = { name: item.name, offset: 0, seq: 0 };
    allocLocalsInStmt(item.body, ctx);
    item._frameSize = alignUp(ctx.offset, 2);
  }

  // ---- pass 3: string literals
  function allocString(node) {
    const val = node.value;
    if (stringPool.has(val)) { node._addr = stringPool.get(val); return; }
    const bytes = [...val].map((c) => c.charCodeAt(0));
    bytes.push(0);
    const addr = alloc(bytes.length, 2);
    const padded = alignUp(bytes.length, 2);
    for (let i = 0; i < padded; i += 2) {
      const w = ((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8)) & 0xffff;
      if (w) initWords.set(addr + i, w);
    }
    stringPool.set(val, addr);
    node._addr = addr;
  }
  function scanExprStrings(e) {
    if (!e) return;
    if (e.kind === 'str') { allocString(e); return; }
    switch (e.kind) {
      case 'un': scanExprStrings(e.expr); break;
      case 'update': scanExprStrings(e.expr); break;
      case 'bin': scanExprStrings(e.left); scanExprStrings(e.right); break;
      case 'assign': scanExprStrings(e.left); scanExprStrings(e.right); break;
      case 'cond': scanExprStrings(e.test); scanExprStrings(e.cons); scanExprStrings(e.alt); break;
      case 'call': for (const a of e.args) scanExprStrings(a); if (e.callee.kind !== 'id') scanExprStrings(e.callee); break;
      case 'index': scanExprStrings(e.obj); scanExprStrings(e.index); break;
      case 'member': scanExprStrings(e.obj); break;
      case 'cast': scanExprStrings(e.expr); break;
      case 'sizeof': if (!e.type) scanExprStrings(e.expr); break;
      default: break;
    }
  }
  function scanStmtStrings(s) {
    if (!s) return;
    switch (s.kind) {
      case 'block': for (const it of s.items) scanStmtStrings(it); break;
      case 'decl': for (const d of s.decls) if (d.init) scanExprStrings(d.init); break;
      case 'expr': scanExprStrings(s.expr); break;
      case 'if': scanExprStrings(s.test); scanStmtStrings(s.cons); scanStmtStrings(s.alt); break;
      case 'while': scanExprStrings(s.test); scanStmtStrings(s.body); break;
      case 'do': scanStmtStrings(s.body); scanExprStrings(s.test); break;
      case 'for': scanStmtStrings(s.init); scanExprStrings(s.test); scanExprStrings(s.update); scanStmtStrings(s.body); break;
      case 'switch': scanExprStrings(s.expr); scanStmtStrings(s.body); break;
      case 'case': scanExprStrings(s.expr); scanStmtStrings(s.stmt); break;
      case 'default': scanStmtStrings(s.stmt); break;
      case 'return': scanExprStrings(s.expr); break;
      default: break;
    }
  }
  for (const item of program.items) {
    if (item.kind === 'func' && item.body) scanStmtStrings(item.body);
  }
  // string literals in global initializers (not supported as pointers, but scan to avoid missing)

  // =====================================================================================
  // Code generation
  // =====================================================================================
  const e = emitter;
  let curFunc = null;
  let scopes = [];
  let breakStack = [];
  let continueStack = [];
  let returnLabel = null;
  let labelSeq = 0;
  const newLabel = (p = 'L') => `.${p}${labelSeq++}`;

  const setLine = (line) => { if (line) e.setLine(line); };

  function beginScope() { scopes.push(new Map()); }
  function endScope() { scopes.pop(); }
  function bind(name, sym) { scopes[scopes.length - 1].set(name, sym); }
  function findSym(name) {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].has(name)) return scopes[i].get(name);
    }
    return globals.get(name) || null;
  }

  function resolveIdent(name, line) {
    const sym = findSym(name);
    if (sym) return sym;
    if (Object.prototype.hasOwnProperty.call(SFR_ALIASES, name)) {
      const al = SFR_ALIASES[name];
      const regName = `${al.reg}bits`;
      const reg = SFR_BITS[regName];
      const f = reg?.fields?.[al.field];
      if (reg && f) {
        return { kind: 'bitfield', name, addr: reg.addr, bit: f.bit, width: f.width, type: U16 };
      }
    }
    if (Object.prototype.hasOwnProperty.call(SFR_ADDR, name)) {
      return { kind: 'sfr', name, addr: SFR_ADDR[name], type: U16 };
    }
    throw new CError(`Unknown identifier '${name}'`, line);
  }

  function lvalueOf(expr) {
    switch (expr.kind) {
      case 'id': {
        const sym = resolveIdent(expr.name, expr.line);
        if (sym.kind === 'bitfield' || sym.kind === 'sfr') return sym;
        return { kind: sym.kind === 'global' ? 'global' : sym.kind, sym, type: sym.type };
      }
      case 'un':
        if (expr.op === '*') {
          const pt = typeOf(expr.expr);
          if (!isPtr(pt)) throw new CError('Dereference of a non-pointer', expr.line);
          return { kind: 'indirect', expr, type: pt.to };
        }
        break;
      case 'index': {
        const bt = typeOf(expr.obj);
        let elem = null;
        if (isArray(bt)) elem = bt.elem;
        else if (isPtr(bt)) elem = bt.to;
        else throw new CError('Subscript on a non-array/pointer', expr.line);
        return { kind: 'indirect', expr, type: elem };
      }
      case 'member': {
        if (!expr.arrow && expr.obj.kind === 'id' && SFR_BITS[expr.obj.name]) {
          const reg = SFR_BITS[expr.obj.name];
          const f = reg.fields[expr.prop];
          if (!f) throw new CError(`Unknown bitfield '${expr.obj.name}.${expr.prop}'`, expr.line);
          return { kind: 'bitfield', name: `${expr.obj.name}.${expr.prop}`, addr: reg.addr, bit: f.bit, width: f.width, type: U16 };
        }
        throw new CError('Only SFR bitfields are supported for struct member access', expr.line);
      }
      default: break;
    }
    throw new CError('Expression is not assignable', expr.line || 1);
  }

  function typeOf(expr) {
    if (!expr) return T.void;
    switch (expr.kind) {
      case 'num': {
        if (expr.float || expr.value === undefined) return { kind: 'float' };
        const bits = expr.longSuffix || Math.abs(expr.value) > 65535 ? 32 : 16;
        return T.int(bits, !expr.unsigned);
      }
      case 'str': return T.ptr(U8);
      case 'id': {
        const sym = resolveIdent(expr.name, expr.line);
        if (sym.type && isArray(sym.type)) return T.ptr(sym.type.elem);
        return sym.type || U16;
      }
      case 'cast': return expr.type;
      case 'sizeof': return U16;
      case 'un': {
        if (expr.op === '*') {
          const pt = typeOf(expr.expr);
          if (!isPtr(pt)) throw new CError('Dereference of a non-pointer', expr.line);
          return pt.to;
        }
        if (expr.op === '&') return T.ptr(lvalueType(expr.expr));
        if (expr.op === '!') return I16;
        return flattenType(promoteType(typeOf(expr.expr)));
      }
      case 'update': return lvalueType(expr.expr);
      case 'assign': return lvalueType(expr.left);
      case 'cond': return usualType(typeOf(expr.cons), typeOf(expr.alt));
      case 'call': {
        if (expr.callee.kind === 'id') {
          const name = expr.callee.name;
          if (name.startsWith('__builtin')) return name === '__builtin_pwrsav' ? T.void : I16;
          const fn = functions.get(name);
          if (fn) return fn.returnType;
          if (['init_LCD', 'print_string_xy', 'write_command', 'gotoxy', 'print_char'].includes(name)) return I16;
          throw new CError(`Undefined function '${name}'`, expr.line);
        }
        throw new CError('Indirect calls are not supported', expr.line);
      }
      case 'index': {
        const bt = typeOf(expr.obj);
        if (isArray(bt)) return bt.elem;
        if (isPtr(bt)) return bt.to;
        throw new CError('Subscript on a non-array/pointer', expr.line);
      }
      case 'member': {
        const lv = lvalueOf(expr);
        return lv.type;
      }
      case 'bin': {
        if (expr.op === ',') return typeOf(expr.right);
        if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(expr.op)) return I16;
        if (expr.op === '<<' || expr.op === '>>') return flattenType(promoteType(typeOf(expr.left)));
        const lt = typeOf(expr.left), rt = typeOf(expr.right);
        if (isPtr(lt) && isPtr(rt) && expr.op === '-') return I16;
        if (isPtr(lt) && !isPtr(rt) && (expr.op === '+' || expr.op === '-')) return lt;
        if (!isPtr(lt) && isPtr(rt) && expr.op === '+') return rt;
        return usualType(lt, rt);
      }
      default: return U16;
    }
  }
  function lvalueType(expr) {
    const lv = lvalueOf(expr);
    return lv.type;
  }

  const isBoolShiftConst = (node) => node && node.kind === 'num' && !node.float;

  function emitLoadConst(v, type) {
    if (isLong(type)) {
      const n = Math.trunc(v);
      const lo = n & 0xffff, hi = (n >> 16) & 0xffff;
      e.emit(INST.movLit(lo, 0), `mov #0x${lo.toString(16)}, W0`);
      e.emit(INST.movLit(hi, 1), `mov #0x${hi.toString(16)}, W1`);
    } else {
      const n = Math.trunc(v) & 0xffff;
      e.emit(INST.movLit(n, 0), `mov #0x${n.toString(16)}, W0`);
    }
  }

  function emitMoveReg(ns, nd) { e.emit(INST.movW(ns, nd), `mov W${ns}, W${nd}`); }

  function emitPushValue(type) {
    if (isLong(type)) {
      e.emit(INST.pushReg(0), 'push W0');
      e.emit(INST.pushReg(1), 'push W1');
    } else {
      e.emit(INST.pushReg(0), 'push W0');
    }
  }
  function emitPopValue(type, loReg = 2, hiReg = 3) {
    if (isLong(type)) {
      e.emit(INST.popReg(hiReg), `pop W${hiReg}`);
      e.emit(INST.popReg(loReg), `pop W${loReg}`);
    } else {
      e.emit(INST.popReg(loReg), `pop W${loReg}`);
    }
  }

  function emitAndConst(mask, reg = 0) {
    mask &= 0xffff;
    if (mask === 0xffff) return;
    if (mask <= 0x3ff) {
      e.emit(INST.andImm(mask, reg), `and #0x${mask.toString(16)}, W${reg}`);
    } else {
      e.emit(INST.movLit(mask, 1), `mov #0x${mask.toString(16)}, W1`);
      e.emit(INST.aluReg(12, reg, 1, reg), `and W${reg}, W1, W${reg}`);
    }
  }
  function emitOrReg(wb, ws, wd) { e.emit(INST.aluReg(14, wb, ws, wd), `ior W${wb}, W${ws}, W${wd}`); }

  // Conversion of a value currently in W0(/W1) from `from` to `to`.
  function convertValue(from, to) {
    if (!to || to.kind === 'void' || !from) return;
    const tf = flattenType(from), tt = to;
    if (tt.kind === 'ptr' || tt.kind === 'struct') return;
    if (tt.kind === 'float') return;
    if (tt.kind !== 'int') return;
    if (tt.bits === 32) {
      if (isLong(tf)) return;
      if (isChar(tf)) {
        // W0 is already canonical (zero/sign extended) because loads normalize char
        if (isSigned(tf)) {
          emitMoveReg(0, 1);
          e.emit(INST.shiftImm('asr', 1, 15, 1), 'asr W1, #15, W1');
        } else {
          e.emit(INST.movLit(0, 1), 'mov #0, W1');
        }
        return;
      }
      if (isPtr(tf)) { e.emit(INST.movLit(0, 1), 'mov #0, W1'); return; }
      if (tf.kind === 'int' && tf.signed) {
        emitMoveReg(0, 1);
        e.emit(INST.shiftImm('asr', 1, 15, 1), 'asr W1, #15, W1');
      } else {
        e.emit(INST.movLit(0, 1), 'mov #0, W1');
      }
      return;
    }
    if (tt.bits === 16) {
      // long -> int: low word is already in W0
      return;
    }
    if (tt.bits === 8) {
      if (tt.signed) e.emit(INST.se(0, 0), 'se W0, W0');
      else e.emit(INST.ze(0, 0), 'ze W0, W0');
    }
  }

  function emitLValueAddress(expr) {
    // puts byte address of an lvalue expression in W0 (for & and array decay)
    const lv = lvalueOf(expr);
    if (lv.kind === 'local' || lv.kind === 'param') {
      emitMoveReg(14, 0);
      if (lv.sym.offset > 0) e.emit(INST.addImm(lv.sym.offset, 0), `add #${lv.sym.offset}, W0`);
      else if (lv.sym.offset < 0) e.emit(INST.subImm(-lv.sym.offset, 0), `sub #${-lv.sym.offset}, W0`);
      return;
    }
    if (lv.kind === 'global') { e.emit(INST.movLit(lv.sym.addr, 0), `mov #0x${lv.sym.addr.toString(16)}, W0`); return; }
    if (lv.kind === 'sfr') { e.emit(INST.movLit(lv.addr, 0), `mov #0x${lv.addr.toString(16)}, W0`); return; }
    if (lv.kind === 'indirect') { emitIndirectAddress(lv.expr); return; }
    throw new CError('Cannot take the address of a bitfield', expr.line);
  }

  function emitIndirectAddress(expr) {
    if (expr.kind === 'index') {
      const bt = typeOf(expr.obj);
      const elem = isArray(bt) ? bt.elem : bt.to;
      // base pointer
      if (expr.obj.kind === 'id') {
        const sym = resolveIdent(expr.obj.name, expr.obj.line);
        if (sym.type && isArray(sym.type)) emitLValueAddress(expr.obj);
        else genValue(expr.obj);
      } else genValue(expr.obj);
      e.emit(INST.pushReg(0), 'push W0');
      genValue(expr.index);
      const es = typeSize(elem);
      if (es === 2) e.emit(INST.shiftImm('sl', 0, 1, 0), 'sl W0, #1, W0');
      else if (es === 4) e.emit(INST.shiftImm('sl', 0, 2, 0), 'sl W0, #2, W0');
      e.emit(INST.popReg(1), 'pop W1');
      e.emit(INST.aluReg(8, 1, 0, 0), 'add W1, W0, W0');
      return;
    }
    if (expr.kind === 'un' && expr.op === '*') {
      genValue(expr.expr);
      return;
    }
    throw new CError('Invalid indirect addressing expression', expr.line || 1);
  }

  function loadLValue(lv) {
    const type = lv.type;
    if (lv.kind === 'local' || lv.kind === 'param') {
      const off = lv.sym.offset;
      if (isLong(type)) {
        e.emit(INST.movLoadOffset(14, 0, off), `mov [W14${off >= 0 ? '+' : ''}${off}], W0`);
        e.emit(INST.movLoadOffset(14, 1, off + 2), `mov [W14+${off + 2}], W1`);
      } else {
        e.emit(INST.movLoadOffset(14, 0, off), `mov [W14${off >= 0 ? '+' : ''}${off}], W0`);
      }
      return;
    }
    if (lv.kind === 'global') {
      e.emit(INST.movF(lv.sym.addr, 0), `mov 0x${lv.sym.addr.toString(16)}, W0`);
      if (isLong(type)) e.emit(INST.movF(lv.sym.addr + 2, 1), `mov 0x${(lv.sym.addr + 2).toString(16)}, W1`);
      return;
    }
    if (lv.kind === 'sfr') {
      e.emit(INST.movF(lv.addr, 0), `mov 0x${lv.addr.toString(16)}, W0`);
      return;
    }
    if (lv.kind === 'bitfield') {
      e.emit(INST.movF(lv.addr, 0), `mov 0x${lv.addr.toString(16)}, W0`);
      if (lv.bit > 0) e.emit(INST.shiftImm('lsr', 0, lv.bit, 0), `lsr W0, #${lv.bit}, W0`);
      const mask = lv.width >= 16 ? 0xffff : ((1 << lv.width) - 1);
      emitAndConst(mask, 0);
      return;
    }
    if (lv.kind === 'indirect') {
      emitIndirectAddress(lv.expr);
      emitMoveReg(0, 4);
      if (isChar(type)) {
        e.emit(INST.movLoadIndirect(4, 0, 1), 'mov.b [W4], W0');
        e.emit(type.signed ? INST.se(0, 0) : INST.ze(0, 0), type.signed ? 'se W0, W0' : 'ze W0, W0');
      } else if (isLong(type)) {
        e.emit(INST.movLoadIndirect(4, 0, 0), 'mov [W4], W0');
        e.emit(INST.movLoadOffset(4, 1, 2, 0), 'mov [W4+2], W1');
      } else {
        e.emit(INST.movLoadIndirect(4, 0, 0), 'mov [W4], W0');
      }
      return;
    }
    throw new CError('Unsupported lvalue', 1);
  }

  function storeDirect(lv, type) {
    // value in W0 (/W1); expression result stays in W0(/W1) for vars, bitfield restores it
    if (lv.kind === 'local' || lv.kind === 'param') {
      const off = lv.sym.offset;
      if (isLong(type)) {
        e.emit(INST.movStoreOffset(0, 14, off), `mov W0, [W14${off >= 0 ? '+' : ''}${off}]`);
        e.emit(INST.movStoreOffset(1, 14, off + 2), `mov W1, [W14+${off + 2}]`);
      } else {
        e.emit(INST.movStoreOffset(0, 14, off), `mov W0, [W14${off >= 0 ? '+' : ''}${off}]`);
      }
      return;
    }
    if (lv.kind === 'global') {
      e.emit(INST.movToF(0, lv.sym.addr), `mov W0, 0x${lv.sym.addr.toString(16)}`);
      if (isLong(type)) e.emit(INST.movToF(1, lv.sym.addr + 2), `mov W1, 0x${(lv.sym.addr + 2).toString(16)}`);
      return;
    }
    if (lv.kind === 'sfr') {
      e.emit(INST.movToF(0, lv.addr), `mov W0, 0x${lv.addr.toString(16)}`);
      return;
    }
    if (lv.kind === 'bitfield') {
      const mask = lv.width >= 16 ? 0xffff : ((1 << lv.width) - 1);
      emitAndConst(mask, 0);
      emitMoveReg(0, 2); // saved unshifted result
      emitMoveReg(0, 3); // shifted copy
      if (lv.bit > 0) e.emit(INST.shiftImm('sl', 3, lv.bit, 3), `sl W3, #${lv.bit}, W3`);
      e.emit(INST.movF(lv.addr, 0), `mov 0x${lv.addr.toString(16)}, W0`);
      const inv = (~(mask << lv.bit)) & 0xffff;
      e.emit(INST.movLit(inv, 1), `mov #0x${inv.toString(16)}, W1`);
      e.emit(INST.aluReg(12, 0, 1, 0), 'and W0, W1, W0');
      emitOrReg(3, 0, 0);
      e.emit(INST.movToF(0, lv.addr), `mov W0, 0x${lv.addr.toString(16)}`);
      emitMoveReg(2, 0); // expression value is the field value
      return;
    }
    throw new CError('Unsupported store target', 1);
  }

  function storeIndirectAtW4(type) {
    if (isChar(type)) {
      e.emit(INST.movStoreIndirect(0, 4, 1), 'mov.b W0, [W4]');
    } else if (isLong(type)) {
      e.emit(INST.movStoreIndirect(0, 4, 0), 'mov W0, [W4]');
      e.emit(INST.movStoreOffset(1, 4, 2, 0), 'mov W1, [W4+2]');
    } else {
      e.emit(INST.movStoreIndirect(0, 4, 0), 'mov W0, [W4]');
    }
  }

  function emitBranchIfValue(expr, sense, target) {
    // branch to target if truthiness of expr equals sense (true/false)
    const t = typeOf(expr);
    genValue(expr);
    if (isLong(t)) {
      emitOrReg(1, 0, 2); // W2 = W1 | W0
      e.emit(INST.movLit(0, 3), 'mov #0, W3');
      e.emit(INST.cp(2, 3), 'cp W2, W3');
    } else {
      e.emit(INST.movLit(0, 1), 'mov #0, W1');
      e.emit(INST.cp(0, 1), 'cp W0, W1');
    }
    e.braLabel(sense ? 'nz' : 'z', target);
  }

  function emitBinaryArith(op, type) {
    // left in W2 (/W3), right in W0 (/W1), result in W0 (/W1)
    if (isLong(type)) {
      if (op === '+') {
        e.emit(INST.aluReg(8, 2, 0, 0), 'add W2, W0, W0');
        e.emit(INST.aluReg(9, 3, 1, 1), 'addc W3, W1, W1');
      } else if (op === '-') {
        e.emit(INST.aluReg(10, 2, 0, 0), 'sub W2, W0, W0');
        e.emit(INST.aluReg(11, 3, 1, 1), 'subb W3, W1, W1');
      } else if (op === '&') {
        e.emit(INST.aluReg(12, 2, 0, 0), 'and W2, W0, W0');
        e.emit(INST.aluReg(12, 3, 1, 1), 'and W3, W1, W1');
      } else if (op === '|') {
        e.emit(INST.aluReg(14, 2, 0, 0), 'ior W2, W0, W0');
        e.emit(INST.aluReg(14, 3, 1, 1), 'ior W3, W1, W1');
      } else if (op === '^') {
        e.emit(INST.aluReg(13, 2, 0, 0), 'xor W2, W0, W0');
        e.emit(INST.aluReg(13, 3, 1, 1), 'xor W3, W1, W1');
      } else if (op === '*') {
        // low 32 bits of (W3:W2) * (W1:W0)
        e.emit(INST.mul(0, 0, 2, 0, 6), 'mul.uu W2, W0, W6');   // W6:W7 = W2*W0
        e.emit(INST.mul(0, 0, 2, 1, 8), 'mul.uu W2, W1, W8');   // W8:W9 = W2*W1
        e.emit(INST.mul(0, 0, 3, 0, 10), 'mul.uu W3, W0, W10'); // W10:W11 = W3*W0
        emitMoveReg(6, 0);
        e.emit(INST.aluReg(8, 7, 8, 1), 'add W7, W8, W1');
        e.emit(INST.aluReg(8, 1, 10, 1), 'add W1, W10, W1');
      } else if (op === '/' || op === '%') {
        // 32-bit dividend in W6:W5, 16-bit divisor in W7; quotient fits 16 bits (CEN318/simple demo)
        emitMoveReg(2, 5);
        emitMoveReg(3, 6);
        emitMoveReg(0, 7);
        e.emit(INST.repeat(17), 'repeat #17');
        e.emit(INST.div(!type.signed, 5, 7, 1, 6), `div.${type.signed ? 's' : 'u'}d W6:W5, W7`);
        if (op === '/') {
          if (type.signed) { emitMoveReg(0, 1); e.emit(INST.shiftImm('asr', 1, 15, 1), 'asr W1, #15, W1'); }
          else e.emit(INST.movLit(0, 1), 'mov #0, W1');
        } else {
          emitMoveReg(1, 0);
          if (type.signed) { emitMoveReg(0, 1); e.emit(INST.shiftImm('asr', 1, 15, 1), 'asr W1, #15, W1'); }
          else e.emit(INST.movLit(0, 1), 'mov #0, W1');
        }
      } else {
        throw new CError(`Unsupported 32-bit operator '${op}'`, 1);
      }
      return;
    }
    // 16-bit operations
    if (op === '+') e.emit(INST.aluReg(8, 2, 0, 0), 'add W2, W0, W0');
    else if (op === '-') e.emit(INST.aluReg(10, 2, 0, 0), 'sub W2, W0, W0');
    else if (op === '&') e.emit(INST.aluReg(12, 2, 0, 0), 'and W2, W0, W0');
    else if (op === '|') e.emit(INST.aluReg(14, 2, 0, 0), 'ior W2, W0, W0');
    else if (op === '^') e.emit(INST.aluReg(13, 2, 0, 0), 'xor W2, W0, W0');
    else if (op === '*') {
      const sg = type.signed;
      e.emit(INST.mul(sg, sg, 2, 0, 0), sg ? 'mul.ss W2, W0, W0' : 'mul.uu W2, W0, W0');
    } else if (op === '/' || op === '%') {
      emitMoveReg(0, 3);
      e.emit(INST.repeat(17), 'repeat #17');
      e.emit(INST.div(!type.signed, 2, 3, 0), `div.${type.signed ? 's' : 'u'} W2, W3`);
      if (op === '%') emitMoveReg(1, 0);
    } else throw new CError(`Unsupported operator '${op}'`, 1);
  }

  function emitLongShift(kind, n) {
    // value in W0:W1, result in W0:W1; kind: 'sl' | 'lsr' | 'asr'
    n = Math.trunc(n);
    if (n <= 0) return;
    if (n >= 32) {
      if (kind === 'asr') {
        emitMoveReg(1, 0);
        e.emit(INST.shiftImm('asr', 0, 15, 0), 'asr W0, #15, W0');
        emitMoveReg(0, 1);
      } else {
        e.emit(INST.movLit(0, 0), 'mov #0, W0');
        e.emit(INST.movLit(0, 1), 'mov #0, W1');
      }
      return;
    }
    if (n === 16) {
      if (kind === 'sl') { emitMoveReg(0, 1); e.emit(INST.movLit(0, 0), 'mov #0, W0'); }
      else if (kind === 'lsr') { emitMoveReg(1, 0); e.emit(INST.movLit(0, 1), 'mov #0, W1'); }
      else {
        emitMoveReg(1, 2);
        e.emit(INST.shiftImm('asr', 2, 15, 1), 'asr W2, #15, W1');
        emitMoveReg(2, 0);
      }
      return;
    }
    if (n < 16) {
      emitMoveReg(1, 3); // old high
      emitMoveReg(0, 2); // old low
      if (kind === 'sl') {
        e.emit(INST.shiftImm('lsr', 2, 16 - n, 4), 'lsr W2, #x, W4');
        e.emit(INST.shiftImm('sl', 3, n, 1), 'sl W3, #n, W1');
        emitOrReg(1, 4, 1);
        e.emit(INST.shiftImm('sl', 2, n, 0), 'sl W2, #n, W0');
      } else if (kind === 'lsr') {
        e.emit(INST.shiftImm('lsr', 3, n, 1), 'lsr W3, #n, W1');
        e.emit(INST.shiftImm('sl', 3, 16 - n, 4), 'sl W3, #x, W4');
        e.emit(INST.shiftImm('lsr', 2, n, 0), 'lsr W2, #n, W0');
        emitOrReg(0, 4, 0);
      } else {
        e.emit(INST.shiftImm('asr', 3, n, 1), 'asr W3, #n, W1');
        e.emit(INST.shiftImm('sl', 3, 16 - n, 4), 'sl W3, #x, W4');
        e.emit(INST.shiftImm('lsr', 2, n, 0), 'lsr W2, #n, W0');
        emitOrReg(0, 4, 0);
      }
      return;
    }
    // 17..31
    const k = n - 16;
    if (kind === 'sl') {
      emitMoveReg(0, 1);
      e.emit(INST.shiftImm('sl', 1, k, 1), 'sl W1, #k, W1');
      e.emit(INST.movLit(0, 0), 'mov #0, W0');
    } else if (kind === 'lsr') {
      emitMoveReg(1, 0);
      e.emit(INST.shiftImm('lsr', 0, k, 0), 'lsr W0, #k, W0');
      e.emit(INST.movLit(0, 1), 'mov #0, W1');
    } else {
      emitMoveReg(1, 3);
      e.emit(INST.shiftImm('asr', 3, k, 0), 'asr W3, #k, W0');
      e.emit(INST.shiftImm('asr', 3, 15, 1), 'asr W3, #15, W1');
    }
  }

  function emit16Shift(kind, n) {
    n = Math.trunc(n);
    if (n <= 0) return;
    if (n >= 16) {
      if (kind === 'asr') e.emit(INST.shiftImm('asr', 0, 15, 0), 'asr W0, #15, W0');
      else e.emit(INST.movLit(0, 0), 'mov #0, W0');
    } else {
      e.emit(INST.shiftImm(kind, 0, n, 0), `${kind} W0, #${n}, W0`);
    }
  }

  function genCompare(op, left, right) {
    const lt = typeOf(left), rt = typeOf(right);
    const isPtrCmp = isPtr(lt) || isPtr(rt);
    const common = isPtrCmp ? U16 : usualType(lt, rt);
    const signed = !isPtrCmp && common.kind === 'int' && common.signed;
    setLine(left.line || left.line);
    genValue(left);
    convertValue(lt, common);
    emitPushValue(common);
    genValue(right);
    convertValue(rt, common);
    if (isLong(common)) {
      emitPopValue(common, 2, 3); // left low W2, high W3; right W0/W1
      const trueL = newLabel('cmpT'), falseL = newLabel('cmpF'), endL = newLabel('cmpE');
      if (op === '==' || op === '!=') {
        e.emit(INST.aluReg(13, 2, 0, 4), 'xor W2, W0, W4');
        e.emit(INST.aluReg(13, 3, 1, 5), 'xor W3, W1, W5');
        emitOrReg(4, 5, 4);
        e.emit(INST.movLit(0, 6), 'mov #0, W6');
        e.emit(INST.cp(4, 6), 'cp W4, W6');
        e.braLabel(op === '==' ? 'z' : 'nz', trueL);
        e.braLabel('always', falseL);
      } else {
        const hiCond = signed
          ? { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' }[op]
          : { '<': 'ltu', '<=': 'leu', '>': 'gtu', '>=': 'geu' }[op];
        const loCond = { '<': 'ltu', '<=': 'leu', '>': 'gtu', '>=': 'geu' }[op];
        const hiNeq = newLabel('cmpH');
        e.emit(INST.cp(3, 1), 'cp W3, W1');
        e.braLabel('nz', hiNeq);
        e.emit(INST.cp(2, 0), 'cp W2, W0');
        e.braLabel(loCond, trueL);
        e.braLabel('always', falseL);
        e.label(hiNeq);
        e.braLabel(hiCond, trueL);
        e.braLabel('always', falseL);
      }
      e.label(trueL);
      e.emit(INST.movLit(1, 0), 'mov #1, W0');
      e.braLabel('always', endL);
      e.label(falseL);
      e.emit(INST.movLit(0, 0), 'mov #0, W0');
      e.label(endL);
      return;
    }
    // 16-bit compare
    e.emit(INST.popReg(2), 'pop W2');
    e.emit(INST.cp(2, 0), 'cp W2, W0');
    const condFor = {
      '==': 'z', '!=': 'nz',
      '<': signed ? 'lt' : 'ltu', '<=': signed ? 'le' : 'leu',
      '>': signed ? 'gt' : 'gtu', '>=': signed ? 'ge' : 'geu',
    }[op];
    const trueL = newLabel('cmpT'), endL = newLabel('cmpE');
    e.braLabel(condFor, trueL);
    e.emit(INST.movLit(0, 0), 'mov #0, W0');
    e.braLabel('always', endL);
    e.label(trueL);
    e.emit(INST.movLit(1, 0), 'mov #1, W0');
    e.label(endL);
  }

  function genBinary(expr) {
    const { op, left, right } = expr;
    if (op === ',') { genValue(left); genValue(right); return; }
    if (op === '&&' || op === '||') {
      const trueL = newLabel('andT'), falseL = newLabel('andF'), endL = newLabel('andE');
      if (op === '&&') {
        emitBranchIfValue(left, false, falseL);
        emitBranchIfValue(right, false, falseL);
        e.emit(INST.movLit(1, 0), 'mov #1, W0');
        e.braLabel('always', endL);
        e.label(falseL);
        e.emit(INST.movLit(0, 0), 'mov #0, W0');
        e.label(endL);
      } else {
        emitBranchIfValue(left, true, trueL);
        emitBranchIfValue(right, true, trueL);
        e.emit(INST.movLit(0, 0), 'mov #0, W0');
        e.braLabel('always', endL);
        e.label(trueL);
        e.emit(INST.movLit(1, 0), 'mov #1, W0');
        e.label(endL);
      }
      return;
    }
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) { genCompare(op, left, right); return; }
    if (op === '<<' || op === '>>') {
      const lt = promoteType(typeOf(left));
      const rt = typeOf(right);
      if (right.kind !== 'num') throw new CError('Shift count must be a constant number in this subset', expr.line);
      const n = Math.trunc(right.value);
      genValue(left);
      convertValue(typeOf(left), lt);
      if (isLong(lt)) {
        const kind = op === '<<' ? 'sl' : (lt.signed ? 'asr' : 'lsr');
        emitLongShift(kind, n);
      } else {
        const kind = op === '<<' ? 'sl' : (lt.signed ? 'asr' : 'lsr');
        emit16Shift(kind, n);
      }
      return;
    }
    // pointer arithmetic
    const lt = typeOf(left), rt = typeOf(right);
    if ((isPtr(lt) || isPtr(rt)) && ['+', '-'].includes(op)) {
      if (isPtr(lt) && isPtr(rt) && op === '-') {
        genValue(left); emitPushValue(U16);
        genValue(right);
        e.emit(INST.popReg(2), 'pop W2');
        e.emit(INST.aluReg(10, 2, 0, 0), 'sub W2, W0, W0');
        const es = typeSize(lt.to);
        if (es === 2) e.emit(INST.shiftImm('lsr', 0, 1, 0), 'lsr W0, #1, W0');
        else if (es === 4) e.emit(INST.shiftImm('lsr', 0, 2, 0), 'lsr W0, #2, W0');
        return;
      }
      const ptrOnLeft = isPtr(lt);
      const ptrExpr = ptrOnLeft ? left : right;
      const intExpr = ptrOnLeft ? right : left;
      const ptrType = ptrOnLeft ? lt : rt;
      const es = typeSize(ptrType.to);
      if (op === '+' || ptrOnLeft) {
        genValue(ptrExpr); convertValue(typeOf(ptrExpr), U16); emitPushValue(U16);
        genValue(intExpr); convertValue(typeOf(intExpr), U16);
        if (es === 2) e.emit(INST.shiftImm('sl', 0, 1, 0), 'sl W0, #1, W0');
        else if (es === 4) e.emit(INST.shiftImm('sl', 0, 2, 0), 'sl W0, #2, W0');
        e.emit(INST.popReg(1), 'pop W1');
        if (op === '+') e.emit(INST.aluReg(8, 1, 0, 0), 'add W1, W0, W0');
        else e.emit(INST.aluReg(10, 1, 0, 0), 'sub W1, W0, W0');
      }
      return;
    }
    const common = usualType(lt, rt);
    genValue(left);
    convertValue(lt, common);
    emitPushValue(common);
    genValue(right);
    convertValue(rt, common);
    emitPopValue(common, 2, 3);
    emitBinaryArith(op, common);
  }

  function genValue(expr) {
    setLine(expr.line);
    switch (expr.kind) {
      case 'num': {
        const t = typeOf(expr);
        const v = expr.float ? Math.trunc(expr.value) : expr.value;
        emitLoadConst(v, t.kind === 'int' && t.bits === 32 ? T.int(32, t.signed) : I16);
        return;
      }
      case 'str': {
        e.emit(INST.movLit(expr._addr, 0), `mov #0x${expr._addr.toString(16)}, W0`);
        return;
      }
      case 'id': {
        const lv = lvalueOf(expr);
        if (lv.type && isArray(lv.type)) { emitLValueAddress(expr); return; }
        loadLValue(lv);
        return;
      }
      case 'index': case 'member': {
        loadLValue(lvalueOf(expr));
        return;
      }
      case 'cast': {
        genValue(expr.expr);
        convertValue(typeOf(expr.expr), expr.type);
        return;
      }
      case 'sizeof': {
        let sz;
        if (expr.expr.kind === 'id') {
          const sym = resolveIdent(expr.expr.name, expr.expr.line);
          sz = sym.type ? typeSize(sym.type) : 2;
        } else sz = typeSize(typeOf(expr.expr));
        emitLoadConst(sz, I16);
        return;
      }
      case 'un': {
        if (expr.op === '*') { loadLValue(lvalueOf(expr)); return; }
        if (expr.op === '&') { emitLValueAddress(expr.expr); return; }
        if (expr.op === '+') { genValue(expr.expr); convertValue(typeOf(expr.expr), promoteType(typeOf(expr.expr))); return; }
        if (expr.op === '-') {
          const pt = promoteType(typeOf(expr.expr));
          genValue(expr.expr);
          convertValue(typeOf(expr.expr), pt);
          if (isLong(pt)) {
            emitMoveReg(0, 2); emitMoveReg(1, 3);
            e.emit(INST.movLit(0, 0), 'mov #0, W0');
            e.emit(INST.aluReg(10, 0, 2, 0), 'sub W0, W2, W0');
            e.emit(INST.movLit(0, 1), 'mov #0, W1');
            e.emit(INST.aluReg(11, 1, 3, 1), 'subb W1, W3, W1');
          } else {
            emitMoveReg(0, 2);
            e.emit(INST.movLit(0, 1), 'mov #0, W1');
            e.emit(INST.aluReg(10, 1, 2, 0), 'sub W1, W2, W0');
          }
          return;
        }
        if (expr.op === '~') {
          const pt = promoteType(typeOf(expr.expr));
          genValue(expr.expr);
          convertValue(typeOf(expr.expr), pt);
          e.emit(INST.movLit(0xffff, 1), 'mov #0xffff, W1');
          if (isLong(pt)) {
            e.emit(INST.aluReg(13, 0, 1, 0), 'xor W0, W1, W0');
            e.emit(INST.aluReg(13, 1, 1, 1), 'xor W1, W1, W1');
          } else {
            e.emit(INST.aluReg(13, 0, 1, 0), 'xor W0, W1, W0');
          }
          return;
        }
        if (expr.op === '!') {
          const t = typeOf(expr.expr);
          genValue(expr.expr);
          if (isLong(t)) emitOrReg(1, 0, 2), e.emit(INST.movLit(0, 3), 'mov #0, W3'), e.emit(INST.cp(2, 3), 'cp W2, W3');
          else { e.emit(INST.movLit(0, 1), 'mov #0, W1'); e.emit(INST.cp(0, 1), 'cp W0, W1'); }
          const trueL = newLabel('notT'), endL = newLabel('notE');
          e.braLabel('z', trueL);
          e.emit(INST.movLit(0, 0), 'mov #0, W0');
          e.braLabel('always', endL);
          e.label(trueL);
          e.emit(INST.movLit(1, 0), 'mov #1, W0');
          e.label(endL);
          return;
        }
        throw new CError(`Unsupported unary operator '${expr.op}'`, expr.line);
      }
      case 'update': return genUpdate(expr);
      case 'assign': return genAssign(expr);
      case 'bin': return genBinary(expr);
      case 'cond': {
        const falseL = newLabel('condF'), endL = newLabel('condE');
        emitBranchIfValue(expr.test, false, falseL);
        genValue(expr.cons);
        const t = typeOf(expr);
        convertValue(typeOf(expr.cons), t);
        e.braLabel('always', endL);
        e.label(falseL);
        genValue(expr.alt);
        convertValue(typeOf(expr.alt), t);
        e.label(endL);
        return;
      }
      case 'call': return genCall(expr);
      default: throw new CError(`Unsupported expression '${expr.kind}'`, expr.line || 1);
    }
  }

  function loadIndirectAtW4(type) {
    if (isChar(type)) {
      e.emit(INST.movLoadIndirect(4, 0, 1), 'mov.b [W4], W0');
      e.emit(type.signed ? INST.se(0, 0) : INST.ze(0, 0), type.signed ? 'se W0, W0' : 'ze W0, W0');
    } else if (isLong(type)) {
      e.emit(INST.movLoadIndirect(4, 0, 0), 'mov [W4], W0');
      e.emit(INST.movLoadOffset(4, 1, 2, 0), 'mov [W4+2], W1');
    } else {
      e.emit(INST.movLoadIndirect(4, 0, 0), 'mov [W4], W0');
    }
  }

  function applyIncDec(type, delta, op) {
    const longT = isLong(type);
    if (op === '++') {
      e.emit(INST.addImm(delta, 0), `add #${delta}, W0`);
      if (longT) e.emit(INST.addcImm(0, 1), 'addc #0, W1');
    } else {
      e.emit(INST.subImm(delta, 0), `sub #${delta}, W0`);
      if (longT) e.emit(INST.subbImm(0, 1), 'subb #0, W1');
    }
  }

  function genUpdate(expr) {
    const lv = lvalueOf(expr.expr);
    const type = lv.type;
    const delta = isPtr(type) ? typeSize(type.to) : 1;
    if (lv.kind === 'indirect') {
      emitIndirectAddress(lv.expr);
      emitMoveReg(0, 4);
      loadIndirectAtW4(type);
      if (!expr.prefix) emitPushValue(type);
      applyIncDec(type, delta, expr.op);
      storeIndirectAtW4(type);
      if (!expr.prefix) {
        if (isLong(type)) { e.emit(INST.popReg(1), 'pop W1'); e.emit(INST.popReg(0), 'pop W0'); }
        else e.emit(INST.popReg(0), 'pop W0');
      }
      return;
    }
    loadLValue(lv);
    if (!expr.prefix) emitPushValue(type);
    applyIncDec(type, delta, expr.op);
    storeDirect(lv, type);
    if (!expr.prefix) {
      if (isLong(type)) { e.emit(INST.popReg(1), 'pop W1'); e.emit(INST.popReg(0), 'pop W0'); }
      else e.emit(INST.popReg(0), 'pop W0');
    }
  }

  function genValueFromLValue(lv) {
    loadLValue(lv);
  }

  function genAssign(expr) {
    const lv = lvalueOf(expr.left);
    const ltype = lv.type;
    const indirect = lv.kind === 'indirect';
    if (expr.op === '=') {
      if (indirect) {
        emitIndirectAddress(lv.expr);
        e.emit(INST.pushReg(0), 'push W0');
        genValue(expr.right);
        convertValue(typeOf(expr.right), ltype);
        e.emit(INST.popReg(4), 'pop W4');
        storeIndirectAtW4(ltype);
      } else {
        genValue(expr.right);
        convertValue(typeOf(expr.right), ltype);
        storeDirect(lv, ltype);
      }
      return;
    }
    const bop = expr.op.slice(0, -1);
    if (indirect) {
      emitIndirectAddress(lv.expr);
      e.emit(INST.pushReg(0), 'push W0');
      e.emit(INST.movW(0, 4), 'mov W0, W4');
      // load old via W4
      if (isChar(ltype)) {
        e.emit(INST.movLoadIndirect(4, 0, 1), 'mov.b [W4], W0');
        e.emit(ltype.signed ? INST.se(0, 0) : INST.ze(0, 0), ltype.signed ? 'se W0, W0' : 'ze W0, W0');
      } else if (isLong(ltype)) {
        e.emit(INST.movLoadIndirect(4, 0, 0), 'mov [W4], W0');
        e.emit(INST.movLoadOffset(4, 1, 2, 0), 'mov [W4+2], W1');
      } else e.emit(INST.movLoadIndirect(4, 0, 0), 'mov [W4], W0');
      const common = ['<<', '>>'].includes(bop) ? promoteType(ltype) : (bop === '+' || bop === '-' ? usualType(ltype, typeOf(expr.right)) : usualType(ltype, typeOf(expr.right)));
      convertValue(ltype, common);
      emitPushValue(common);
      genValue(expr.right);
      convertValue(typeOf(expr.right), common);
      emitPopValue(common, 2, 3);
      if (bop === '<<' || bop === '>>') {
        if (expr.right.kind !== 'num') throw new CError('Shift count must be a constant number', expr.line);
        const n = Math.trunc(expr.right.value);
        if (isLong(common)) emitLongShift(bop === '<<' ? 'sl' : (common.signed ? 'asr' : 'lsr'), n);
        else emit16Shift(bop === '<<' ? 'sl' : (common.signed ? 'asr' : 'lsr'), n);
      } else emitBinaryArith(bop, common);
      convertValue(common, ltype);
      e.emit(INST.popReg(4), 'pop W4');
      storeIndirectAtW4(ltype);
      return;
    }
    // direct compound assignment
    loadLValue(lv);
    const common = ['<<', '>>'].includes(bop) ? promoteType(ltype) : usualType(ltype, typeOf(expr.right));
    convertValue(ltype, common);
    if (bop === '<<' || bop === '>>') {
      if (expr.right.kind !== 'num') throw new CError('Shift count must be a constant number', expr.line);
      const n = Math.trunc(expr.right.value);
      if (isLong(common)) emitLongShift(bop === '<<' ? 'sl' : (common.signed ? 'asr' : 'lsr'), n);
      else emit16Shift(bop === '<<' ? 'sl' : (common.signed ? 'asr' : 'lsr'), n);
    } else {
      emitPushValue(common);
      genValue(expr.right);
      convertValue(typeOf(expr.right), common);
      emitPopValue(common, 2, 3);
      emitBinaryArith(bop, common);
    }
    convertValue(common, ltype);
    storeDirect(lv, ltype);
  }

  function genCall(expr) {
    if (expr.callee.kind !== 'id') throw new CError('Indirect calls are not supported', expr.line);
    const name = expr.callee.name;
    // builtins
    if (name === '__builtin_nop') {
      e.emit(INST.nop(), 'nop');
      e.emit(INST.movLit(0, 0), 'mov #0, W0');
      return;
    }
    if (name === '__builtin_pwrsav') {
      const v = expr.args[0] ? evalConstNode(expr.args[0]) : 0;
      e.emit(INST.pwrsav(v ? 1 : 0), `pwrsav #${v ? 1 : 0}`);
      e.emit(INST.movLit(0, 0), 'mov #0, W0');
      return;
    }
    if (name === '__builtin_write_OSCCONL') {
      if (expr.args[0]) genValue(expr.args[0]); else e.emit(INST.movLit(0, 0), 'mov #0, W0');
      emitMoveReg(0, 2);
      e.emit(INST.movLit(0x742, 4), 'mov #0x742, W4');
      e.emit(INST.movLit(0x46, 0), 'mov #0x46, W0');
      e.emit(INST.movStoreIndirect(0, 4, 1), 'mov.b W0, [W4]');
      e.emit(INST.movLit(0x57, 0), 'mov #0x57, W0');
      e.emit(INST.movStoreIndirect(0, 4, 1), 'mov.b W0, [W4]');
      e.emit(INST.movStoreIndirect(2, 4, 1), 'mov.b W2, [W4]');
      e.emit(INST.movLit(0, 0), 'mov #0, W0');
      return;
    }
    if (name === '__builtin_write_OSCCONH') {
      if (expr.args[0]) genValue(expr.args[0]); else e.emit(INST.movLit(0, 0), 'mov #0, W0');
      emitMoveReg(0, 2);
      e.emit(INST.movLit(0x743, 4), 'mov #0x743, W4');
      e.emit(INST.movLit(0x78, 0), 'mov #0x78, W0');
      e.emit(INST.movStoreIndirect(0, 4, 1), 'mov.b W0, [W4]');
      e.emit(INST.movLit(0x9a, 0), 'mov #0x9a, W0');
      e.emit(INST.movStoreIndirect(0, 4, 1), 'mov.b W0, [W4]');
      e.emit(INST.movStoreIndirect(2, 4, 1), 'mov.b W2, [W4]');
      e.emit(INST.movLit(0, 0), 'mov #0, W0');
      return;
    }
    const fn = functions.get(name);
    if (!fn) throw new CError(`Undefined function '${name}'`, expr.line);
    const params = fn.params || [];
    let totalBytes = 0;
    for (const p of params) totalBytes += slotSize(p.type);
    // Push args left-to-right so param 0 sits at the lowest stack address.
    const argc = expr.args.length;
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      const arg = expr.args[i];
      if (!arg) {
        // pad missing arg with zero
        if (isLong(p.type)) { e.emit(INST.movLit(0, 0), 'mov #0, W0'); e.emit(INST.movLit(0, 1), 'mov #0, W1'); }
        else e.emit(INST.movLit(0, 0), 'mov #0, W0');
      } else {
        genValue(arg);
        convertValue(typeOf(arg), p.type);
      }
      if (isLong(p.type)) {
        e.emit(INST.pushReg(0), 'push W0');
        e.emit(INST.pushReg(1), 'push W1');
      } else {
        e.emit(INST.pushReg(0), 'push W0');
      }
    }
    if (argc > params.length) warnings.push(`Too many arguments to ${name} at line ${expr.line || '?'}`);
    e.call(name, `call ${name}`);
    if (totalBytes > 0) {
      if (totalBytes <= 0x3ff) e.emit(INST.subImm(totalBytes, 15), `sub #${totalBytes}, W15`);
      else throw new CError('Too many call arguments', expr.line);
    }
    // normalize char return
    if (isChar(fn.returnType)) convertValue(fn.returnType, fn.returnType);
  }

  // ---- statements
  function genDeclStmt(stmt) {
    for (const d of stmt.decls) {
      const sym = d.sym;
      bind(d.name, sym);
      if (stmt.storage.static) continue;
      if (d.init) {
        if (isArray(d.type)) {
          // Zero/init local arrays only when initializer is an initList/string (rare)
          if (d.init.kind === 'initList' || d.init.kind === 'str') {
            const bytes = new Array(slotSize(d.type)).fill(0);
            writeInitBytes(d.type, d.init, bytes, 0);
            for (let i = 0; i < bytes.length; i += 2) {
              const w = ((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8)) & 0xffff;
              if (!w) continue;
              e.emit(INST.movLit(w, 0), `mov #0x${w.toString(16)}, W0`);
              e.emit(INST.movStoreOffset(0, 14, sym.offset + i), `mov W0, [W14+${sym.offset + i}]`);
            }
          }
        } else {
          genValue(d.init);
          convertValue(typeOf(d.init), d.type);
          const lv = { kind: 'local', sym, type: d.type };
          storeDirect(lv, d.type);
        }
      }
    }
  }

  function collectCases(node, out) {
    if (!node) return;
    switch (node.kind) {
      case 'case': node._label = newLabel('case'); out.push(node); collectCases(node.stmt, out); break;
      case 'default': node._label = newLabel('def'); out.push(node); collectCases(node.stmt, out); break;
      case 'block': for (const it of node.items) collectCases(it, out); break;
      case 'if': collectCases(node.cons, out); collectCases(node.alt, out); break;
      case 'while': case 'do': collectCases(node.body, out); break;
      case 'for': collectCases(node.body, out); break;
      case 'switch': break;
      default: break;
    }
  }

  function genStmt(stmt) {
    if (!stmt) return;
    setLine(stmt.line);
    switch (stmt.kind) {
      case 'empty': return;
      case 'block': {
        beginScope();
        for (const it of stmt.items) genStmt(it);
        endScope();
        return;
      }
      case 'decl': genDeclStmt(stmt); return;
      case 'expr': genValue(stmt.expr); return;
      case 'if': {
        const elseL = newLabel('else'), endL = newLabel('endif');
        emitBranchIfValue(stmt.test, false, stmt.alt ? elseL : endL);
        genStmt(stmt.cons);
        if (stmt.alt) {
          e.braLabel('always', endL);
          e.label(elseL);
          genStmt(stmt.alt);
        }
        e.label(endL);
        return;
      }
      case 'while': {
        const topL = newLabel('while'), endL = newLabel('wend');
        e.label(topL);
        emitBranchIfValue(stmt.test, false, endL);
        breakStack.push(endL); continueStack.push(topL);
        genStmt(stmt.body);
        breakStack.pop(); continueStack.pop();
        e.braLabel('always', topL);
        e.label(endL);
        return;
      }
      case 'do': {
        const topL = newLabel('do'), contL = newLabel('docont'), endL = newLabel('doend');
        e.label(topL);
        breakStack.push(endL); continueStack.push(contL);
        genStmt(stmt.body);
        breakStack.pop(); continueStack.pop();
        e.label(contL);
        emitBranchIfValue(stmt.test, true, topL);
        e.label(endL);
        return;
      }
      case 'for': {
        beginScope();
        if (stmt.init) {
          if (stmt.init.kind === 'decl') genDeclStmt(stmt.init);
          else genValue(stmt.init.expr);
        }
        const topL = newLabel('for'), contL = newLabel('forcont'), endL = newLabel('forend');
        e.label(topL);
        if (stmt.test) emitBranchIfValue(stmt.test, false, endL);
        breakStack.push(endL); continueStack.push(contL);
        genStmt(stmt.body);
        breakStack.pop(); continueStack.pop();
        e.label(contL);
        if (stmt.update) genValue(stmt.update);
        e.braLabel('always', topL);
        e.label(endL);
        endScope();
        return;
      }
      case 'switch': {
        const endL = newLabel('swend');
        const exprType = typeOf(stmt.expr);
        genValue(stmt.expr);
        if (isLong(exprType)) {
          e.emit(INST.movStoreOffset(0, 14, stmt._tempOffset), 'mov W0, [W14+sw]');
          e.emit(INST.movStoreOffset(1, 14, stmt._tempOffset + 2), 'mov W1, [W14+sw+2]');
        } else {
          e.emit(INST.movStoreOffset(0, 14, stmt._tempOffset), 'mov W0, [W14+sw]');
        }
        const cases = [];
        collectCases(stmt.body, cases);
        let defaultCase = null;
        for (const c of cases) {
          if (c.kind === 'default') { defaultCase = c; continue; }
          const v = evalConstNode(c.expr);
          if (v === null) throw new CError('case label must be a constant', c.line || stmt.line);
          if (isLong(exprType)) {
            e.emit(INST.movLoadOffset(14, 0, stmt._tempOffset), 'mov [W14+sw], W0');
            e.emit(INST.movLoadOffset(14, 1, stmt._tempOffset + 2), 'mov [W14+sw+2], W1');
            const lo = Math.trunc(v) & 0xffff, hi = (Math.trunc(v) >> 16) & 0xffff;
            e.emit(INST.movLit(lo, 2), 'mov #lo, W2');
            e.emit(INST.movLit(hi, 3), 'mov #hi, W3');
            e.emit(INST.aluReg(13, 2, 0, 4), 'xor W2, W0, W4');
            e.emit(INST.aluReg(13, 3, 1, 5), 'xor W3, W1, W5');
            emitOrReg(4, 5, 4);
            e.emit(INST.movLit(0, 6), 'mov #0, W6');
            e.emit(INST.cp(4, 6), 'cp W4, W6');
            e.braLabel('z', c._label);
          } else {
            e.emit(INST.movLoadOffset(14, 0, stmt._tempOffset), 'mov [W14+sw], W0');
            e.emit(INST.movLit(Math.trunc(v) & 0xffff, 1), 'mov #case, W1');
            e.emit(INST.cp(0, 1), 'cp W0, W1');
            e.braLabel('z', c._label);
          }
        }
        e.braLabel('always', defaultCase ? defaultCase._label : endL);
        breakStack.push(endL);
        genStmt(stmt.body);
        breakStack.pop();
        e.label(endL);
        return;
      }
      case 'case': case 'default': {
        if (stmt._label) e.label(stmt._label);
        if (stmt.stmt) genStmt(stmt.stmt);
        return;
      }
      case 'break': {
        if (!breakStack.length) throw new CError('break outside loop/switch', stmt.line);
        e.braLabel('always', breakStack[breakStack.length - 1]);
        return;
      }
      case 'continue': {
        if (!continueStack.length) throw new CError('continue outside loop', stmt.line);
        e.braLabel('always', continueStack[continueStack.length - 1]);
        return;
      }
      case 'return': {
        if (stmt.expr) {
          genValue(stmt.expr);
          convertValue(typeOf(stmt.expr), curFunc.returnType || I16);
        } else {
          e.emit(INST.movLit(0, 0), 'mov #0, W0');
        }
        e.braLabel('always', returnLabel);
        return;
      }
      case 'asm': {
        const m = /^\s*DISI\s+#\s*(0x[0-9a-fA-F]+|\d+)\s*$/i.exec(stmt.text);
        if (m) e.emit(INST.disi(Number(m[1])), `disi #${m[1]}`);
        else if (/^\s*(NOP|nop)\s*$/.test(stmt.text)) e.emit(INST.nop(), 'nop');
        else warnings.push(`Ignored inline asm: ${stmt.text}`);
        return;
      }
      default: throw new CError(`Unsupported statement '${stmt.kind}'`, stmt.line || 1);
    }
  }

  function genFunction(fn) {
    curFunc = fn;
    returnLabel = newLabel('ret');
    e.setLine(fn.line || 0);
    e.label(fn.name, true);
    e.setLine(0);
    const frame = fn._frameSize || 0;
    if (fn._isInterrupt) {
      for (let n = 0; n < 8; n++) e.emit(INST.pushReg(n), `push W${n}`);
      e.emit(INST.pushAddr(0x42), 'push SR');
    }
    e.emit(INST.lnk(frame), `lnk #${frame}`);
    beginScope();
    for (const p of fn.params) bind(p.name, p.sym);
    genStmt(fn.body);
    endScope();
    e.label(returnLabel);
    e.emit(INST.ulnk(), 'ulnk');
    if (fn._isInterrupt) {
      e.emit(INST.popAddr(0x42), 'pop SR');
      for (let n = 7; n >= 0; n--) e.emit(INST.popReg(n), `pop W${n}`);
      e.emit(INST.retfie(), 'retfie');
    } else {
      e.emit(INST.ret(), 'return');
    }
    curFunc = null;
  }

  // ---- generate the program
  e.resetTo(CODE_START);
  e.setLine(0);
  e.label('_start', false);
  // SPLIM = stack limit
  e.emit(INST.movLit(STACK_LIMIT, 0), `mov #0x${STACK_LIMIT.toString(16)}, W0`);
  e.emit(INST.movToF(0, 0x20), 'mov W0, SPLIM');
  // initialize RAM words
  const sortedInit = [...initWords.entries()].sort((a, b) => a[0] - b[0]);
  for (const [addr, val] of sortedInit) {
    if (!val) continue;
    e.emit(INST.movLit(val, 0), `mov #0x${val.toString(16)}, W0`);
    e.emit(INST.movToF(0, addr), `mov W0, 0x${addr.toString(16)}`);
  }
  const mainFn = program.items.find((it) => it.kind === 'func' && it.name === 'main' && it.body);
  if (!mainFn) throw new CError('No main() function found', 1);
  e.call('main', 'call main');
  const haltL = newLabel('halt');
  e.label(haltL);
  e.braLabel('always', haltL);

  for (const item of program.items) {
    if (item.kind === 'func' && item.body) genFunction(item);
  }

  e.resolve();

  // reset vector and interrupt vector table
  const startAddr = e.labelMap.get('_start');
  const resetW1 = (0x040000 | (startAddr & 0xfffe)) & 0xffffff;
  const resetW2 = (startAddr >> 16) & 0x7f;
  e.words[0] = resetW1; e.words[1] = resetW2;
  const vecIns = [{ addr: 0, bytes: [...wordBytes(resetW1), ...wordBytes(resetW2)], text: `goto 0x${startAddr.toString(16)}` }];
  for (const item of program.items) {
    if (item.kind !== 'func' || !item.body || !item._isInterrupt || item._irq === undefined) continue;
    if (item._irq < 0 || item._irq >= 118) continue;
    const vecAddr = 0x14 + 2 * item._irq;
    const tgt = e.labelMap.get(item.name);
    if (tgt === undefined) continue;
    const n = (tgt - (vecAddr + 2)) / 2;
    if (n < -32768 || n > 32767) throw new CError(`Interrupt handler ${item.name} out of branch range`, item.line || 1);
    const w = tgt & 0x7ffffe;
    e.words[vecAddr >> 1] = w;
    vecIns.push({ addr: vecAddr, bytes: wordBytes(w), text: `goto ${item.name}` });
  }
  e.instructions.push(...vecIns);
  e.patchWords();

  // configuration words (match XC16 defaults for the examples / CEN318 configs)
  const cfg = program.config || {};
  let fnosc = 0;
  if (cfg.fnoscValue !== null && cfg.fnoscValue !== undefined) fnosc = cfg.fnoscValue;
  else if (cfg.fnosc) fnosc = { FRC: 0, FRCPLL: 1, PRI: 2, PRIPLL: 3, SOSC: 4, LPRC: 5, FRCDIV16: 6, LPRCDIVN: 7 }[cfg.fnosc] ?? 0;
  let configWords = [
    [0xf80006, fnosc], [0xf80008, 0x00a7], [0xf8000a, 0x005f], [0xf8000c, 0xffdf],
  ];
  if (cfg.alti2c) configWords = [[0xf80006, fnosc], [0xf80008, 0x00a7], [0xf8000a, 0x005f], [0xf8000c, 0x00e7], [0xf8000e, 0xffdf]];

  const symbols = [];
  for (const sym of allocatedSymbols) symbols.push({ name: sym.name, value: sym.addr, size: sym.size, type: 1, bind: 0 });
  for (const fn of program.items) {
    if (fn.kind === 'func' && fn.body) symbols.push({ name: fn.name, value: e.labelMap.get(fn.name) || 0, size: 0, type: 2, bind: 0 });
  }

  const loadedWords = e.words.filter((w) => w !== 0xffffff).length;
  return {
    ok: true,
    warnings,
    words: e.words,
    config: configWords,
    symbols,
    instructions: e.instructions,
    addrToLine: e.addrToLine,
    lineToAddr: e.lineToAddr,
    labels: e.labels,
    loadedWords,
    save: {
      strings: Object.fromEntries(stringPool),
      globals: Object.fromEntries([...globals].map(([k, v]) => [k, v.addr])),
    },
    emitter: e,
  };
}

function wordBytes(w) {
  return [w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff].map((b) => b.toString(16).padStart(2, '0'));
}
