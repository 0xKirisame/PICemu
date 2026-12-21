// UART1 (DS70289J section 17).
// Transmit: writes to U1TXREG are shifted out at the programmed baud rate; the start/data/stop bits
// drive the virtual U1TX signal (and a PPS-mapped pin), and completed bytes are appended to the
// serial terminal stream. Receive: the terminal injects bytes into U1RXREG/URXDA.
// Interrupts: U1RXIF, U1TXIF, U1EIF (error).

import { IRQ } from '../device.js';
import { SYS } from './system.js';

export const UART_REG = { MODE: 0x220, STA: 0x222, TXREG: 0x224, RXREG: 0x226, BRG: 0x228 };

const UARTEN = 0x8000, LPBACK = 0x0040, BRGH = 0x0008;
const UTXISEL1 = 0x8000, UTXISEL0 = 0x2000, UTXEN = 0x0400, UTXBF = 0x0200, TRMT = 0x0100;
const URXDA = 0x0001, OERR = 0x0002, FERR = 0x0004, PERR = 0x0008, RIDLE = 0x0010;
const STA_WRITE = 0xf4e0, STA_READ = 0x0b1f;
const MODE_WRITE = 0xbbff;

export function attachUart(board) {
  const cpu = board.cpu, m = cpu.mem;
  const mode = () => m[UART_REG.MODE >> 1];
  const sta = () => m[UART_REG.STA >> 1];
  const setSta = (v) => { m[UART_REG.STA >> 1] = v & 0xffff; };
  const tx = {
    active: false, byte: 0, hold: null, events: [], all: '', pending: '', count: 0, rxCount: 0,
    rxQueue: [], rxEvent: null,
  };

  function baud() {
    const brg = m[UART_REG.BRG >> 1] + 1;
    return (mode() & BRGH) ? board.fcy / (4 * brg) : board.fcy / (16 * brg);
  }
  function bitCycles() {
    const brg = m[UART_REG.BRG >> 1] + 1;
    return Math.max(1, Math.round((mode() & BRGH) ? 4 * brg : 16 * brg));
  }
  function utxisel() {
    const s = sta();
    return ((s & UTXISEL1) ? 2 : 0) | ((s & UTXISEL0) ? 1 : 0);
  }
  function txEnabled() { return !!(mode() & UARTEN) && !!(sta() & UTXEN) && !(m[SYS.PMD1 >> 1] & 0x0020); }

  function cancelEvents() {
    for (const fn of tx.events) cpu.clearClockEvent(fn);
    tx.events = [];
  }

  function emitByte(byte) {
    const ch = String.fromCharCode(byte & 0xff);
    tx.all += ch;
    if (tx.all.length > 131072) tx.all = tx.all.slice(-65536);
    tx.pending += ch;
    tx.count++;
    if ((mode() & LPBACK) && (mode() & UARTEN)) enqueueRx(byte, true);
  }

  function startShift() {
    if (tx.active || tx.hold === null || !txEnabled()) return;
    const byte = tx.hold & 0xff;
    tx.hold = null;
    tx.active = true;
    tx.byte = byte;
    let s = sta();
    s &= ~(UTXBF | TRMT);
    setSta(s);
    cpu.raise(IRQ.U1TX, false);
    const bits = bitCycles();
    const inv = !!(s & 0x4000);
    const signal = (v) => board.setSignal('U1TX', inv ? !v : v);
    signal(0); // start bit
    for (let i = 0; i < 8; i++) {
      const level = (byte >> i) & 1;
      const fn = cpu.addClockEvent(() => signal(level), (i + 1) * bits);
      tx.events.push(fn);
    }
    tx.events.push(cpu.addClockEvent(() => signal(1), 9 * bits)); // stop bit
    tx.events.push(cpu.addClockEvent(() => finishShift(byte), 10 * bits));
  }

  function finishShift(byte) {
    tx.events = [];
    tx.active = false;
    emitByte(byte);
    if (tx.hold !== null && txEnabled()) { startShift(); return; }
    // Transmission complete: TSR empty.
    let s = sta();
    s |= TRMT;
    s &= ~UTXBF;
    setSta(s);
    if (utxisel() !== 0) cpu.raise(IRQ.U1TX, true);
    else cpu.raise(IRQ.U1TX, true); // buffer is empty, so TXIF is set (UTXISEL = 00)
  }

  function abortTx() {
    cancelEvents();
    tx.active = false; tx.hold = null;
    let s = sta();
    s = (s & ~UTXBF) | TRMT;
    setSta(s);
    board.setSignal('U1TX', 1);
    cpu.raise(IRQ.U1TX, false);
  }

  function updateEnable(wasEnabled, nowEnabled) {
    if (!nowEnabled) { if (tx.active || tx.hold !== null) abortTx(); return; }
    if (!wasEnabled) {
      let s = sta();
      s = (s & ~UTXBF) | TRMT;
      setSta(s);
      if (utxisel() === 0) cpu.raise(IRQ.U1TX, true);
      startShift();
    }
  }

  // ---- receiver: bytes are queued and delivered at the frame rate (10 bit times per byte)
  function deliverByte(byte) {
    if (!(mode() & UARTEN) || (m[SYS.PMD1 >> 1] & 0x0020)) return false;
    let s = sta();
    if (s & URXDA) {
      s |= OERR;
      setSta(s);
      cpu.raise(IRQ.U1E, true);
      return false;
    }
    m[UART_REG.RXREG >> 1] = byte & 0x00ff;
    s = (s & ~(OERR | PERR | FERR | RIDLE)) | URXDA;
    setSta(s);
    cpu.raise(IRQ.U1RX, true);
    tx.rxCount++;
    return true;
  }

  function pumpRx(delay, force = false) {
    if (tx.rxEvent || !tx.rxQueue.length) return;
    if (!(mode() & UARTEN) || (!force && board.uartBridgePresent === false)) { tx.rxQueue.length = 0; return; }
    const run = () => {
      tx.rxEvent = null;
      if (!(mode() & UARTEN) || (!force && board.uartBridgePresent === false)) { tx.rxQueue.length = 0; return; }
      const b = tx.rxQueue.shift();
      deliverByte(b);
      if (tx.rxQueue.length) pumpRx(10 * bitCycles(), force);
    };
    if (delay > 0) tx.rxEvent = cpu.addClockEvent(run, delay);
    else run();
  }

  // External bytes from the UART bridge (or internal loopback when force = true).
  function enqueueRx(byte, force = false) {
    if (!force && board.uartBridgePresent === false) return false;
    if (!(mode() & UARTEN) || (m[SYS.PMD1 >> 1] & 0x0020)) return false;
    tx.rxQueue.push(byte & 0xff);
    pumpRx(0, force);
    return true;
  }

  // ---- SFR hooks
  cpu.writeHooks[UART_REG.MODE] = (nv) => {
    const old = mode();
    const nvMasked = nv & MODE_WRITE;
    m[UART_REG.MODE >> 1] = nvMasked;
    const wasEnabled = !!(old & UARTEN) && !!(sta() & UTXEN);
    const nowEnabled = !!(nvMasked & UARTEN) && !!(sta() & UTXEN);
    if (wasEnabled !== nowEnabled) updateEnable(wasEnabled, nowEnabled);
    if (!(nvMasked & UARTEN)) abortTx();
    return true;
  };

  cpu.writeHooks[UART_REG.STA] = (nv) => {
    const old = sta();
    const newSta = (nv & STA_WRITE) | (old & STA_READ);
    setSta(newSta);
    const wasEnabled = !!(mode() & UARTEN) && !!(old & UTXEN);
    const nowEnabled = !!(mode() & UARTEN) && !!(newSta & UTXEN);
    if (wasEnabled !== nowEnabled) updateEnable(wasEnabled, nowEnabled);
    if (!(newSta & UTXEN)) abortTx();
    return true;
  };

  cpu.writeHooks[UART_REG.TXREG] = (nv) => {
    m[UART_REG.TXREG >> 1] = nv & 0x01ff;
    if (!txEnabled()) return true;
    tx.hold = nv & 0xff;
    let s = sta();
    s = (s & ~TRMT) | UTXBF;
    setSta(s);
    cpu.raise(IRQ.U1TX, false);
    startShift();
    return true;
  };

  cpu.readHooks[UART_REG.RXREG] = () => {
    const v = m[UART_REG.RXREG >> 1] & 0x00ff;
    let s = sta();
    s = (s & ~(URXDA | OERR)) | RIDLE;
    setSta(s);
    cpu.raise(IRQ.U1RX, false);
    return v;
  };

  cpu.writeHooks[UART_REG.RXREG] = () => true; // read-only

  cpu.writeHooks[UART_REG.BRG] = (nv) => { m[UART_REG.BRG >> 1] = nv & 0xffff; return true; };

  function reset() {
    cancelEvents();
    if (tx.rxEvent) { cpu.clearClockEvent(tx.rxEvent); tx.rxEvent = null; }
    tx.rxQueue.length = 0;
    tx.active = false; tx.hold = null; tx.byte = 0;
    tx.all = ''; tx.pending = ''; tx.count = 0; tx.rxCount = 0;
    m[UART_REG.MODE >> 1] = 0;
    m[UART_REG.STA >> 1] = 0x0110;
    m[UART_REG.TXREG >> 1] = 0;
    m[UART_REG.RXREG >> 1] = 0;
    m[UART_REG.BRG >> 1] = 0;
    board.signals.U1TX = 1;
  }

  function snapshot() {
    const s = sta(), mo = mode();
    return {
      uarten: !!(mo & UARTEN), utxen: !!(s & UTXEN), brgh: !!(mo & BRGH),
      brg: m[UART_REG.BRG >> 1], baud: baud(), utxbf: !!(s & UTXBF), trmt: !!(s & TRMT),
      urxda: !!(s & URXDA), oerr: !!(s & OERR), txBusy: tx.active || tx.hold !== null,
      txCount: tx.count, rxCount: tx.rxCount, mode: mo, sta: s, txreg: m[UART_REG.TXREG >> 1],
      rxreg: m[UART_REG.RXREG >> 1], utxisel: utxisel(),
    };
  }

  function takeTx() { const p = tx.pending; tx.pending = ''; return p; }
  function clearTx() { tx.all = ''; tx.pending = ''; }

  board.uart = {
    snapshot, takeTx, clearTx, receiveByte: enqueueRx,
    receiveString(str) {
      if (board.uartBridgePresent === false || !(mode() & UARTEN)) return 0;
      let n = 0;
      for (const c of String(str)) { tx.rxQueue.push(c.charCodeAt(0) & 0xff); n++; }
      pumpRx(0, false);
      return n;
    },
    get all() { return tx.all; },
  };
  board.resetHandlers.push(reset);
}
