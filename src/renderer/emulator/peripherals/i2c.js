// I2C1 master (DS70289J section 16) with the lab bench's 24LC256 I2C EEPROM (slave address 0x50-0x57).
// START / Repeated START / STOP / transmit / receive / acknowledge are timed with clock events at the
// baud rate selected by I2C1BRG: Fscl = Fcy / (2 * (I2C1BRG + 1)). The master event flag MI2C1IF is
// raised at the end of each master operation. Pins follow XC16's ALTI2C configuration word (FPOR bit 4):
// ALTI2C = ON (bit clear) maps I2C to the alternate pins ASDA1/RB5 + ASCL1/RB6; ALTI2C = OFF (or the
// erased default, bit set) maps it to SDA1/RB9 + SCL1/RB8.

import { IRQ } from '../device.js';
import { SYS } from './system.js';

export const I2C_REG = { RCV: 0x200, TRN: 0x202, BRG: 0x204, CON: 0x206, STAT: 0x208, ADD: 0x20a, MSK: 0x20c };
const I2CEN = 0x8000;
const SEN = 0x0001, RSEN = 0x0002, PEN = 0x0004, RCEN = 0x0008, ACKEN = 0x0010, ACKDT = 0x0020;
const OP_BITS = SEN | RSEN | PEN | RCEN | ACKEN;
const ACKSTAT = 0x8000, TRSTAT = 0x4000, BCL = 0x0400, IWCOL = 0x0080, I2COV = 0x0040;
const D_A = 0x0020, P_BIT = 0x0010, S_BIT = 0x0008, R_W = 0x0004, RBF = 0x0002, TBF = 0x0001;

export function attachI2c(board) {
  const cpu = board.cpu, m = cpu.mem;
  const con = () => m[I2C_REG.CON >> 1];
  const stat = () => m[I2C_REG.STAT >> 1];
  const setStat = (v) => { m[I2C_REG.STAT >> 1] = v & 0xffff; };
  const setConBits = (clr = 0, set = 0) => { m[I2C_REG.CON >> 1] = ((con() & ~clr) | set) & 0xffff; };
  const enabled = () => !!(con() & I2CEN) && !(m[SYS.PMD1 >> 1] & 0x0080);
  const st = {
    events: [], phase: 'idle', addressed: false, rw: 0, busy: false,
    txCount: 0, rxCount: 0, starts: 0, stops: 0, repStarts: 0, lastTx: 0, lastRx: 0, lastAck: 1,
  };

  const bitCycles = () => Math.max(2, 2 * ((m[I2C_REG.BRG >> 1] & 0x1ff) + 1));
  const sclBit = () => ((board.osc.fporCfg & 0x10) ? 8 : 6);
  const sdaBit = () => ((board.osc.fporCfg & 0x10) ? 9 : 5);
  const sclPin = () => `RB${sclBit()}`;
  const sdaPin = () => `RB${sdaBit()}`;

  function after(cycles, fn) {
    const wrapped = () => { st.events = st.events.filter((f) => f !== wrapped); fn(); };
    st.events.push(cpu.addClockEvent(wrapped, cycles));
  }
  function cancelEvents() {
    for (const fn of st.events) cpu.clearClockEvent(fn);
    st.events = [];
  }
  function busIdle() { board.setSignal('SCL1', 1); board.setSignal('SDA1', 1); }
  function finish() { cpu.raise(IRQ.MI2C1, true); }

  // ---- master operations
  function beginStart(repeated) {
    if (!enabled()) return;
    st.starts++; if (repeated) st.repStarts++;
    const delay = bitCycles() * 2;
    after(delay, () => {
      if (!enabled()) return;
      setConBits(SEN | RSEN);
      let s = stat();
      s = (s & ~(P_BIT | TBF | TRSTAT | D_A)) | S_BIT;
      s &= ~R_W;
      setStat(s);
      st.phase = 'addr'; st.addressed = false; st.rw = 0; st.busy = true;
      board.eepromI2C.begin();
      board.setSignal('SDA1', 0); // START: SDA falls while SCL is high
      board.setSignal('SCL1', 0);
      finish();
    });
  }

  function endStop() {
    if (!enabled()) return;
    const delay = bitCycles() * 2;
    after(delay, () => {
      if (!enabled()) return;
      setConBits(PEN | RSEN | SEN | RCEN | ACKEN);
      let s = stat();
      s = (s & ~(S_BIT | TRSTAT | TBF | D_A)) | P_BIT;
      setStat(s);
      st.stops++;
      st.phase = 'idle'; st.addressed = false; st.busy = false;
      busIdle();
      finish();
    });
  }

  function transmitByte(byte) {
    byte &= 0xff;
    m[I2C_REG.TRN >> 1] = byte;
    let s = stat();
    if (!enabled()) return;
    if (s & (TBF | TRSTAT)) {
      setStat(s | IWCOL);
      finish();
      board.logOnce('i2c-iwcol', 'warning', 'I2C1: write collision (I2C1TRN written while a transmit is in progress)');
      return;
    }
    s = (s & ~ACKSTAT) | TBF | TRSTAT;
    setStat(s);
    st.lastTx = byte; st.txCount++;
    board.setSignal('SCL1', 0); board.setSignal('SDA1', (byte >> 7) & 1);
    after(9 * bitCycles(), () => {
      if (!enabled()) return;
      const ack = processTransmit(byte);
      let n = stat();
      n &= ~(TBF | TRSTAT);
      if (ack === 0) n &= ~ACKSTAT; else n |= ACKSTAT;
      setStat(n);
      st.lastAck = ack;
      board.setSignal('SCL1', 1); board.setSignal('SDA1', 1);
      finish();
    });
  }

  /** Returns 0 for ACK, 1 for NACK, and advances the EEPROM protocol state. */
  function processTransmit(byte) {
    if (st.phase === 'addr') {
      const addr7 = (byte >> 1) & 0x7f;
      const rw = byte & 1;
      st.rw = rw;
      let s = stat();
      s = (s & ~R_W) | (rw ? R_W : 0);
      setStat(s);
      board.eepromI2C.begin();
      if (board.i2cEepromPresent && board.eepromI2C.matches(addr7)) {
        st.addressed = true;
        st.phase = rw ? 'read' : 'write';
        return 0;
      }
      st.addressed = false; st.phase = 'idle';
      return 1;
    }
    if (st.phase === 'write' && st.addressed) {
      if (!board.i2cEepromPresent) return 1;
      board.eepromI2C.writeByte(byte);
      return 0;
    }
    return 1;
  }

  function receiveByte() {
    if (!enabled()) return;
    let s = stat();
    if (s & RBF) setStat(s | I2COV); // receive overflow: flagged, byte still replaced
    board.setSignal('SCL1', 0); board.setSignal('SDA1', 0);
    after(8 * bitCycles(), () => {
      if (!enabled()) return;
      let value = 0xff;
      if (board.i2cEepromPresent && st.addressed && st.phase === 'read') value = board.eepromI2C.readByte();
      m[I2C_REG.RCV >> 1] = value;
      let n = stat();
      const overflow = !!(n & RBF);
      n |= RBF;
      if (overflow) n |= I2COV;
      setStat(n);
      setConBits(RCEN);
      st.lastRx = value; st.rxCount++;
      board.setSignal('SCL1', 1); board.setSignal('SDA1', 1);
      finish();
    });
  }

  function acknowledge() {
    if (!enabled()) return;
    const nack = !!(con() & ACKDT);
    after(9 * bitCycles(), () => {
      if (!enabled()) return;
      setConBits(ACKEN);
      let s = stat();
      s &= ~RBF;
      if (nack) { s &= ~D_A; st.addressed = false; st.phase = 'idle'; }
      setStat(s);
      board.setSignal('SCL1', 1); board.setSignal('SDA1', 1);
      finish();
    });
  }

  function abort() {
    cancelEvents();
    st.busy = false; st.phase = 'idle'; st.addressed = false;
    setConBits(OP_BITS | 0x1000); // clear operation bits; SCLREL released
    let s = stat();
    s &= ~(TBF | TRSTAT | D_A);
    setStat(s);
    busIdle();
  }

  // ---- SFR hooks
  cpu.writeHooks[I2C_REG.CON] = (nv, old) => {
    const nvMasked = nv & 0xbfff;
    m[I2C_REG.CON >> 1] = nvMasked;
    const wasEnabled = !!(old & I2CEN);
    const nowEnabled = !!(nvMasked & I2CEN);
    if (wasEnabled && !nowEnabled) { abort(); return true; }
    if (!nowEnabled) return true;
    const rising = (bit) => (nvMasked & bit) && !(old & bit);
    if (rising(SEN)) beginStart(false);
    else if (rising(RSEN)) beginStart(true);
    if (rising(PEN)) endStop();
    if (rising(RCEN)) receiveByte();
    if (rising(ACKEN)) acknowledge();
    if (!st.busy && !(nvMasked & 0x1000)) m[I2C_REG.CON >> 1] |= 0x1000; // SCLREL stays released when idle
    return true;
  };
  cpu.writeHooks[I2C_REG.STAT] = (nv, old) => {
    // Software may only clear BCL, IWCOL and I2COV (write 0); all other bits are hardware status.
    let s = old;
    if (!(nv & BCL)) s &= ~BCL;
    if (!(nv & IWCOL)) s &= ~IWCOL;
    if (!(nv & I2COV)) s &= ~I2COV;
    setStat(s);
    return true;
  };
  cpu.writeHooks[I2C_REG.TRN] = (nv) => { transmitByte(nv & 0xff); return true; };
  cpu.readHooks[I2C_REG.RCV] = () => {
    const v = m[I2C_REG.RCV >> 1] & 0xff;
    setStat(stat() & ~RBF);
    return v;
  };
  cpu.writeHooks[I2C_REG.RCV] = () => true;
  cpu.writeHooks[I2C_REG.BRG] = (nv) => { m[I2C_REG.BRG >> 1] = nv & 0x01ff; return true; };
  cpu.writeHooks[I2C_REG.ADD] = (nv) => { m[I2C_REG.ADD >> 1] = nv & 0x03ff; return true; };
  cpu.writeHooks[I2C_REG.MSK] = (nv) => { m[I2C_REG.MSK >> 1] = nv & 0x03ff; return true; };

  function reset() {
    cancelEvents();
    st.busy = false; st.phase = 'idle'; st.addressed = false; st.rw = 0;
    st.txCount = 0; st.rxCount = 0; st.starts = 0; st.stops = 0; st.repStarts = 0;
    st.lastTx = 0; st.lastRx = 0; st.lastAck = 1;
    m[I2C_REG.RCV >> 1] = 0; m[I2C_REG.TRN >> 1] = 0x00ff; m[I2C_REG.BRG >> 1] = 0;
    m[I2C_REG.CON >> 1] = 0x1000; m[I2C_REG.STAT >> 1] = 0; m[I2C_REG.ADD >> 1] = 0; m[I2C_REG.MSK >> 1] = 0;
    board.signals.SCL1 = 1; board.signals.SDA1 = 1;
  }

  function snapshot() {
    return {
      enabled: enabled(), phase: st.phase, busy: st.busy, addressed: st.addressed, rw: st.rw,
      txCount: st.txCount, rxCount: st.rxCount, starts: st.starts, stops: st.stops, repStarts: st.repStarts,
      lastTx: st.lastTx, lastRx: st.lastRx, lastAck: st.lastAck,
      con: con(), stat: stat(), brg: m[I2C_REG.BRG >> 1],
      baud: board.fcy / Math.max(1, 2 * ((m[I2C_REG.BRG >> 1] & 0x1ff) + 1)),
      sclPin: sclPin(), sdaPin: sdaPin(), alt: !(board.osc.fporCfg & 0x10),
      eepromPresent: !!board.i2cEepromPresent, eepromAddress: board.eepromI2C.baseAddress,
    };
  }

  function afterCircuitChange() {
    // EEPROM removed/added or address changed: forget any previous addressing state.
    st.addressed = false;
    if (st.phase === 'read' || st.phase === 'write') st.phase = 'idle';
  }

  board.i2c = {
    snapshot,
    afterCircuitChange,
    ownsPin(port, bit) { return enabled() && port === 'B' && (bit === sclBit() || bit === sdaBit()); },
    pinLevel(port, bit) { return board.signals[bit === sclBit() ? 'SCL1' : 'SDA1'] ? 1 : 0; },
    ownedPinKeys() { return enabled() ? [sclPin(), sdaPin()] : []; },
  };
  board.resetHandlers.push(reset);
}
