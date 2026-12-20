// Interrupt controller for the PIC24HJ32GP202 (DS70289J section 7, table 7-1 and table 7-2).
// Adapted from silinx-pic24 (MIT) for this device's register layout (IFS0/1/4, IEC0/1/4, IPC0..IPC16,
// INTTREG at 0x00E0) and its alternate vector table at 0x000104.

import {
  SFR, TRAPS, IRQS, irqVector, DISI_BIT, NSTDIS, RA, IPL3, ALTIVT,
  IFS_BASE, IEC_BASE, IPC_BASE,
} from './device.js';

const SRW = SFR.SR >> 1, CORW = SFR.CORCON >> 1;
const IFS = IFS_BASE >> 1, IEC = IEC_BASE >> 1, IPC = IPC_BASE >> 1;
const IFS_REGS = [0, 1, 4];
const TRAP_VECTOR_NUM = [1, 2, 0, 3, 4, 0, 0];

// Entry latency in instruction cycles.
export const ENTRY_CYCLES = 4;

/** IRQ n's priority (0: disabled), from its IPCx bits. */
export function irqPriority(cpu, n) {
  return (cpu.mem[IPC + (n >> 2)] >> ((n & 3) * 4)) & 7;
}
export function irqFlag(cpu, n) {
  const k = n >> 4;
  if (!IFS_REGS.includes(k)) return 0;
  return (cpu.mem[IFS + k] >> (n & 15)) & 1;
}
export function irqEnabled(cpu, n) {
  const k = n >> 4;
  if (!IFS_REGS.includes(k)) return 0;
  return (cpu.mem[IEC + k] >> (n & 15)) & 1;
}

/** IRQ n's flag set (a peripheral's event) or cleared. */
export function setIrqFlag(cpu, n, on = true) {
  if (!(n >= 0 && n < IRQS)) throw new Error(`no interrupt request ${n}`);
  const k = n >> 4;
  if (!IFS_REGS.includes(k)) return;
  const w = IFS + k, b = 1 << (n & 15);
  cpu.mem[w] = on ? cpu.mem[w] | b : cpu.mem[w] & ~b;
  cpu.intDirty = true;
}

function wakes(cpu) {
  for (const k of IFS_REGS) {
    let m = cpu.mem[IFS + k] & cpu.mem[IEC + k];
    while (m) {
      const bit = 31 - Math.clz32(m & -m);
      m &= m - 1;
      if (irqPriority(cpu, k * 16 + bit) > 0) return true;
    }
  }
  return false;
}

/** The exception to take at this instruction boundary, or null. */
export function nextException(cpu) {
  cpu.intDirty = false;
  const ipl = cpu.ipl;
  if (cpu.trapReq) {
    let best = -1;
    for (let n = 0; n < TRAPS.length; n++) {
      if ((cpu.trapReq >> n) & 1 && TRAPS[n] && TRAPS[n].priority > ipl &&
          (best < 0 || TRAPS[n].priority > TRAPS[best].priority)) best = n;
    }
    if (best >= 0) return { trap: best, priority: TRAPS[best].priority, vector: TRAPS[best].vector, altVector: TRAPS[best].altVector };
  }
  // PIC24H has no global interrupt enable: an enabled flag is serviced whenever its priority is
  // higher than the CPU's current IPL (IPL = 7 masks all user interrupts).
  const intcon2 = cpu.mem[SFR.INTCON2 >> 1];
  if (ipl >= 7) {
    if (cpu.sleeping && wakes(cpu)) cpu.wake();
    return null;
  }
  const disi = (intcon2 & DISI_BIT) !== 0;
  const alternate = (intcon2 & ALTIVT) !== 0;
  let best = -1, bp = 0;
  for (const k of IFS_REGS) {
    let m = cpu.mem[IFS + k] & cpu.mem[IEC + k];
    while (m) {
      const bit = 31 - Math.clz32(m & -m), n = k * 16 + bit;
      m &= m - 1;
      const p = irqPriority(cpu, n);
      if (p > ipl && p > bp && !(disi && p < 7)) { best = n; bp = p; }
    }
  }
  if (best < 0) {
    if (cpu.sleeping && wakes(cpu)) cpu.wake();
    return null;
  }
  return { irq: best, priority: bp, vector: irqVector(best, alternate) };
}

// Entry (DS70289J 7.2): PC<15:0>, then SRL + IPL3 + PC<22:16> pushed; IPL raised; RA cleared; INTTREG
// gets ILR and VECNUM; PC loaded from the vector (primary or alternate table).
export function enterException(cpu, e) {
  const pc = cpu.pc, sr = cpu.mem[SRW];
  const alternate = (cpu.mem[SFR.INTCON2 >> 1] & ALTIVT) !== 0;
  cpu.dmask = 0;
  cpu.push(pc & 0xffff);
  cpu.push(((sr & 0xff) << 8) | (cpu.mem[CORW] & IPL3 ? 0x80 : 0) | ((pc >> 16) & 0x7f));
  cpu.mem[SRW] &= ~RA;
  if (e.trap != null) {
    cpu.trapReq &= ~(1 << e.trap);
    const t = TRAPS[e.trap];
    cpu.mem[SFR.INTCON1 >> 1] |= t.flag | (t.flag2 ?? 0);
    cpu.ipl = e.priority;
    cpu.mem[SFR.INTTREG >> 1] = (e.priority << 8) | TRAP_VECTOR_NUM[e.trap];
    cpu.pc = cpu.progWord((alternate ? e.altVector : e.vector) & 0xfffffe) & 0x7ffffe;
  } else {
    cpu.ipl = cpu.mem[SFR.INTCON1 >> 1] & NSTDIS ? 7 : e.priority;
    cpu.mem[SFR.INTTREG >> 1] = (e.priority << 8) | (e.irq + 8);
    cpu.pc = cpu.progWord(e.vector & 0xfffffe) & 0x7ffffe;
  }
  cpu.cycles += ENTRY_CYCLES;
  cpu.lastException = e;
  cpu.intDirty = true;
}

/** RETFIE's return: the frame popped, SRL, IPL3 and the PC restored. */
export function returnFromException(cpu) {
  const hi = cpu.pop(), lo = cpu.pop();
  cpu.mem[SRW] = (cpu.mem[SRW] & 0xff00) | (hi >> 8);
  cpu.mem[CORW] = (cpu.mem[CORW] & ~IPL3) | (hi & 0x80 ? IPL3 : 0);
  cpu.npc = ((hi & 0x7f) << 16) | (lo & 0xfffe);
  cpu.intDirty = true;
}
