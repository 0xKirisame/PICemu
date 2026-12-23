// PIC24 instruction encoders and a tiny assembler/emitter with labels and fixups.
// Encodings follow the emulator's instruction handlers (decode/exec-*.js).

import { FLASH_WORDS } from '../emulator/device.js';

export const COND = {
  ov: 0, c: 1, geu: 1, z: 2, n: 3, le: 4, lt: 5, leu: 6, always: 7,
  nov: 8, nc: 9, ltu: 9, nz: 10, nn: 11, gt: 12, ge: 13, gtu: 14,
};

export const INST = {
  nop: () => 0x000000,
  movLit: (imm, n) => 0x200000 | ((imm & 0xffff) << 4) | (n & 15),
  movF: (addr, n) => 0x800000 | (((addr & 0xfffe) >> 1) << 4) | (n & 15),
  movToF: (n, addr) => 0x880000 | (((addr & 0xfffe) >> 1) << 4) | (n & 15),
  movW: (ns, nd, B = 0) => 0x780000 | (B << 14) | ((nd & 15) << 7) | (ns & 15),
  movLoadIndirect: (ptr, dest, B = 0) => 0x780000 | (B << 14) | ((dest & 15) << 7) | (1 << 4) | (ptr & 15),
  movStoreIndirect: (src, ptr, B = 0) => 0x780000 | (B << 14) | (1 << 11) | ((ptr & 15) << 7) | (src & 15),
  ...(() => {
    const slit = (offBytes, B) => {
      const k = (B ? offBytes : offBytes / 2) & 0x3ff;
      return (((k >> 6) & 15) << 15) | (((k >> 3) & 7) << 11) | ((k & 7) << 4);
    };
    return {
      movLoadOffset: (ptr, dest, offBytes, B = 0) => 0x900000 | slit(offBytes, B) | (B << 14) | ((dest & 15) << 7) | (ptr & 15),
      movStoreOffset: (src, ptr, offBytes, B = 0) => 0x980000 | slit(offBytes, B) | (B << 14) | ((ptr & 15) << 7) | (src & 15),
    };
  })(),
  alu: (opn, wb, ws, wd, B = 0) => ((opn & 31) << 19) | ((wb & 15) << 15) | (B << 14) | ((wd & 15) << 7) | (ws & 15),
  addImm: (k, n) => 0xB00000 | ((k & 0x3ff) << 4) | (n & 15),
  addcImm: (k, n) => 0xB08000 | ((k & 0x3ff) << 4) | (n & 15),
  subImm: (k, n) => 0xB10000 | ((k & 0x3ff) << 4) | (n & 15),
  subbImm: (k, n) => 0xB18000 | ((k & 0x3ff) << 4) | (n & 15),
  andImm: (k, n) => 0xB20000 | ((k & 0x3ff) << 4) | (n & 15),
  iorImm: (k, n) => 0xB30000 | ((k & 0x3ff) << 4) | (n & 15),
  xorImm: (k, n) => 0xB38000 | ((k & 0x3ff) << 4) | (n & 15),
  movbImm: (k, n) => 0xB3C000 | ((k & 0xff) << 4) | (n & 15),
  aluReg: (opn, wb, ws, wd) => INST.alu(opn, wb, ws, wd, 0),
  aluByte: (opn, wb, ws, wd) => INST.alu(opn, wb, ws, wd, 1),
  clr: (n) => 0xEB0000 | ((n & 15) << 7),
  bitSetF: (addr, bit) => 0xA80000 | (((bit & 7) << 13)) | (addr & 0xfffe) | ((bit >> 3) & 1),
  bitClrF: (addr, bit) => 0xA90000 | (((bit & 7) << 13)) | (addr & 0xfffe) | ((bit >> 3) & 1),
  bitTstSkipSetF: (addr, bit) => 0xAE0000 | (((bit & 7) << 13)) | (addr & 0xfffe) | ((bit >> 3) & 1),
  bitTstSkipClrF: (addr, bit) => 0xAF0000 | (((bit & 7) << 13)) | (addr & 0xfffe) | ((bit >> 3) & 1),
  shiftImm: (kind, wb, n, wd) => {
    // kind: 'sl' | 'lsr' | 'asr'
    const base = kind === 'sl' ? 0xDD0000 : 0xDE0000 | (kind === 'asr' ? 0x8000 : 0);
    return base | ((wb & 15) << 11) | ((wd & 15) << 7) | (4 << 4) | (n & 15);
  },
  mul: (signedB, signedS, wb, ws, wd) => (signedB ? 0xB90000 : 0xB80000) | ((signedS ? 1 : 0) << 15) | ((wb & 15) << 11) | (((wd >> 1) & 7) << 8) | (ws & 15),
  div: (unsigned, v, n, doubleFlag = 0, t = 0) => 0xD80000 | ((unsigned ? 1 : 0) << 15) | ((t & 15) << 11) | ((v & 15) << 7) | ((doubleFlag ? 1 : 0) << 6) | (n & 15),
  repeat: (k) => 0x090000 | (k & 0x3fff),
  ze: (ws, wd) => 0xFB8000 | ((wd & 15) << 7) | (ws & 15),
  se: (ws, wd) => 0xFB0000 | ((wd & 15) << 7) | (ws & 15),
  cp: (wb, ws) => 0xE10000 | ((wb & 15) << 11) | (ws & 15),
  pushReg: (n) => 0xF80000 | ((2 * n) & 0xfffe),
  popReg: (n) => 0xF90000 | ((2 * n) & 0xfffe),
  pushAddr: (addr) => 0xF80000 | (addr & 0xfffe),
  popAddr: (addr) => 0xF90000 | (addr & 0xfffe),
  lnk: (frame) => 0xFA0000 | (frame & 0x3ffe),
  ulnk: () => 0xFA8000,
  ret: () => 0x060000,
  retfie: () => 0x064000,
  pwrsav: (mode) => 0xFE4000 | (mode & 1),
  disi: (k) => 0xFC0000 | (k & 0x3fff),
};

export class Emitter {
  constructor() {
    this.words = new Array(FLASH_WORDS).fill(0xffffff);
    this.pc = 0;
    this.labels = {}; // address -> exported symbol name (for the disassembly panel)
    this.symbolAddr = new Map(); // exported symbol name -> address
    this.labelMap = new Map(); // all symbols/local label names -> address
    this.fixups = [];
    this.instructions = [];
    this.addrToLine = {};
    this.lineToAddr = {};
    this.line = 0;
    this.labelSeq = 0;
    this.curLabelNames = new Map();
  }

  setLine(line) { if (line) this.line = line; }

  resetTo(addr) { this.pc = addr; }

  newLabel(prefix = 'L') {
    const name = `.${prefix}${this.labelSeq++}`;
    return name;
  }

  label(name, exported = false) {
    this.labelMap.set(name, this.pc);
    if (exported) { this.labels[this.pc] = name; this.symbolAddr.set(name, this.pc); }
  }

  emitAt(addr, word, text = '') {
    this.words[addr >> 1] = word & 0xffffff;
    this.record(addr, [word], text, true);
  }

  record(addr, wordList, text, force = false) {
    const prev = this.instructions[this.instructions.length - 1];
    if (!force && prev && prev.addr === addr - 2 && prev._cont && wordList.length === 1) {
      prev.bytes.push(...wordToBytes(wordList[0]));
      if (text) prev.text += ' ; ' + text;
      return;
    }
    const bytes = [];
    for (const w of wordList) bytes.push(...wordToBytes(w));
    this.instructions.push({ addr, bytes, text: text || '', _cont: wordList.length === 1 });
  }

  emit(word, text = '') {
    const addr = this.pc;
    this.words[addr >> 1] = word & 0xffffff;
    this.instructions.push({ addr, bytes: wordToBytes(word), text: text || '' });
    if (this.line) {
      if (!(addr in this.addrToLine)) this.addrToLine[addr] = { line: this.line, file: 'main.c' };
      if (!(this.line in this.lineToAddr)) this.lineToAddr[this.line] = addr;
    }
    this.pc += 2;
    return addr;
  }

  emit2(w1, w2, text = '') {
    const addr = this.pc;
    this.words[addr >> 1] = w1 & 0xffffff;
    this.words[(addr + 2) >> 1] = w2 & 0xffffff;
    const bytes = [...wordToBytes(w1), ...wordToBytes(w2)];
    this.instructions.push({ addr, bytes, text: text || '' });
    if (this.line) {
      if (!(addr in this.addrToLine)) this.addrToLine[addr] = { line: this.line, file: 'main.c' };
      if (!(this.line in this.lineToAddr)) this.lineToAddr[this.line] = addr;
    }
    this.pc += 4;
    return addr;
  }

  bra(cond, target, text = '') {
    const addr = this.pc;
    this.emit(0, text);
    this.fixups.push({ type: 'bra', addr, cond: typeof cond === 'string' ? COND[cond] : cond, target });
    return addr;
  }

  braLabel(cond, label, text = '') {
    const addr = this.pc;
    this.emit(0, text);
    this.fixups.push({ type: 'bra', addr, cond: typeof cond === 'string' ? COND[cond] : cond, target: label, local: true });
    return addr;
  }

  call(target, text = '') {
    const addr = this.pc;
    this.emit2(0, 0, text);
    this.fixups.push({ type: 'call', addr, target, local: target.startsWith('.') });
    return addr;
  }

  goto(target, text = '') {
    const addr = this.pc;
    this.emit2(0, 0, text);
    this.fixups.push({ type: 'goto', addr, target, local: target.startsWith('.') });
    return addr;
  }

  resolve() {
    for (const fx of this.fixups) {
      const target = fx.local || fx.target.startsWith('.') ? this.labelMap.get(fx.target) : (this.symbolAddr.get(fx.target) ?? this.labelMap.get(fx.target));
      if (target === undefined) throw new Error(`Undefined code label: ${fx.target}`);
      if (fx.type === 'bra') {
        const n = (target - (fx.addr + 2)) / 2;
        if (n < -32768 || n > 32767) throw new Error(`Branch out of range to ${fx.target}`);
        this.words[fx.addr >> 1] = (((0x30 + fx.cond) << 16) | (n & 0xffff)) & 0xffffff;
      } else {
        const op = fx.type === 'call' ? 0x02 : 0x04;
        this.words[fx.addr >> 1] = ((op << 16) | (target & 0xfffe)) & 0xffffff;
        this.words[(fx.addr + 2) >> 1] = (target >> 16) & 0x7f;
      }
    }
  }

  patchWords() {
    // Patch instruction text for fixups lightly (disassembly is informational).
    const byAddr = new Map(this.instructions.map((i) => [i.addr, i]));
    for (const fx of this.fixups) {
      const target = fx.local || fx.target.startsWith('.') ? this.labelMap.get(fx.target) : (this.symbolAddr.get(fx.target) ?? this.labelMap.get(fx.target));
      const ins = byAddr.get(fx.addr);
      if (!ins) continue;
      if (fx.type === 'bra') ins.text = `${condName(fx.cond)} 0x${(target || 0).toString(16)}`;
      else ins.text = `${fx.type} 0x${(target || 0).toString(16)}`;
    }
    this.instructions.sort((a, b) => a.addr - b.addr);
    for (const ins of this.instructions) delete ins._cont;
  }
}

function wordToBytes(w) {
  return [w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff].map((b) => b.toString(16).padStart(2, '0'));
}

function condName(c) {
  const names = ['OV', 'C/GEU', 'Z', 'N', 'LE', 'LT', 'LEU', 'BRA', 'NOV', 'NC/LTU', 'NZ', 'NN', 'GT', 'GE', 'GTU'];
  return names[c] || 'BRA';
}
