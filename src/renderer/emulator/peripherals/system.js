// Oscillator, clock switching, RCON and watchdog for the PIC24HJ32GP202 (DS70289J sections 8, 9 and 18).
// The FRC is modelled at its 7.37 MHz nominal frequency, LPRC at 31 kHz, SOSC at 32.768 kHz and the
// primary oscillator at 8 MHz. Fcy = Fosc / 2.

import { CONFIG_WORDS } from '../device.js';

export const SYS = {
  RCON: 0x740, OSCCON: 0x742, CLKDIV: 0x744, PLLFBD: 0x746, OSCTUN: 0x748,
  NVMCON: 0x760, NVMKEY: 0x766, PMD1: 0x770, PMD2: 0x772,
};

export const FRC_HZ = 7_370_000;
export const LPRC_HZ = 31_000;
export const SOSC_HZ = 32_768;
export const PRIMARY_HZ = 8_000_000;

const FRCDIV = [1, 2, 4, 8, 16, 32, 64, 256];
const PLLPOST = [2, 4, 4, 8];

export function attachSystem(board) {
  const cpu = board.cpu;

  const osc = {
    fnosc: 7,
    source: 7,
    poscmd: 3,
    iol1way: true,
    iolock: false,
    iolockClearedOnce: false,
    lowStage: 0,
    highStage: 0,
    fwdtCfg: 0xff,
    fporCfg: 0xffff,
    ficdCfg: 0xffff,
    foscCfg: 0xffff,
    nvmUnlock: 0,

    cfg(addr) {
      const w = cpu.configSpace.get(addr);
      return (w === undefined ? 0xffffff : w) & 0xffff;
    },

    /** Current system oscillator frequency in Hz. */
    fosc() {
      const clkdiv = cpu.mem[SYS.CLKDIV >> 1] ?? 0x3040;
      const pllfbd = cpu.mem[SYS.PLLFBD >> 1] ?? 0x0030;
      const n1 = (clkdiv & 0x1f) + 2;
      const n2 = PLLPOST[(clkdiv >> 6) & 3];
      const m = (pllfbd & 0x1ff) + 2;
      const frcDiv = FRCDIV[(clkdiv >> 8) & 7];
      const pll = (fin) => Math.min(200_000_000, fin * m / (n1 * n2));
      switch (this.source) {
        case 0: return FRC_HZ / frcDiv;                       // FRC
        case 1: return pll(FRC_HZ);                           // FRCPLL
        case 2: return PRIMARY_HZ;                            // Primary (XT/HS/EC, 8 MHz bench crystal)
        case 3: return pll(PRIMARY_HZ);                       // Primary with PLL
        case 4: return SOSC_HZ;                               // Secondary oscillator
        case 5: return LPRC_HZ;                               // LPRC
        case 6: return FRC_HZ / 16;                           // FRC divided by 16
        default: return FRC_HZ / frcDiv;                      // FRC with postscaler
      }
    },

    reset(cause = 'power-on') {
      const foscsel = this.cfg(CONFIG_WORDS.FOSCSEL);
      this.foscCfg = this.cfg(CONFIG_WORDS.FOSC);
      this.fwdtCfg = this.cfg(CONFIG_WORDS.FWDT);
      this.fporCfg = this.cfg(CONFIG_WORDS.FPOR);
      this.ficdCfg = this.cfg(CONFIG_WORDS.FICD);
      this.fnosc = foscsel & 7;
      this.source = this.fnosc;
      this.poscmd = this.foscCfg & 3;
      this.iol1way = !!(this.foscCfg & 0x20);
      this.iolock = false;
      this.iolockClearedOnce = false;
      this.lowStage = 0;
      this.highStage = 0;
      this.nvmUnlock = 0;

      cpu.mem[SYS.CLKDIV >> 1] = 0x3040; // datasheet reset value
      cpu.mem[SYS.PLLFBD >> 1] = 0x0030;
      cpu.mem[SYS.OSCTUN >> 1] = 0;
      cpu.mem[SYS.PMD1 >> 1] = 0;
      cpu.mem[SYS.PMD2 >> 1] = 0;
      cpu.mem[SYS.NVMCON >> 1] = 0;
      cpu.mem[SYS.NVMKEY >> 1] = 0;
      const pll = this.source === 1 || this.source === 3;
      cpu.mem[SYS.OSCCON >> 1] = (this.source << 12) | (this.source << 8) | (pll ? 0x20 : 0);

      let rcon = 0;
      if (cause === 'power-on') rcon |= 0x0001;
      else if (cause === 'watchdog') rcon |= 0x0010;
      else if (cause === 'RESET instruction') rcon |= 0x0040;
      else rcon |= 0x4000; // illegal instruction / uninitialized W pointer
      if (cause === 'MCLR') rcon |= 0x0001; // bench reset button: treat as a clean power-on
      cpu.mem[SYS.RCON >> 1] = rcon;
    },

    get fcy() { return Math.max(1, this.fosc() / 2); },

    applyLowByte(b) {
      const w = SYS.OSCCON >> 1;
      const old = cpu.mem[w];
      let low = b & 0xff;
      const wantIolock = (low & 0x40) !== 0;
      const oldIolock = this.iolock;
      if (!wantIolock) {
        if (oldIolock && this.iol1way && this.iolockClearedOnce) low |= 0x40;
        else if (oldIolock) { this.iolockClearedOnce = true; this.iolock = false; }
        else this.iolock = false;
      } else { this.iolock = true; }
      const oswen = (low & 0x01) !== 0;
      const nosc = (old >> 8) & 0x0007;
      let high = old & 0xff00;
      if (oswen) {
        this.source = nosc;
        high = (high & 0x8000) | (nosc << 12);
        const pll = this.source === 1 || this.source === 3;
        low = (low & ~0x21) | (pll ? 0x20 : 0);
        this.lowStage = 0;
        this.highStage = 0;
        board.log('info', `Clock switched to source ${nosc}; Fosc = ${(this.fosc() / 1e6).toFixed(3)} MHz, Fcy = ${(this.fcy / 1e6).toFixed(3)} MIPS`);
        board.rescheduleTimers?.();
      }
      cpu.mem[w] = (high & 0xff00) | (low & 0x00ff);
    },

    applyHighByte(b) {
      const w = SYS.OSCCON >> 1;
      const old = cpu.mem[w];
      const high = old & 0xff00;
      // COSC is read-only; NOSC<2:0> lives in the high byte's low three bits
      cpu.mem[w] = (high & 0xf000) | ((b & 0x07) << 8) | (old & 0x00ff);
    },
  };

  board.osc = osc;
  Object.defineProperty(board, 'fcy', { get: () => osc.fcy });

  // OSCCON: low byte requires 0x46,0x57; high byte requires 0x78,0x9A.
  cpu.writeHooks[SYS.OSCCON] = (nv, old, addr, mask) => {
    const w = addr >> 1;
    if (mask === 0x00ff) {
      const b = nv & 0xff;
      if (osc.lowStage === 0 && b === 0x46) { osc.lowStage = 1; return true; }
      if (osc.lowStage === 1 && b === 0x57) { osc.lowStage = 2; return true; }
      if (osc.lowStage === 2) { osc.applyLowByte(b); osc.lowStage = 0; return true; }
      osc.lowStage = 0;
      return true; // ignored without unlock sequence
    }
    if (mask === 0xff00) {
      const b = (nv >> 8) & 0xff;
      if (osc.highStage === 0 && b === 0x78) { osc.highStage = 1; return true; }
      if (osc.highStage === 1 && b === 0x9a) { osc.highStage = 2; return true; }
      if (osc.highStage === 2) { osc.applyHighByte(b); osc.highStage = 0; return true; }
      osc.highStage = 0;
      return true;
    }
    // word writes are only accepted after a low-byte unlock
    if (osc.lowStage === 2) { osc.applyHighByte(nv >> 8); osc.applyLowByte(nv & 0xff); osc.lowStage = 0; return true; }
    cpu.mem[w] = old;
    return true;
  };

  cpu.writeHooks[SYS.CLKDIV] = (nv) => { cpu.mem[SYS.CLKDIV >> 1] = nv & 0xffdf; return true; };
  cpu.writeHooks[SYS.PLLFBD] = (nv) => { cpu.mem[SYS.PLLFBD >> 1] = nv & 0x01ff; return true; };
  cpu.writeHooks[SYS.OSCTUN] = (nv) => { cpu.mem[SYS.OSCTUN >> 1] = nv & 0x003f; return true; };

  // RCON: status bits are set by resets; CM, VREGS, EXTR, SWDTEN are writable.
  cpu.writeHooks[SYS.RCON] = (nv, old) => {
    const w = SYS.RCON >> 1;
    cpu.mem[w] = (nv & 0x03a0) | (old & 0xfc5f);
    return true;
  };

  // NVMKEY unlock for NVMCON writes (flash programming itself is not supported on the emulator;
  // table writes remain in the write latches, which is enough for read-back/checksum code).
  cpu.writeHooks[SYS.NVMKEY] = (nv) => { osc.nvmUnlock = ((osc.nvmUnlock << 8) | (nv & 0xff)) & 0xffff; return false; };
  cpu.writeHooks[SYS.NVMCON] = (nv, old, addr, mask) => {
    const w = SYS.NVMCON >> 1;
    if ((nv & 0x8000) && osc.nvmUnlock === 0x55aa) {
      osc.nvmUnlock = 0;
      cpu.mem[w] = nv & 0x7fff;
      board.log('warning', 'NVMCON: flash erase/write requested; flash programming is not emulated (write latches kept)');
      return true;
    }
    cpu.mem[w] = (nv & 0x7fff) | (old & 0x8000);
    return true;
  };

  // ---- watchdog timer
  let wdtEvent = null;
  const wdt = {
    get enabled() { return !!(osc.fwdtCfg & 0x80) || !!(cpu.mem[SYS.RCON >> 1] & 0x0020); },
    get periodSeconds() {
      const pre = (osc.fwdtCfg & 0x10) ? 128 : 32;
      const post = ((osc.fwdtCfg & 0x0f) + 1);
      return (pre / LPRC_HZ) * post;
    },
    schedule() {
      if (wdtEvent) { cpu.clearClockEvent(wdtEvent); wdtEvent = null; }
      if (!this.enabled) return;
      const cycles = Math.max(64, Math.round(this.periodSeconds * board.fcy));
      wdtEvent = cpu.addClockEvent(() => { wdtEvent = null; board.reset('watchdog'); }, cycles);
    },
    clear() { this.schedule(); },
  };
  board.wdt = wdt;

  // RCON write hook above schedules the WDT when SWDTEN changes
  const baseRconHook = cpu.writeHooks[SYS.RCON];
  cpu.writeHooks[SYS.RCON] = (nv, old, addr, mask) => {
    const took = baseRconHook(nv, old, addr, mask);
    if (((nv ^ old) & 0x0020) !== 0) wdt.schedule();
    return took;
  };

  board.systemReset = (cause) => {
    osc.reset(cause);
    wdt.schedule();
  };
}
