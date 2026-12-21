// Configurable virtual circuit: parts, wiring, and circuit templates ("circuit presets").
// A circuit is a plain serialisable object: { presetId, parts: [...] }. Each part instance has a
// stable id, a type from PART_DEFS, and its wiring/configuration. The emulator device applies the
// circuit through setCircuit(circuit); the Bench UI edits it.

import { IO_PINS, PIN_BY_KEY } from './pins.js';

export const DIGITAL_PIN_OPTIONS = IO_PINS.map((p) => ({
  value: `R${p.port}${p.bit}`, label: p.name, pin: p.num, functions: p.functions,
}));

export const ANALOG_PIN_OPTIONS = IO_PINS
  .filter((p) => p.analog !== null && p.analog !== undefined)
  .sort((a, b) => a.analog - b.analog)
  .map((p) => ({ value: `R${p.port}${p.bit}`, label: `${p.name}·AN${p.analog}`, pin: p.num, channel: p.analog }));

const DIGITAL_SET = new Set(DIGITAL_PIN_OPTIONS.map((p) => p.value));
const ANALOG_MAP = new Map(ANALOG_PIN_OPTIONS.map((p) => [p.value, p.channel]));

export const PART_DEFS = {
  led: {
    name: 'LED', short: 'LED', category: 'Digital out', tone: 'led', prefix: 'D', start: 0,
    description: 'LED + series resistor. Active high (pin → GND) or active low (3V3 → pin).',
  },
  button: {
    name: 'Pushbutton', short: 'Button', category: 'Digital in', tone: 'key', prefix: 'S', start: 1,
    description: 'Momentary switch. Active low: pin → GND with pull-up. Active high: pin → 3V3 with pull-down.',
  },
  switch: {
    name: 'Slide switch', short: 'Switch', category: 'Digital in', tone: 'key', prefix: 'SW', start: 1,
    description: 'Latching switch to GND (active low) or 3V3 (active high).',
  },
  pot: {
    name: 'Potentiometer', short: 'Pot', category: 'Analog', tone: 'analog', prefix: 'RV', start: 1,
    description: '10 kΩ potentiometer wiper on an ANx pin: 0–3.3 V.',
  },
  temp: {
    name: 'Temperature sensor', short: 'Temp', category: 'Analog', tone: 'analog', prefix: 'T', start: 1,
    description: 'TC1047A analog temperature sensor: 0.5 V + 10 mV/°C, −20…80 °C.',
  },
  light: {
    name: 'Light sensor', short: 'Light', category: 'Analog', tone: 'analog', prefix: 'LDR', start: 1,
    description: 'Photoresistor divider on an ANx pin: 0–1000 lx → 0–3.3 V.',
  },
  spi_eeprom: {
    name: 'SPI EEPROM', short: 'SPI EE', category: 'Memory', tone: 'spi', prefix: 'U', start: 2,
    description: '25LC256 32 KB SPI EEPROM. /CS is wired to the pin you select; SCK/SDO/SDI use SPI1 PPS.',
  },
  i2c_eeprom: {
    name: 'I²C EEPROM', short: 'I²C EE', category: 'Memory', tone: 'i2c', prefix: 'U', start: 2,
    description: '24LC256 32 KB I²C EEPROM at 0x50–0x57 on SCL1/SDA1 or ASCL1/ASDA1 (FPOR.ALTI2C).',
  },
  uart: {
    name: 'UART bridge', short: 'UART', category: 'Instrument', tone: 'uart', prefix: 'UART', start: 1,
    description: 'USB–UART bridge attached to UART1; U1TX/U1RX pins are selected in firmware with PPS.',
  },
};

export const ANALOG_TYPES = new Set(['pot', 'temp', 'light']);
export const DIGITAL_INPUT_TYPES = new Set(['button', 'switch']);
export const TONE_BY_TYPE = Object.fromEntries(Object.entries(PART_DEFS).map(([t, d]) => [t, d.tone]));

/** Analog input channel (ANx) for a pin key such as RA0 or RB3, or null when the pin has no ADC input. */
export function analogChannelForPin(pinKey) {
  if (pinKey == null) return null;
  return ANALOG_MAP.has(pinKey) ? ANALOG_MAP.get(pinKey) : null;
}

export function isDigitalPin(pinKey) { return DIGITAL_SET.has(pinKey); }
export function pinNumber(pinKey) { return PIN_BY_KEY[pinKey]?.num ?? null; }
export function pinDisplay(pinKey) {
  const p = PIN_BY_KEY[pinKey];
  if (!p) return '—';
  return p.analog !== null && p.analog !== undefined ? `${p.name}·AN${p.analog}` : p.name;
}

// ---- creation and normalisation -------------------------------------------------------------

function nextLabel(type, parts) {
  const def = PART_DEFS[type], used = new Set(parts.map((p) => p.label));
  if (type === 'uart') {
    for (let i = 1; i < 50; i++) if (!used.has(`UART${i}`)) return `UART${i}`;
    return 'UART';
  }
  for (let i = def.start; i < 200; i++) {
    const l = `${def.prefix}${i}`;
    if (!used.has(l)) return l;
  }
  return `${def.prefix}?`;
}

const LED_ORDER = ['RB0', 'RB1', 'RB2', 'RB3', 'RB4', 'RB5', 'RB6', 'RB7', 'RB8', 'RB9', 'RB10', 'RB11', 'RB12', 'RB13', 'RB14', 'RB15', 'RA0', 'RA1', 'RA2', 'RA3', 'RA4'];
const INPUT_ORDER = ['RB8', 'RB9', 'RB10', 'RB11', 'RB12', 'RB13', 'RB14', 'RB15', 'RB0', 'RB1', 'RB2', 'RB3', 'RB4', 'RB5', 'RB6', 'RB7', 'RA0', 'RA1', 'RA2', 'RA3', 'RA4'];
const ANALOG_ORDER = ['RA0', 'RA1', 'RB0', 'RB1', 'RB2', 'RB3', 'RB15', 'RB14', 'RB13', 'RB12'];
const CS_ORDER = ['RB12', 'RB13', 'RB5', 'RB6', 'RB2', 'RB3', 'RB4', 'RB7', 'RB8', 'RB9', 'RB10', 'RB11', 'RB14', 'RB15', 'RB0', 'RB1', 'RA0', 'RA1', 'RA2', 'RA3', 'RA4'];

function pickPin(type, parts) {
  const used = new Set();
  for (const p of parts) {
    if (p.pin) used.add(p.pin);
    if (p.csPin) used.add(p.csPin);
  }
  let order = LED_ORDER;
  if (type === 'button' || type === 'switch') order = INPUT_ORDER;
  else if (ANALOG_TYPES.has(type)) order = ANALOG_ORDER;
  else if (type === 'spi_eeprom') order = CS_ORDER;
  return order.find((p) => !used.has(p)) || order[0];
}

function nextId(type, parts) {
  const used = new Set(parts.map((p) => p.id));
  for (let i = 1; i < 500; i++) if (!used.has(`${type}-${i}`)) return `${type}-${i}`;
  return `${type}-${Date.now()}`;
}

export function defaultPart(type, parts = [], overrides = {}) {
  const id = overrides.id || nextId(type, parts);
  const label = overrides.label || nextLabel(type, parts);
  switch (type) {
    case 'led':
      return { id, type, label, pin: pickPin('led', parts), activeLow: false, ...overrides };
    case 'button':
      return { id, type, label, pin: pickPin('button', parts), activeLow: true, asserted: false, ...overrides };
    case 'switch':
      return { id, type, label, pin: pickPin('switch', parts), activeLow: true, asserted: false, ...overrides };
    case 'pot':
      return { id, type, label, pin: pickPin('pot', parts), value: 1.65, ...overrides };
    case 'temp':
      return { id, type, label, pin: pickPin('temp', parts), value: 25, ...overrides };
    case 'light':
      return { id, type, label, pin: pickPin('light', parts), value: 400, ...overrides };
    case 'spi_eeprom':
      return { id, type, label, csPin: pickPin('spi_eeprom', parts), ...overrides };
    case 'i2c_eeprom':
      return { id, type, label, address: 0x50, ...overrides };
    case 'uart':
      return { id, type, label, ...overrides };
    default:
      return null;
  }
}

export function createPart(type, circuit) {
  if (!PART_DEFS[type]) return null;
  const parts = circuit?.parts || [];
  return defaultPart(type, parts);
}

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

function normalizePart(raw, parts) {
  const type = raw?.type;
  if (!PART_DEFS[type]) return null;
  const p = raw;
  const base = defaultPart(type, parts.filter((x) => x && x.id !== p.id), { id: p.id || undefined, label: typeof p.label === 'string' && p.label.trim() ? p.label.trim().slice(0, 8) : undefined });
  if (!base) return null;
  if (type === 'uart') return { ...base };
  if (type === 'spi_eeprom') {
    const csPin = isDigitalPin(p.csPin) ? p.csPin : base.csPin;
    return { ...base, csPin };
  }
  if (type === 'i2c_eeprom') {
    const a = Number(p.address);
    return { ...base, address: Number.isInteger(a) && a >= 0x50 && a <= 0x57 ? a : 0x50 };
  }
  if (ANALOG_TYPES.has(type)) {
    const range = type === 'pot' ? [0, 3.3] : type === 'temp' ? [-20, 80] : [0, 1000];
    const v = Number(p.value);
    return { ...base, pin: analogChannelForPin(p.pin) !== null ? p.pin : base.pin, value: clamp(Number.isFinite(v) ? v : base.value, range[0], range[1]) };
  }
  // LED / button / switch
  const activeLow = typeof p.activeLow === 'boolean' ? p.activeLow : base.activeLow;
  const pin = isDigitalPin(p.pin) ? p.pin : base.pin;
  if (type === 'led') return { ...base, pin, activeLow };
  return { ...base, pin, activeLow, asserted: type === 'button' ? false : !!p.asserted };
}

/** Validate and fill defaults for a saved/loaded circuit. Returns null if the object is unusable. */
export function normalizeCircuit(circuit) {
  if (!circuit || !Array.isArray(circuit.parts)) return null;
  const out = [];
  for (const raw of circuit.parts) {
    const p = normalizePart(raw, out);
    if (p) out.push(p);
  }
  return { presetId: typeof circuit.presetId === 'string' ? circuit.presetId : 'custom', parts: out };
}

// ---- template presets -----------------------------------------------------------------------

const led = (id, label, pin, activeLow = false) => ({ id, type: 'led', label, pin, activeLow });
const button = (id, label, pin, activeLow = true) => ({ id, type: 'button', label, pin, activeLow, asserted: false });
const LEDs8 = Array.from({ length: 8 }, (_, i) => led(`led-${i}`, `D${i}`, `RB${i}`));

const rawPresets = [
  {
    id: 'blinky', group: 'Examples', name: 'Blinky + UART',
    description: 'D0–D7 on RB0–RB7 and the UART bridge.',
    parts: [...LEDs8, { id: 'uart-1', type: 'uart', label: 'UART1' }],
  },
  {
    id: 'buttons', group: 'Examples', name: 'INT1 + CN Pushbuttons',
    description: 'LEDs D0–D7, S1 on RB8, S2 on RB9 and the UART bridge.',
    parts: [...LEDs8, button('btn-s1', 'S1', 'RB8'), button('btn-s2', 'S2', 'RB9'), { id: 'uart-1', type: 'uart', label: 'UART1' }],
  },
  {
    id: 'timer1', group: 'Examples', name: 'Timer1 4 Hz Interrupt',
    description: 'D0 on RB0 and the UART bridge.',
    parts: [led('led-0', 'D0', 'RB0'), { id: 'uart-1', type: 'uart', label: 'UART1' }],
  },
  {
    id: 'pwm-scope', group: 'Examples', name: 'Dual PWM 1 kHz',
    description: 'PWM1 on RB13 (OC1), PWM2 on RB6 (OC2), UART bridge.',
    parts: [led('led-pwm1', 'PWM1', 'RB13'), led('led-pwm2', 'PWM2', 'RB6'), { id: 'uart-1', type: 'uart', label: 'UART1' }],
  },
  {
    id: 'adc-pwm', group: 'Examples', name: 'ADC → PWM Dimmer',
    description: 'Pot RV1 on RA0/AN0, PWM1 on RB13, PWM2 on RB6, UART bridge.',
    parts: [
      { id: 'pot-1', type: 'pot', label: 'RV1', pin: 'RA0', value: 1.65 },
      led('led-pwm1', 'PWM1', 'RB13'), led('led-pwm2', 'PWM2', 'RB6'),
      { id: 'uart-1', type: 'uart', label: 'UART1' },
    ],
  },
  {
    id: 'spi-logger', group: 'Examples', name: 'SPI Temperature Logger',
    description: '25LC256 on CS RB12, T1 on RA1/AN1, D0 verify LED on RB0, UART bridge.',
    parts: [
      { id: 'spi-1', type: 'spi_eeprom', label: 'U2', csPin: 'RB12' },
      { id: 'temp-1', type: 'temp', label: 'T1', pin: 'RA1', value: 25 },
      led('led-0', 'D0', 'RB0'),
      { id: 'uart-1', type: 'uart', label: 'UART1' },
    ],
  },
  {
    id: 'uart-console', group: 'Examples', name: 'UART Command Console',
    description: 'D0 on RB0 and the UART bridge.',
    parts: [led('led-0', 'D0', 'RB0'), { id: 'uart-1', type: 'uart', label: 'UART1' }],
  },
  {
    id: 'i2c-logger', group: 'Examples', name: 'I²C EEPROM Boot Logger',
    description: '24LC256 at 0x50 on the I²C1 pins and the UART bridge.',
    parts: [
      { id: 'i2c-1', type: 'i2c_eeprom', label: 'U3', address: 0x50 },
      { id: 'uart-1', type: 'uart', label: 'UART1' },
    ],
  },
  {
    id: 'dev-board', group: 'Templates', name: 'Dev board (all peripherals)',
    description: 'All built-in bench parts: 8 LEDs, 4 keys, three analog sources, both EEPROMs and UART.',
    parts: [
      ...LEDs8,
      button('btn-s1', 'S1', 'RB8'), button('btn-s2', 'S2', 'RB9'),
      button('btn-s3', 'S3', 'RB10'), button('btn-s4', 'S4', 'RB11'),
      { id: 'pot-1', type: 'pot', label: 'RV1', pin: 'RA0', value: 1.65 },
      { id: 'temp-1', type: 'temp', label: 'T1', pin: 'RA1', value: 25 },
      { id: 'light-1', type: 'light', label: 'LDR1', pin: 'RB14', value: 400 },
      { id: 'spi-1', type: 'spi_eeprom', label: 'U2', csPin: 'RB12' },
      { id: 'i2c-1', type: 'i2c_eeprom', label: 'U3', address: 0x50 },
      { id: 'uart-1', type: 'uart', label: 'UART1' },
    ],
  },
  {
    id: 'empty', group: 'Templates', name: 'PIC only (no peripherals)',
    description: 'Bare PIC24HJ32GP202. Add parts from the palette.',
    parts: [],
  },
];

export const PRESETS = rawPresets.map((p) => ({ ...p, parts: p.parts.map((x) => ({ ...x })) }));
export const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));

/** A fresh, mutable copy of a circuit template. */
export function getPreset(id) {
  const p = PRESET_BY_ID[id] || PRESET_BY_ID.blinky;
  return { presetId: p.id, parts: p.parts.map((x) => ({ ...x })) };
}

/** Which template (if any) exactly matches this circuit's parts, independent of order. */
export function matchPreset(circuit) {
  const key = (parts) => parts.map((p) => JSON.stringify({ ...p, asserted: p.type === 'switch' ? false : p.asserted })).sort().join('|');
  const target = key(circuit.parts);
  for (const p of PRESETS) {
    const normalized = p.parts.map((x) => normalizePart(x, []) || x);
    if (key(normalized) === target) return p.id;
  }
  return 'custom';
}

// ---- wiring, attachments and warnings -------------------------------------------------------

/** Map pinKey -> { label, tone, type, analog } for chip labels. */
export function getPinAttachments(circuit) {
  const map = {};
  for (const part of circuit?.parts || []) {
    if (part.type === 'led' || part.type === 'button' || part.type === 'switch') {
      if (part.pin) map[part.pin] = { label: part.label, tone: PART_DEFS[part.type].tone, type: part.type, analog: false };
    } else if (ANALOG_TYPES.has(part.type)) {
      if (part.pin) map[part.pin] = { label: part.label, tone: 'analog', type: part.type, analog: true };
    } else if (part.type === 'spi_eeprom') {
      if (part.csPin) map[part.csPin] = { label: `${part.label}·CS`, tone: 'spi', type: part.type, analog: false };
    }
  }
  return map;
}

/**
 * Wires between PIC pins and parts. `pps` describes pins currently used by peripheral modules:
 * { u1txPin, u1rxPin, sdoPin, sckPin, sdiPin, sclPin, sdaPin }.
 */
export function getConnections(circuit, pps = {}) {
  const out = [];
  const add = (pin, part, tone, role = '') => {
    if (pin && isDigitalPin(pin)) out.push({ pin, partId: part.id, tone, role, key: `${part.id}:${pin}:${role}` });
  };
  for (const part of circuit?.parts || []) {
    switch (part.type) {
      case 'led': add(part.pin, part, 'led'); break;
      case 'button': case 'switch': add(part.pin, part, 'key'); break;
      case 'pot': case 'temp': case 'light': add(part.pin, part, 'analog'); break;
      case 'spi_eeprom':
        add(part.csPin, part, 'spi', 'CS');
        add(pps.sckPin, part, 'spi', 'SCK');
        add(pps.sdoPin, part, 'spi', 'SDO');
        add(pps.sdiPin, part, 'spi', 'SDI');
        break;
      case 'i2c_eeprom':
        add(pps.sclPin, part, 'i2c', 'SCL');
        add(pps.sdaPin, part, 'i2c', 'SDA');
        break;
      case 'uart':
        add(pps.u1txPin, part, 'uart', 'TX');
        add(pps.u1rxPin, part, 'uart', 'RX');
        break;
      default: break;
    }
  }
  // A pin can only carry one CS wire for one EEPROM; drop exact duplicates.
  const seen = new Set();
  return out.filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)));
}

/** Wiring mistakes that the bench can detect locally (before firmware runs). */
export function getCircuitWarnings(circuit) {
  const parts = circuit?.parts || [];
  const warnings = [];
  const drivers = new Map();
  const addDriver = (pin, who) => {
    if (!pin) return;
    if (!drivers.has(pin)) drivers.set(pin, []);
    drivers.get(pin).push(who);
  };
  const analogUse = new Map();
  for (const part of parts) {
    if (DIGITAL_INPUT_TYPES.has(part.type)) addDriver(part.pin, `${part.label} (input)`);
    if (part.type === 'spi_eeprom') addDriver(part.csPin, `${part.label} /CS (output)`);
    if (ANALOG_TYPES.has(part.type) && part.pin) {
      if (!analogUse.has(part.pin)) analogUse.set(part.pin, []);
      analogUse.get(part.pin).push(part.label);
    }
  }
  for (const [pin, list] of drivers) {
    if (list.length > 1) warnings.push(`${pinDisplay(pin)}: ${list.join(' and ')} share a pin`);
  }
  for (const [pin, list] of analogUse) {
    if (list.length > 1) warnings.push(`${pinDisplay(pin)}: ${list.join(' and ')} share the analog input`);
  }
  return warnings;
}
