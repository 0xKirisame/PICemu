// SPI1 master (DS70289J section 15) with an optional 25LC256 SPI EEPROM from the circuit.
// The EEPROM's /CS is wired to the pin selected in the circuit (circuit part type spi_eeprom).
// SDO1/SCK1OUT reach pins through PPS RPOR; SDI1 is read from the RPn selected by RPINR20<4:0>.
// Transfers are clocked at the SPI prescaler rate.

import { IRQ } from '../device.js';
import { SYS } from './system.js';

export const SPI_REG = { STAT: 0x240, CON1: 0x242, CON2: 0x244, BUF: 0x248 };
const SPIEN = 0x8000, SPIROV = 0x0040, SPITBF = 0x0002, SPIRBF = 0x0001;
const MSTEN = 0x0020, CKP = 0x0040, MODE16 = 0x0400, DISSDO = 0x0800;
const PPRIMARY = [64, 16, 4, 1];

export function attachSpi(board) {
  const cpu = board.cpu, m = cpu.mem;
  const stat = () => m[SPI_REG.STAT >> 1];
  const con1 = () => m[SPI_REG.CON1 >> 1];
  const st = {
    busy: false, txWord: 0, rxWord: 0, events: [], miso: 0, transfers: 0, bytes: 0, lastTx: 0, lastRx: 0,
  };

  const enabled = () => !!(stat() & SPIEN) && !(m[SYS.PMD1 >> 1] & 0x0008);
  const master = () => enabled() && !!(con1() & MSTEN);
  const csPin = () => board.spiCsPin || null;
  const present = () => !!board.spiEepromPresent && !!csPin();
  const csLow = () => present() && board.pinLevel(csPin()) === 0;

  function cyclesPerBit() {
    const c = con1();
    const secondary = 8 - ((c >> 2) & 7);
    const primary = PPRIMARY[c & 3];
    return Math.max(1, secondary * primary);
  }

  function cancelEvents() { for (const fn of st.events) cpu.clearClockEvent(fn); st.events = []; }

  function complete() {
    st.events = [];
    st.busy = false;
    let s = stat();
    s = (s & ~SPITBF) | SPIRBF;
    m[SPI_REG.STAT >> 1] = s;
    m[SPI_REG.BUF >> 1] = st.rxWord & 0xffff;
    st.lastTx = st.txWord; st.lastRx = st.rxWord;
    st.transfers++;
    cpu.raise(IRQ.SPI1, true);
    board.setSignal('SCK1OUT', (con1() & CKP) ? 1 : 0);
  }

  function startTransfer(txWord) {
    if (!master()) return;
    if (st.busy) {
      m[SPI_REG.STAT >> 1] = stat() | SPIROV;
      cpu.raise(IRQ.SPI1E, true);
      return;
    }
    const bits = (con1() & MODE16) ? 16 : 8;
    const cpb = cyclesPerBit();
    txWord = bits === 16 ? txWord & 0xffff : txWord & 0xff;
    let rxWord;
    if (csLow()) {
      if (bits === 16) rxWord = ((board.eepromSPI.transfer((txWord >> 8) & 0xff) << 8) | board.eepromSPI.transfer(txWord & 0xff)) & 0xffff;
      else rxWord = board.eepromSPI.transfer(txWord & 0xff) & 0xff;
      st.bytes += bits / 8;
    } else {
      rxWord = bits === 16 ? 0xffff : 0xff; // no EEPROM selected: MISO floats high
    }
    st.busy = true; st.txWord = txWord; st.rxWord = rxWord;
    m[SPI_REG.STAT >> 1] = (stat() & ~SPIRBF) | SPITBF;

    const idle = (con1() & CKP) ? 1 : 0;
    const active = 1 - idle;
    const bitAt = (i) => ({ tx: (txWord >> (bits - 1 - i)) & 1, rx: (rxWord >> (bits - 1 - i)) & 1 });
    const drive = (i) => {
      const b = bitAt(i);
      if (!(con1() & DISSDO)) board.setSignal('SDO1', b.tx);
      st.miso = b.rx;
    };
    const first = bitAt(0);
    if (!(con1() & DISSDO)) board.setSignal('SDO1', first.tx);
    st.miso = first.rx;
    board.setSignal('SCK1OUT', active);
    const total = bits * cpb;
    for (let i = 0; i < bits; i++) {
      const fall = Math.round(i * cpb + cpb / 2);
      if (fall > 0 && fall < total) {
        st.events.push(cpu.addClockEvent(() => {
          if (st.busy) board.setSignal('SCK1OUT', idle);
        }, fall));
      }
      if (i + 1 < bits) {
        const rise = (i + 1) * cpb;
        st.events.push(cpu.addClockEvent(() => {
          if (!st.busy) return;
          drive(i + 1);
          board.setSignal('SCK1OUT', active);
        }, rise));
      }
    }
    st.events.push(cpu.addClockEvent(complete, total));
  }

  function abort() {
    cancelEvents();
    st.busy = false;
    let s = stat();
    s &= ~(SPITBF | SPIRBF);
    m[SPI_REG.STAT >> 1] = s;
    board.setSignal('SCK1OUT', (con1() & CKP) ? 1 : 0);
    board.setSignal('SDO1', 0);
  }

  cpu.writeHooks[SPI_REG.STAT] = (nv, old) => {
    const was = !!(old & SPIEN);
    const newStat = (nv & 0xa040) | (old & 0x0013);
    m[SPI_REG.STAT >> 1] = newStat;
    if (was && !(newStat & SPIEN)) abort();
    return true;
  };
  cpu.writeHooks[SPI_REG.CON1] = (nv) => {
    m[SPI_REG.CON1 >> 1] = nv & 0x1fff;
    if (!st.busy) board.setSignal('SCK1OUT', (nv & CKP) ? 1 : 0);
    return true;
  };
  cpu.writeHooks[SPI_REG.CON2] = (nv) => { m[SPI_REG.CON2 >> 1] = nv & 0xe201; return true; };
  cpu.writeHooks[SPI_REG.BUF] = (nv) => {
    m[SPI_REG.BUF >> 1] = nv & 0xffff;
    if (master()) startTransfer(nv & 0xffff);
    return true;
  };
  cpu.readHooks[SPI_REG.BUF] = () => {
    const bits = (con1() & MODE16) ? 16 : 8;
    const v = st.rxWord & (bits === 16 ? 0xffff : 0xff);
    let s = stat();
    s &= ~SPIRBF;
    m[SPI_REG.STAT >> 1] = s;
    return v;
  };

  function onCS(low) { board.eepromSPI.setCS(low); }

  // Called from onPinEdge for every pin that changes level.
  function onPinChange(key, level) {
    if (key === csPin()) onCS(present() && level === 0);
  }

  // The circuit changed the EEPROM presence or its /CS pin: release the old select, then follow the new pin.
  function afterCircuitChange() {
    onCS(false);
    if (present() && board.pinLevel(csPin()) === 0) onCS(true);
  }

  function afterResetPins() { onCS(csLow()); }

  /** True when the EEPROM drives MISO on this pin (fitted, selected and mapped as SDI1 input). */
  function misoActive(pinKey) {
    if (!present() || !csLow()) return false;
    const rp = board.rpInput(0x6a8, 0);
    return rp < 16 && pinKey === `RB${rp}`;
  }

  /** MISO level seen by the CPU on its SDI1 pin. */
  function misoLevel(pinKey) {
    return present() && csLow() ? (st.miso ? 1 : 0) : 0;
  }

  function reset() {
    cancelEvents();
    st.busy = false; st.miso = 0; st.transfers = 0; st.bytes = 0; st.lastTx = 0; st.lastRx = 0;
    m[SPI_REG.STAT >> 1] = 0; m[SPI_REG.CON1 >> 1] = 0; m[SPI_REG.CON2 >> 1] = 0; m[SPI_REG.BUF >> 1] = 0;
    board.signals.SCK1OUT = 0; board.signals.SDO1 = 0;
  }

  function snapshot() {
    return {
      enabled: enabled(), master: master(), mode16: !!(con1() & MODE16), busy: st.busy,
      transfers: st.transfers, bytes: st.bytes, lastTx: st.lastTx, lastRx: st.lastRx,
      present: present(), csLow: csLow(), cyclesPerBit: cyclesPerBit(), stat: stat(), con1: con1(), rbuf: st.rxWord,
      sdo: board.signals.SDO1, sck: board.signals.SCK1OUT, csPin: csPin(),
    };
  }

  board.spi = { snapshot, onCS, onPinChange, afterCircuitChange, afterResetPins, misoLevel, misoActive };
  board.resetHandlers.push(reset);
}
