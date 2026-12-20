// PIC24H CPU core for the PIC24HJ32GP202.
// Adapted from silinx-pic24 (MIT, https://github.com/pmnmalo/Silinx, package silinx-pic24 v0.3.5),
// which implements the instruction set described in Microchip's "16-bit MCU and DSC Programmer's
// Reference Manual" (DS70000157). Changes for this device and this project:
//   - PIC24HJ32GP202 memory map (SFRs 0x0000-0x07FF, 2 Kbyte RAM 0x0800-0x0FFF, 33 Kbyte flash)
//   - PSVPAG program-space visibility window instead of EDS/DSRPAG
//   - device-specific interrupt registers and alternate vector table (interrupts.js)
//   - board-level reset hooks and clock-event cleanup on reset

import {
  FLASH_END, FLASH_WORDS, ERASED, DATA_BYTES, SFR_END, RAM_START, RAM_END, SFR,
  DEVID, DEVID_ADDR, DEVREV, DEVREV_ADDR,
  C, Z, RA, IPL_MASK, IPL_SHIFT, IPL3, PSV, NSTDIS, DISI_BIT, ALTIVT,
  IFS_BASE, IEC_BASE, IPC_BASE, IPC_RESET,
} from './device.js';
import { OPS } from './decode.js';
import { nextException, enterException, setIrqFlag } from './interrupts.js';

const SRW = SFR.SR >> 1, RCW = SFR.RCOUNT >> 1, CORW = SFR.CORCON >> 1, DISW = SFR.DISICNT >> 1;
const IFSW = IFS_BASE >> 1, IECW = IEC_BASE >> 1, IPCW = IPC_BASE >> 1;
const hex = (v, n = 4) => v.toString(16).toUpperCase().padStart(n, '0');

export class CPU {
  /** program: 24-bit instruction words, index = program address / 2. */
  constructor(program = [], { log = null } = {}) {
    this.prog = new Uint32Array(FLASH_WORDS).fill(ERASED);
    for (let i = 0; i < Math.min(program.length, FLASH_WORDS); i++) this.prog[i] = program[i] & 0xffffff;
    this.configSpace = new Map([
      [DEVID_ADDR, DEVID],
      [DEVREV_ADDR, DEVREV],
    ]);
    this.mem = new Uint16Array(DATA_BYTES >> 1);
    this.readHooks = Object.create(null);
    this.writeHooks = Object.create(null);
    this.onReset = null;    // (cause, oldState) after a device reset (RCON and peripherals)
    this.onClrwdt = null;
    this.onPwrsav = null;
    this.onWake = null;
    this.latches = new Map();
    this.shadow = null;
    this.cycles = 0;
    this.clockEvents = [];
    this.log = log ?? [];
    this.said = new Set();
    this.writes = 0;
    this.reset('power-on');
  }

  /** A device reset: registers to reset values, PC = 0, clock events cleared. */
  reset(cause = 'power-on') {
    this.mem.fill(0);
    this.mem[15] = RAM_START; // W15 (stack pointer), reset 0x0800
    this.mem[CORW] = 0;
    // interrupt controller reset values (DS70289J table 4-4)
    this.mem[SFR.INTCON1 >> 1] = 0;
    this.mem[SFR.INTCON2 >> 1] = 0;
    for (const k of [0, 1]) { this.mem[IFSW + k] = 0; this.mem[IECW + k] = 0; }
    this.mem[IFSW + 4] = 0; this.mem[IECW + 4] = 0;
    for (let i = 0; i <= 16; i++) this.mem[IPCW + i] = IPC_RESET[i] ?? 0;
    this.pc = 0;
    this.winit = 1 << 15;
    this.splimSet = false;
    this.dmask = 0;
    this.prevMask = 0;
    this.trapReq = 0;
    this.intDirty = true;
    this.irq = null;
    this.sleeping = null;
    this.repFirst = false;
    this.divIter = 0;
    this.lastException = null;
    this.clockEvents = [];
    this.resetCause = cause;
    this.onReset?.(cause);
  }

  wake() {
    if (!this.sleeping) return;
    const mode = this.sleeping;
    this.sleeping = null;
    this.onWake?.(mode);
  }

  say(kind, text, once = null) {
    if (once != null) { if (this.said.has(once)) return; this.said.add(once); }
    this.log.push({ kind, cycle: this.cycles, pc: this.pc, text });
    if (this.log.length > 500) this.log.splice(0, this.log.length - 500);
  }

  deviceReset(cause) {
    this.say('warning', `PC 0x${hex(this.pc, 6)}: ${cause}: the device resets`);
    this.reset(cause);
    this.npc = 0;
  }

  illegal(op) { this.deviceReset(`illegal instruction 0x${hex(op, 6)}`); this.npc = 0; }

  trap(n, why) {
    if (!(n >= 0)) return;
    if (why) this.say('warning', `PC 0x${hex(this.pc, 6)}: ${why}`);
    this.trapReq |= 1 << n;
    this.intDirty = true;
  }

  raise(n, on = true) { setIrqFlag(this, n, on); }

  // ---- registers
  get sr() { return this.mem[SRW]; }
  set sr(v) { this.mem[SRW] = v & 0x01ff; this.intDirty = true; }
  flags(mask, value) { this.mem[SRW] = (this.mem[SRW] & ~mask) | value; }
  get ipl() { return ((this.mem[SRW] & IPL_MASK) >> IPL_SHIFT) | (this.mem[CORW] & IPL3 ? 8 : 0); }
  set ipl(p) {
    this.mem[SRW] = (this.mem[SRW] & ~IPL_MASK) | ((p & 7) << IPL_SHIFT);
    this.mem[CORW] = (this.mem[CORW] & ~IPL3) | (p > 7 ? IPL3 : 0);
    this.intDirty = true;
  }
  get rcount() { return this.mem[RCW]; }

  W(n) { return this.mem[n]; }
  setW(n, v) {
    this.mem[n] = n === 15 ? v & 0xfffe : v & 0xffff;
    this.winit |= 1 << n;
    this.dmask |= 1 << n;
  }
  setWB(n, v) {
    this.mem[n] = (this.mem[n] & 0xff00) | (v & 0xff);
    if (n === 15) this.mem[15] &= 0xfffe;
    this.winit |= 1 << n;
    this.dmask |= 1 << n;
  }

  ptr(n, source) {
    if (!((this.winit >> n) & 1)) { this.npc = 0; this.uwr = n; return this.mem[n]; }
    if (source && (this.prevMask >> n) & 1) this.stall = 1;
    return this.mem[n];
  }
  mod(n, v, dest) {
    this.mem[n] = n === 15 ? v & 0xfffe : v & 0xffff;
    if (dest) this.dmask |= 1 << n;
  }
  stackCheck(ea) {
    if ((this.splimSet && ea > this.mem[SFR.SPLIM >> 1]) || ea < RAM_START)
      this.trap(3, `stack pointer at 0x${hex(ea)} (SPLIM 0x${hex(this.mem[SFR.SPLIM >> 1])})`);
  }

  // ---- data bus (byte addresses)
  rd(ea, B) {
    ea &= 0xffff;
    if (!B && ea & 1) { this.trap(1, `word read at odd address 0x${hex(ea)}`); return 0; }
    if (ea & 0x8000) return this.rdPsv(ea, B);
    let v;
    if (ea <= SFR_END) v = this.rdSfr(ea & 0xfffe);
    else if (ea <= RAM_END) v = this.mem[ea >> 1];
    else return 0; // unimplemented data memory reads as 0
    return B ? (ea & 1 ? v >> 8 : v & 0xff) : v;
  }

  rdSfr(a) {
    const h = this.readHooks[a];
    if (h) { const r = h(a); if (r !== undefined) this.mem[a >> 1] = r & 0xffff; }
    else if (a === SFR.PCL) return this.pc & 0xffff;
    else if (a === SFR.PCH) return (this.pc >> 16) & 0x7f;
    return this.mem[a >> 1];
  }

  // Program Space Visibility: 0x8000-0xFFFF maps a 32 Kbyte program page selected by PSVPAG when
  // CORCON.PSV is set. Reads take two extra cycles (psvCost).
  rdPsv(ea, B) {
    if (!(this.mem[CORW] & PSV)) return 0;
    this.psvHit = 1;
    const base = (this.mem[SFR.PSVPAG >> 1] & 0xff) << 15;
    const addr = (base | (ea & 0x7fff)) & 0xfffffe;
    const word = this.progWord(addr);
    const v = word & 0xffff;
    return B ? (ea & 1 ? v >> 8 : v & 0xff) : v;
  }

  wr(ea, v, B) {
    ea &= 0xffff;
    if (!B && ea & 1) { this.trap(1, `word write at odd address 0x${hex(ea)}`); return; }
    if (ea & 0x8000) return; // PSV window is read-only from the data space
    const mask = B ? (ea & 1 ? 0xff00 : 0x00ff) : 0xffff;
    const val = B ? (ea & 1 ? (v & 0xff) << 8 : v & 0xff) : v & 0xffff;
    if (ea <= SFR_END) { this.wrSfr(ea & 0xfffe, val, mask); return; }
    if (ea > RAM_END) return; // unimplemented data memory: writes ignored
    const w = ea >> 1;
    this.mem[w] = (this.mem[w] & ~mask) | val;
    this.writes++;
  }

  wrSfr(a, val, mask) {
    const w = a >> 1, old = this.mem[w], nv = (old & ~mask) | val;
    if (a < 0x20) this.dmask |= 1 << w;
    const h = this.writeHooks[a];
    if (h && h(nv, old, a, mask)) return;
    if (a < 0x56) { this.wrCore(a, nv, old); return; }
    if (a >= 0x80 && a <= 0xe0) { this.wrInt(a, nv); return; }
    this.mem[w] = nv;
    this.writes++;
  }

  // CPU core registers: widths and read-only bits (DS70289J table 4-1)
  wrCore(a, v, old) {
    const w = a >> 1;
    if (a < 0x20) { this.mem[w] = w === 15 ? v & 0xfffe : v; this.winit |= 1 << w; return; }
    switch (a) {
      case SFR.SPLIM: this.mem[w] = v & 0xfffe; this.splimSet = true; break;
      case SFR.PSVPAG: this.mem[w] = v & 0xff; break;
      case SFR.RCOUNT: this.mem[w] = v & 0x3fff; break;
      case SFR.DISICNT: this.mem[w] = v & 0x3fff; break;
      case SFR.TBLPAG: this.mem[w] = v & 0xff; break;
      case SFR.SR: {
        const keep = RA | (this.mem[SFR.INTCON1 >> 1] & NSTDIS ? IPL_MASK : 0);
        this.mem[w] = ((v & 0x01ff) & ~keep) | (old & keep);
        this.intDirty = true;
        break;
      }
      case SFR.CORCON: this.mem[w] = (v & PSV) | (old & IPL3); this.intDirty = true; break;
      default: break; // PCL, PCH and unimplemented registers
    }
  }

  // interrupt controller registers (DS70289J table 4-4)
  wrInt(a, v) {
    const w = a >> 1;
    if (a === SFR.INTTREG) return; // read-only
    if (a === SFR.INTCON1) {
      this.mem[w] = (v & 0x805e) | (this.mem[w] & 0x0001); // bit 0 unimplemented
      return;
    }
    if (a === SFR.INTCON2) {
      // ALTIVT and INTxEP are writable; DISI is controlled by DISI/countdown only
      this.mem[w] = (v & 0x8007) | (this.mem[w] & DISI_BIT);
      this.intDirty = true;
      return;
    }
    if (a >= IFS_BASE && a <= IFS_BASE + 0x10) { this.mem[w] = v; this.intDirty = true; return; }
    if (a >= IEC_BASE && a <= IEC_BASE + 0x10) { this.mem[w] = v; this.intDirty = true; return; }
    if (a >= IPC_BASE && a <= IPC_BASE + 0x20) { this.mem[w] = v & 0x7777; this.intDirty = true; return; }
    this.mem[w] = v;
  }

  // ---- program memory
  progWord(addr) {
    addr &= 0xfffffe;
    if (addr <= FLASH_END) return this.prog[addr >> 1];
    return this.configSpace.get(addr) ?? 0xffffff;
  }

  setProgWord(addr, word) {
    addr &= 0xfffffe;
    if (addr <= FLASH_END) this.prog[addr >> 1] = word & 0xffffff;
    else this.configSpace.set(addr, word & 0xffffff);
  }

  fetch(pc) {
    if (pc <= FLASH_END) return this.prog[pc >> 1];
    this.trap(1, `instruction fetch at 0x${hex(pc, 6)} outside program memory`);
    return 0xffffff;
  }

  // ---- stack
  push(v) {
    const sp = this.mem[15];
    this.stackCheck(sp);
    this.wr(sp, v, 0);
    this.mem[15] = (sp + 2) & 0xfffe;
    this.dmask |= 1 << 15;
  }
  pop() {
    const sp = (this.mem[15] - 2) & 0xfffe;
    this.stackCheck(sp);
    this.mem[15] = sp;
    this.dmask |= 1 << 15;
    return this.rd(sp, 0);
  }

  // ---- time
  addClockEvent(fn, cycles) {
    const at = this.cycles + Math.max(0, Math.round(cycles));
    let i = this.clockEvents.length;
    while (i && this.clockEvents[i - 1].at > at) i--;
    this.clockEvents.splice(i, 0, { at, fn });
    return fn;
  }
  clearClockEvent(fn) {
    const i = this.clockEvents.findIndex((e) => e.fn === fn);
    if (i < 0) return false;
    this.clockEvents.splice(i, 1);
    return true;
  }
  tick() {
    const q = this.clockEvents;
    while (q.length && q[0].at <= this.cycles) q.shift().fn();
  }

  /** Execute one instruction (or enter an exception, or advance one sleep step). Returns cycles used. */
  step() {
    const c0 = this.cycles;
    if (this.intDirty || this.trapReq) this.irq = nextException(this);
    if (this.irq) {
      if (this.sleeping) this.wake();
      enterException(this, this.irq);
      this.irq = null;
      this.tick();
      return this.cycles - c0;
    }
    if (this.sleeping) {
      const next = this.clockEvents.length ? this.clockEvents[0].at : this.cycles + 1;
      this.cycles = Math.max(this.cycles + 1, next);
      this.tick();
      return this.cycles - c0;
    }
    const pc = this.pc, op = this.fetch(pc);
    const repeating = (this.mem[SRW] & RA) !== 0;
    this.npc = (pc + 2) & 0x7ffffe;
    this.cyc = 1;
    this.stall = 0;
    this.psvHit = 0;
    this.psvCost = 2;
    this.uwr = -1;
    this.prevMask = this.dmask;
    this.dmask = 0;
    this.lastOp = op;
    this.lastPc = pc;
    OPS[op >>> 16](this, op);
    if (this.uwr >= 0) { this.deviceReset(`W${this.uwr} used as an address pointer before it was written`); return this.cycles - c0; }
    if (repeating && this.pc === pc && (this.mem[SRW] & RA)) {
      if (this.mem[RCW] > 0) { this.mem[RCW]--; this.npc = pc; }
      else this.mem[SRW] &= ~RA;
    }
    let extra = this.stall;
    if (this.psvHit && (!repeating || this.repFirst || !(this.mem[SRW] & RA))) extra += this.psvCost;
    if (repeating) this.repFirst = false;
    this.pc = this.npc;
    const n = this.cyc + extra;
    this.cycles += n;
    if (this.mem[DISW] && this.mem[SFR.INTCON2 >> 1] & DISI_BIT) {
      this.mem[DISW] = Math.max(0, this.mem[DISW] - n);
      if (!this.mem[DISW]) { this.mem[SFR.INTCON2 >> 1] &= ~DISI_BIT; this.intDirty = true; }
    }
    this.tick();
    return this.cycles - c0;
  }

  /** Run until at least `cycles` instruction cycles have elapsed. */
  run(cycles) {
    const c0 = this.cycles, end = c0 + cycles;
    while (this.cycles < end) this.step();
    return this.cycles - c0;
  }

  // The Z flag of instructions with a carry in (ADDC, SUBB, CPB, SUBBR): cleared, never set.
  stickyZ(res) { return res === 0 && this.mem[SRW] & Z ? Z : 0; }
  carry() { return this.mem[SRW] & C; }
}
