// PIC24HJ32GP202 virtual device: CPU core + this device's SFRs and peripherals.
// The module is UI-agnostic: the Electron renderer, tests and the lab bench all drive the same object.

import { CPU } from './cpu.js';
import {
  SFR, IRQ, C, Z, N, OV, DC, RA, IPL3, PSV, NSTDIS, DISI_BIT, ALTIVT, RAM_START, RAM_END, SFR_END,
  IFS_BASE, IEC_BASE,
} from './device.js';
import { IO_PINS, PINS, tempToVolts, lightToVolts } from './pins.js';
import { analogChannelForPin, KEYPAD_COLS } from './circuit.js';
import { attachSystem, SYS } from './peripherals/system.js';
import { attachTimers } from './peripherals/timers.js';
import { attachOc } from './peripherals/oc.js';
import { attachUart } from './peripherals/uart.js';
import { attachSpi } from './peripherals/spi.js';
import { attachI2c } from './peripherals/i2c.js';
import { attachAdc } from './peripherals/adc.js';
import { attachLcd } from './peripherals/lcd.js';
import { EEPROM24LC256, EEPROM25LC256 } from './peripherals/memories.js';

const GPIO = {
  TRISA: 0x2c0, PORTA: 0x2c2, LATA: 0x2c4, ODCA: 0x2c6,
  TRISB: 0x2c8, PORTB: 0x2ca, LATB: 0x2cc, ODCB: 0x2ce,
};
const CN = { CNEN1: 0x60, CNEN2: 0x62, CNPU1: 0x68, CNPU2: 0x6a };

const PPS_IN_RESET = {
  0x680: 0x1f00, 0x682: 0x001f, 0x686: 0x1f1f, 0x68e: 0x1f1f, 0x694: 0x1f1f,
  0x696: 0x001f, 0x6a4: 0x1f1f, 0x6a8: 0x1f1f, 0x6aa: 0x001f,
};
const PPS_IN_MASK = {
  0x680: 0x1f00, 0x682: 0x001f, 0x686: 0x1f1f, 0x68e: 0x1f1f, 0x694: 0x1f1f,
  0x696: 0x001f, 0x6a4: 0x1f1f, 0x6a8: 0x1f1f, 0x6aa: 0x001f,
};
const PPS_OUT_RESET = [0x6c0, 0x6c2, 0x6c4, 0x6c6, 0x6c8, 0x6ca, 0x6cc, 0x6ce].map((a) => [a, 0]);

/** PPS output function codes (DS70289J table 10-2). */
export const PPS_OUT_FUNCS = {
  0: null, 3: 'U1TX', 4: 'U1RTS', 7: 'SDO1', 8: 'SCK1OUT', 9: 'SS1OUT', 18: 'OC1', 19: 'OC2',
};
export const PPS_FUNC_NAMES = {
  0: 'GPIO', 3: 'U1TX', 4: 'U1RTS', 7: 'SDO1', 8: 'SCK1OUT', 9: 'SS1OUT', 18: 'OC1', 19: 'OC2',
};

const IC_CHANNELS = [
  { name: 'IC1', buf: 0x140, con: 0x142, reg: 0x68e, shift: 0, irq: IRQ.IC1, flagReg: 0x84, flagBit: 1 },
  { name: 'IC2', buf: 0x144, con: 0x146, reg: 0x68e, shift: 8, irq: IRQ.IC2, flagReg: 0x84, flagBit: 5 },
  { name: 'IC7', buf: 0x158, con: 0x15a, reg: 0x694, shift: 0, irq: IRQ.IC7, flagReg: 0x86, flagBit: 6 },
  { name: 'IC8', buf: 0x15c, con: 0x15e, reg: 0x694, shift: 8, irq: IRQ.IC8, flagReg: 0x86, flagBit: 7 },
];

const SIGNAL_NAMES = ['U1TX', 'U1RTS', 'SDO1', 'SCK1OUT', 'SS1OUT', 'OC1', 'OC2', 'SCL1', 'SDA1'];

const hex = (v, n = 4) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(n, '0');

export class PIC24HJ32GP202 {
  constructor() {
    this.cpu = new CPU();
    this.events = [];
    this.eventsRev = 0;
    this.initializing = true;
    this.logOnceKeys = new Set();
    // Configurable circuit (see circuit.js): inputs, analog sources, fitted EEPROMs and UART bridge.
    this.circuit = null;
    this.inputsByPin = new Map();
    this.analog = new Float64Array(13);
    this.uartBridgePresent = false;
    this.spiEepromPresent = false;
    this.spiCsPin = null;
    this.i2cEepromPresent = false;
    this.keypad = null;
    this.signals = Object.fromEntries(SIGNAL_NAMES.map((n) => [n, n === 'U1TX' || n === 'U1RTS' || n === 'SS1OUT' || n === 'SCL1' || n === 'SDA1' ? 1 : 0]));
    this.pinLevels = {};
    this.signalLevels = { ...this.signals };
    this.waveEvents = [];
    this.wavesRev = 0;
    this.eepromI2C = new EEPROM24LC256(0x50);
    this.eepromSPI = new EEPROM25LC256();
    this.resetHandlers = [];
    this.running = false;
    this.breakHit = null;

    attachSystem(this);
    attachTimers(this);
    attachOc(this);
    attachUart(this);
    attachSpi(this);
    attachI2c(this);
    attachAdc(this);
    attachLcd(this);
    this.attachPins();

    this.cpu.onReset = (cause) => this.handleReset(cause);
    this.cpu.onClrwdt = () => { this.wdt?.clear(); };
    this.reset('power-on');
  }

  // ---- logging and timing
  log(level, text) {
    this.events.push({ level, text, cycle: this.cpu.cycles });
    if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
    this.eventsRev++;
  }

  logOnce(key, level, text) {
    if (this.logOnceKeys.has(key)) return;
    this.logOnceKeys.add(key);
    this.log(level, text);
  }

  mips() { return this.fcy / 1e6; }
  seconds() { return this.cpu.cycles / this.fcy; }

  // ---- reset
  reset(cause = 'power-on') { this.cpu.reset(cause); }

  handleReset(cause) {
    this.initializing = true;
    this.breakHit = null;
    this.waveEvents = [];
    if (cause !== 'power-on') this.log('info', `Device reset (${cause})`);
    this.systemReset(cause);
    this.resetGpio();
    for (const fn of this.resetHandlers) fn(cause);
    // Initial pin levels: no edge events during reset.
    for (const p of IO_PINS) {
      const key = `R${p.port}${p.bit}`;
      this.pinLevels[key] = this.resolvePin(p);
    }
    this.signalLevels = { ...this.signals };
    this.initializing = false;
    this.spi?.afterResetPins();
    this.wavesRev++;
  }

  resetGpio() {
    const m = this.cpu.mem;
    m[GPIO.TRISA >> 1] = 0x001f; m[GPIO.PORTA >> 1] = 0; m[GPIO.LATA >> 1] = 0; m[GPIO.ODCA >> 1] = 0;
    m[GPIO.TRISB >> 1] = 0xffff; m[GPIO.PORTB >> 1] = 0; m[GPIO.LATB >> 1] = 0; m[GPIO.ODCB >> 1] = 0;
    m[CN.CNEN1 >> 1] = 0; m[CN.CNEN2 >> 1] = 0; m[CN.CNPU1 >> 1] = 0; m[CN.CNPU2 >> 1] = 0;
    for (const [addr, val] of Object.entries(PPS_IN_RESET)) m[addr >> 1] = val;
    for (const [addr, val] of PPS_OUT_RESET) m[addr >> 1] = val;
    for (const ch of IC_CHANNELS) {
      m[ch.buf >> 1] = 0; m[ch.con >> 1] = 0;
      this.icState ??= {};
      this.icState[ch.name] = { lastEdge: 0, count: 0 };
    }
  }

  // ---- GPIO / PPS / pin-change logic
  attachPins() {
    const cpu = this.cpu, m = cpu.mem;
    const lowA = (v) => v & 0x001f;

    cpu.writeHooks[GPIO.TRISA] = (nv) => { m[GPIO.TRISA >> 1] = lowA(nv); this.recheckPins(); return true; };
    cpu.writeHooks[GPIO.TRISB] = (nv) => { m[GPIO.TRISB >> 1] = nv & 0xffff; this.recheckPins(); return true; };
    cpu.writeHooks[GPIO.LATA] = (nv) => { m[GPIO.LATA >> 1] = lowA(nv); this.recheckPins(); return true; };
    cpu.writeHooks[GPIO.LATB] = (nv) => { m[GPIO.LATB >> 1] = nv & 0xffff; this.recheckPins(); return true; };
    cpu.writeHooks[GPIO.ODCA] = (nv) => { m[GPIO.ODCA >> 1] = lowA(nv); this.recheckPins(); return true; };
    cpu.writeHooks[GPIO.ODCB] = (nv) => { m[GPIO.ODCB >> 1] = nv & 0xffff; this.recheckPins(); return true; };
    cpu.readHooks[GPIO.PORTA] = () => this.readPort('A');
    cpu.readHooks[GPIO.PORTB] = () => this.readPort('B');
    cpu.writeHooks[GPIO.PORTA] = (nv) => { m[GPIO.LATA >> 1] = lowA(nv); m[GPIO.PORTA >> 1] = lowA(nv); this.recheckPins(); return true; };
    cpu.writeHooks[GPIO.PORTB] = (nv) => { m[GPIO.LATB >> 1] = nv & 0xffff; m[GPIO.PORTB >> 1] = nv & 0xffff; this.recheckPins(); return true; };

    // change notification enable / pull-up registers
    const cnHook = (addr, mask) => (nv) => { m[addr >> 1] = nv & mask; this.recheckPins(); return true; };
    cpu.writeHooks[CN.CNEN1] = cnHook(CN.CNEN1, 0xf8ff);
    cpu.writeHooks[CN.CNEN2] = cnHook(CN.CNEN2, 0x6be1);
    cpu.writeHooks[CN.CNPU1] = cnHook(CN.CNPU1, 0xf8ff);
    cpu.writeHooks[CN.CNPU2] = cnHook(CN.CNPU2, 0x6be1);

    // PPS input registers
    const ppsIn = (addr) => (nv, old) => {
      if (this.osc.iolock) {
        m[addr >> 1] = old;
        this.logOnce('pps-locked-in-' + addr, 'warning', `PPS write to ${hex(addr)} ignored: OSCCON.IOLOCK is set (use __builtin_write_OSCCONL to unlock)`);
        return true;
      }
      m[addr >> 1] = nv & PPS_IN_MASK[addr];
      this.recheckPins();
      return true;
    };
    for (const addr of Object.keys(PPS_IN_RESET)) cpu.writeHooks[Number(addr)] = ppsIn(Number(addr));
    // PPS output registers RPOR0..RPOR7 (RP0..RP15)
    for (const [addr] of PPS_OUT_RESET) {
      cpu.writeHooks[addr] = (nv, old) => {
        if (this.osc.iolock) {
          m[addr >> 1] = old;
          this.logOnce('pps-locked-out-' + addr, 'warning', `PPS write to ${hex(addr)} ignored: OSCCON.IOLOCK is set (use __builtin_write_OSCCONL to unlock)`);
          return true;
        }
        m[addr >> 1] = nv & 0x1f1f;
        this.recheckPins();
        return true;
      };
    }

    // input capture
    for (const ch of IC_CHANNELS) {
      cpu.readHooks[ch.buf] = () => {
        const v = m[ch.buf >> 1];
        m[ch.con >> 1] &= ~0x0008; // reading ICxBUF clears ICBNE
        return v;
      };
      cpu.writeHooks[ch.buf] = () => true; // read-only
      cpu.writeHooks[ch.con] = (nv, old) => {
        m[ch.con >> 1] = (nv & 0x2097) | (old & ~0x2097 & 0x7fff);
        return true;
      };
    }
  }

  trisReg(port) { const m = this.cpu.mem; return port === 'A' ? m[GPIO.TRISA >> 1] & 0x1f : m[GPIO.TRISB >> 1]; }
  latReg(port) { const m = this.cpu.mem; return port === 'A' ? m[GPIO.LATA >> 1] & 0x1f : m[GPIO.LATB >> 1]; }
  odcReg(port) { const m = this.cpu.mem; return port === 'A' ? m[GPIO.ODCA >> 1] & 0x1f : m[GPIO.ODCB >> 1]; }
  trise(port, bit) { return (this.trisReg(port) >> bit) & 1; }

  rpInput(reg, shift = 0) { return (this.cpu.mem[reg >> 1] >> shift) & 31; }
  rpOutput(n) {
    if (n < 0 || n > 15) return 0;
    const reg = 0x6c0 + 2 * (n >> 1), shift = (n & 1) ? 8 : 0;
    return (this.cpu.mem[reg >> 1] >> shift) & 31;
  }

  cnEnabled(cn) {
    if (cn == null) return false;
    const m = this.cpu.mem;
    return cn < 16 ? !!((m[CN.CNEN1 >> 1] >> cn) & 1) : !!((m[CN.CNEN2 >> 1] >> (cn - 16)) & 1);
  }
  cnPullup(cn) {
    if (cn == null) return false;
    const m = this.cpu.mem;
    return cn < 16 ? !!((m[CN.CNPU1 >> 1] >> cn) & 1) : !!((m[CN.CNPU2 >> 1] >> (cn - 16)) & 1);
  }

  /** True when the pin's digital input buffer is disabled because its analog channel is selected (PCFG = 0). */
  isAnalog(pin) {
    if (pin.analog === null) return false;
    const pcfg = this.adc ? this.adc.pcfg() : 0;
    return !((pcfg >> pin.analog) & 1);
  }

  /** Voltage on an analog-capable pin (3.3 V when the pin is configured digital). */
  pinVoltage(pin) {
    if (pin.analog === null) return this.pinLevel(`R${pin.port}${pin.bit}`) ? 3.3 : 0;
    if (!this.isAnalog(pin)) return this.pinLevel(`R${pin.port}${pin.bit}`) ? 3.3 : 0;
    return this.analog[pin.analog] ?? 0;
  }

  /** Output level of a PORTB control bit (used by the virtual LCD's E/RW/RS lines). */
  lcdControlBit(bit) {
    const tris = this.trisReg('B'), lat = this.latReg('B');
    if ((tris >> bit) & 1) return 0;
    return (lat >> bit) & 1;
  }

  /** True when the virtual LCD is reading its status byte (E high, RW high). */
  lcdReadActive() {
    return !!(this.lcd?.isPresent() && this.lcdControlBit(7) && this.lcdControlBit(6));
  }

  /** True when the fitted keypad's pressed key connects this row to a column driven low. */
  keypadPullsRowLow(pin) {
    if (!this.keypad || pin.port !== 'B' || pin.bit < 8 || pin.bit > 11) return false;
    const row = pin.bit - 8;
    const pressed = this.keypad.pressed;
    if (!Number.isInteger(pressed) || pressed < 0 || pressed >= 12) return false;
    if (Math.floor(pressed / 3) !== row) return false;
    const col = pressed % 3;
    const colKey = KEYPAD_COLS[col];
    const cpin = IO_PINS.find((p) => `R${p.port}${p.bit}` === colKey);
    if (!cpin) return false;
    const tris = this.trisReg(cpin.port), lat = this.latReg(cpin.port);
    return !((tris >> cpin.bit) & 1) && !((lat >> cpin.bit) & 1);
  }

  /** External drivers on a pin: wired buttons/switches, SPI MISO, the UART bridge RX line and pull-ups. */
  externalInput(pin) {
    const key = `R${pin.port}${pin.bit}`;
    let driven = false, level = 0;
    if (this.keypadPullsRowLow(pin)) return 0;
    const inputs = this.inputsByPin.get(key);
    const active = inputs ? inputs.find((i) => i.asserted) : null;
    if (active) { level = active.activeLow ? 0 : 1; driven = true; }
    if (this.spi && this.spi.misoActive(key)) { level = this.spi.misoLevel(key) ? 1 : 0; driven = true; }
    if (!driven && this.uartBridgePresent && pin.port === 'B' && this.rpInput(0x6a4, 0) === pin.bit) {
      level = 1; driven = true; // UART bridge RX line idles high
    }
    if (!driven && inputs && inputs.length) {
      // Unasserted button/switch: pull-up for active-low wiring, pull-down for active-high wiring.
      level = inputs[0].activeLow ? 1 : 0; driven = true;
    }
    if (!driven && this.keypad && pin.port === 'B' && pin.bit >= 8 && pin.bit <= 11) {
      level = 1; driven = true; // keypad row pull-ups (idle high until a pressed key grounds it)
    }
    if (!driven && this.cnPullup(pin.cn)) level = 1;
    if (this.isAnalog(pin)) return 0; // digital input buffer disabled while the pin is analog (PCFG = 0)
    return level;
  }

  resolvePin(pin) {
    if (pin.kind !== 'io') return 0;
    const { port, bit } = pin;
    if (this.lcdReadActive() && port === 'B' && bit >= 8) return (this.lcd.readByte() >> (bit - 8)) & 1;
    if (this.i2c && this.i2c.ownsPin(port, bit)) return this.i2c.pinLevel(port, bit) ? 1 : 0;
    if (port === 'B') {
      const fn = PPS_OUT_FUNCS[this.rpOutput(bit)];
      if (fn) return this.signalLevel(fn) ? 1 : 0;
    }
    const tris = this.trisReg(port), lat = this.latReg(port), odc = this.odcReg(port);
    const out = (lat >> bit) & 1;
    if (!((tris >> bit) & 1)) {
      if (((odc >> bit) & 1) && out) return this.externalInput(pin);
      return out;
    }
    return this.externalInput(pin);
  }

  readPort(port) {
    let v = 0;
    for (const p of IO_PINS) if (p.port === port) v |= (this.resolvePin(p) ? 1 : 0) << p.bit;
    return v;
  }

  pinLevel(key) {
    return this.pinLevels[key] ? 1 : 0;
  }

  /** Recompute all digital pin levels and process pin-change events. */
  recheckPins() {
    if (this.initializing) {
      for (const p of IO_PINS) this.pinLevels[`R${p.port}${p.bit}`] = this.resolvePin(p);
      this.lcd?.update();
      return;
    }
    for (const p of IO_PINS) {
      const key = `R${p.port}${p.bit}`;
      const old = this.pinLevels[key] ?? 0;
      const lvl = this.resolvePin(p) ? 1 : 0;
      if (lvl === old) continue;
      this.pinLevels[key] = lvl;
      this.pushWave(key, lvl);
      this.onPinEdge(p, lvl, old);
    }
    this.lcd?.update();
  }

  onPinEdge(pin, lvl, old) {
    const key = `R${pin.port}${pin.bit}`;
    const cpu = this.cpu, m = cpu.mem;
    // SPI EEPROM /CS is wired to the pin selected in the circuit (lvl is 0 or 1).
    this.spi?.onPinChange(key, lvl);
    // Change Notification
    if (this.cnEnabled(pin.cn)) cpu.raise(IRQ.CN, true);
    // External interrupts
    const intcon2 = m[SFR.INTCON2 >> 1];
    // INTxEP: 0 = positive edge, 1 = negative edge
    const edgeLevel = (bit) => (((intcon2 >> bit) & 1) ? 0 : 1);
    if (key === 'RB7' && lvl === edgeLevel(0)) cpu.raise(IRQ.INT0, true);
    if (pin.port === 'B') {
      const n = pin.bit;
      if (this.rpInput(0x680, 8) === n && lvl === edgeLevel(1)) cpu.raise(IRQ.INT1, true);
      if (this.rpInput(0x682, 0) === n && lvl === edgeLevel(2)) cpu.raise(IRQ.INT2, true);
    }
    // Input Capture
    for (const ch of IC_CHANNELS) {
      if (this.rpInput(ch.reg, ch.shift) !== pin.rp || pin.port !== 'B') continue;
      const con = m[ch.con >> 1], icm = con & 7;
      if (!icm) continue;
      const rising = lvl === 1;
      let capture = false;
      if (icm === 1) capture = true;
      else if (icm === 2) capture = !rising;
      else if (icm === 3) capture = rising;
      else if (icm === 4) capture = rising && (++this.icState[ch.name].count % 4 === 0);
      else if (icm === 5) capture = rising && (++this.icState[ch.name].count % 16 === 0);
      else capture = rising;
      if (!capture) continue;
      const tmr = (con & 0x80) ? m[0x10a >> 1] : m[0x106 >> 1];
      if (con & 0x0008) m[ch.con >> 1] = con | 0x0010; // ICOV: previous capture not read
      else { m[ch.buf >> 1] = tmr; m[ch.con >> 1] = con | 0x0008; }
      cpu.raise(ch.irq, true);
    }
  }

  /** Current level of a virtual peripheral output signal (PWM outputs are evaluated dynamically). */
  signalLevel(name) {
    if ((name === 'OC1' || name === 'OC2') && this.oc) return this.oc.levelNow(name === 'OC1' ? 1 : 2);
    return this.signals[name] ? 1 : 0;
  }

  // ---- virtual signals and waveform capture
  setSignal(name, level) {
    level = level ? 1 : 0;
    if (this.signals[name] === level) return;
    this.signals[name] = level;
    if (!this.initializing) {
      this.pushWave(name, level);
      this.recheckPins();
    }
  }

  pushWave(key, level) {
    this.waveEvents.push({ cycle: this.cpu.cycles, key, level: level ? 1 : 0 });
    this.wavesRev++;
    if (this.waveEvents.length > 12000) this.waveEvents.splice(0, this.waveEvents.length - 9000);
  }

  // ---- configurable circuit / bench controls
  /**
   * Apply a circuit description { parts: [...] } (see emulator/circuit.js).
   * Called whenever parts are added/removed/rewired, buttons or switches change state, or an analog
   * source moves. Analog values, pin drivers, fitted EEPROMs and the UART bridge take effect immediately.
   */
  setCircuit(circuit) {
    const parts = Array.isArray(circuit?.parts) ? circuit.parts : [];
    const inputs = new Map();
    const analog = new Float64Array(13);
    let uart = false, spi = null, i2c = null, lcd = false, keypad = null;
    for (const part of parts) {
      switch (part.type) {
        case 'button':
        case 'switch': {
          if (!part.pin) break;
          if (!inputs.has(part.pin)) inputs.set(part.pin, []);
          inputs.get(part.pin).push({ activeLow: part.activeLow !== false, asserted: !!part.asserted });
          break;
        }
        case 'pot': {
          const ch = analogChannelForPin(part.pin);
          if (ch !== null) analog[ch] = Math.max(0, Math.min(3.3, Number(part.value) || 0));
          break;
        }
        case 'temp': {
          const ch = analogChannelForPin(part.pin);
          if (ch !== null) analog[ch] = Math.max(0, Math.min(3.3, tempToVolts(Number(part.value) || 0)));
          break;
        }
        case 'light': {
          const ch = analogChannelForPin(part.pin);
          if (ch !== null) analog[ch] = lightToVolts(Number(part.value) || 0);
          break;
        }
        case 'spi_eeprom': spi = part; break;
        case 'i2c_eeprom': i2c = part; break;
        case 'uart': uart = true; break;
        case 'lcd': lcd = true; break;
        case 'keypad':
          keypad = { pressed: Number.isInteger(part.pressed) && part.pressed >= 0 && part.pressed < 12 ? part.pressed : null };
          break;
        case 'buzzer': break;
        default: break; // LEDs are loads; their brightness is derived from pin levels in the UI
      }
    }
    const oldSpiPresent = this.spiEepromPresent, oldCs = this.spiCsPin;
    const oldI2cPresent = this.i2cEepromPresent, oldAddr = this.eepromI2C.baseAddress;
    const newCs = spi ? (spi.csPin || 'RB12') : null;
    this.circuit = { presetId: circuit?.presetId || 'custom', parts };
    this.inputsByPin = inputs;
    for (let ch = 0; ch < analog.length; ch++) this.analog[ch] = analog[ch];
    this.uartBridgePresent = uart;
    this.lcd.setPresent(lcd);
    this.keypad = keypad;
    this.spiEepromPresent = !!spi;
    this.spiCsPin = newCs;
    this.i2cEepromPresent = !!i2c;
    if (i2c) {
      const a = Number(i2c.address);
      this.eepromI2C.baseAddress = Number.isInteger(a) && a >= 0x50 && a <= 0x57 ? a : 0x50;
    }
    if (oldSpiPresent !== this.spiEepromPresent || oldCs !== newCs) this.spi?.afterCircuitChange();
    if (oldI2cPresent !== this.i2cEepromPresent || oldAddr !== this.eepromI2C.baseAddress) this.i2c?.afterCircuitChange?.();
    this.recheckPins();
  }

  setAnalog(channel, volts) {
    if (channel < 0 || channel >= this.analog.length) return;
    this.analog[channel] = Math.max(0, Math.min(3.3, volts));
    this.recheckPins();
  }

  getWaveLevel(key) {
    if (key in this.signals) return this.signals[key];
    if (key in this.pinLevels) return this.pinLevels[key];
    return 0;
  }

  // ---- execution
  step() {
    this.recheckPins();
    const n = this.cpu.step();
    this.recheckPins();
    return n;
  }

  runCycles(n) {
    const c = this.cpu.run(n);
    this.recheckPins();
    return c;
  }

  /** Run until PC reaches a breakpoint address (or budget expires). Returns true when a breakpoint was hit. */
  runUntilBreak(bpSet, maxCycles) {
    const end = this.cpu.cycles + maxCycles;
    const cpu = this.cpu;
    let steps = 0;
    while (cpu.cycles < end) {
      if (bpSet && bpSet.size && !cpu.sleeping && (bpSet.has(cpu.pc) || cpu.trapReq)) {
        // A breakpoint at the current PC stops before executing it.
        if (bpSet.has(cpu.pc)) { this.breakHit = cpu.pc; return true; }
      }
      cpu.step();
      if (++steps >= 256) { steps = 0; }
    }
    this.recheckPins();
    return false;
  }

  // ---- UI snapshot
  snapshot() {
    const cpu = this.cpu, m = cpu.mem;
    const sr = m[SFR.SR >> 1] ?? 0, corcon = m[SFR.CORCON >> 1] ?? 0;
    const ipl = ((sr & 0xe0) >> 5) | (corcon & IPL3 ? 8 : 0);
    const pins = {};
    for (const p of IO_PINS) {
      const key = `R${p.port}${p.bit}`;
      const level = this.pinLevel(key);
      const tris = this.trise(p.port, p.bit);
      const fn = p.port === 'B' ? PPS_OUT_FUNCS[this.rpOutput(p.bit)] : null;
      pins[key] = {
        level,
        tris,
        lat: (this.latReg(p.port) >> p.bit) & 1,
        analog: this.isAnalog(p),
        voltage: this.pinVoltage(p),
        output: fn || (tris === 0 ? 'GPIO' : null),
        pps: p.port === 'B' ? this.rpOutput(p.bit) : 0,
      };
    }
    const i2cPins = this.i2c ? this.i2c.ownedPinKeys() : [];
    const lastEvent = this.events.length ? this.events[this.events.length - 1] : null;
    return {
      cycles: cpu.cycles, pc: cpu.pc, seconds: cpu.cycles / this.fcy, fcy: this.fcy,
      mips: this.fcy / 1e6, sleeping: cpu.sleeping, resetCause: cpu.resetCause,
      w: Array.from(m.subarray(0, 16)),
      pc14: m[14] & 0xfffe, pc13: m[13], cm: m[SFR.CORCON >> 1],
      sr, ipl, flags: {
        C: !!(sr & C), Z: !!(sr & Z), OV: !!(sr & OV), N: !!(sr & N), DC: !!(sr & DC), RA: !!(sr & RA),
        IPL3: !!(corcon & IPL3), PSV: !!(corcon & PSV),
      },
      splim: m[SFR.SPLIM >> 1], rcount: m[SFR.RCOUNT >> 1], disicnt: m[SFR.DISICNT >> 1],
      tblpag: m[SFR.TBLPAG >> 1], psvpag: m[SFR.PSVPAG >> 1],
      intcon1: m[SFR.INTCON1 >> 1], intcon2: m[SFR.INTCON2 >> 1], inttreg: m[SFR.INTTREG >> 1],
      intFlags: {
        ifs0: m[IFS_BASE >> 1], ifs1: m[(IFS_BASE + 2) >> 1], ifs4: m[(IFS_BASE + 8) >> 1],
        iec0: m[IEC_BASE >> 1], iec1: m[(IEC_BASE + 2) >> 1], iec4: m[(IEC_BASE + 8) >> 1],
      },
      rcon: m[SYS.RCON >> 1], osccon: m[SYS.OSCCON >> 1], clkdiv: m[SYS.CLKDIV >> 1], pllfbd: m[SYS.PLLFBD >> 1],
      pmd1: m[SYS.PMD1 >> 1], pmd2: m[SYS.PMD2 >> 1],
      pins, i2cPins,
      pps: {
        u1rx: this.rpInput(0x6a4, 0), sdi1: this.rpInput(0x6a8, 0), sck1: this.rpInput(0x6a8, 8),
        int1: this.rpInput(0x680, 8), int2: this.rpInput(0x682, 0), u1cts: this.rpInput(0x6a4, 8),
      },
      signals: { ...this.signals, OC1: this.signalLevel('OC1'), OC2: this.signalLevel('OC2') },
      analog: Array.from(this.analog),
      peripherals: {
        uartBridge: this.uartBridgePresent,
        spiEeprom: this.spiEepromPresent, spiCsPin: this.spiCsPin,
        i2cEeprom: this.i2cEepromPresent, i2cAddress: this.eepromI2C.baseAddress,
        lcd: !!this.lcd?.isPresent(), keypad: !!this.keypad,
      },
      lcd: this.lcd?.snapshot(),
      uart: this.uart.snapshot(), adc: this.adc.snapshot(), oc: this.oc.snapshot(), timers: this.timers.snapshot(),
      spi: this.spi.snapshot(), i2c: this.i2c.snapshot(), osc: {
        fosc: this.osc.fosc(), fcy: this.fcy, source: this.osc.source, nosc: this.osc.fnosc,
        fnosc: this.osc.fnosc, iolock: this.osc.iolock, pll: this.osc.source === 1 || this.osc.source === 3,
      },
      eeprom: {
        i2c: { reads: this.eepromI2C.reads, writes: this.eepromI2C.writes, last: this.eepromI2C.lastAddress, pointer: this.eepromI2C.pointer },
        spi: { reads: this.eepromSPI.reads, writes: this.eepromSPI.writes, last: this.eepromSPI.lastAddress, wel: this.eepromSPI.wel },
      },
      wavesRev: this.wavesRev, eventsRev: this.eventsRev, lastEvent,
      stackTop: Array.from(m.subarray(15, 15)),
    };
  }
}

export { PINS, IO_PINS };
