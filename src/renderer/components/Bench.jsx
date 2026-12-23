import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Lightbulb, Hand, ToggleLeft, SlidersHorizontal, Thermometer, Sun, HardDrive, MemoryStick,
  Terminal, X, Plus, TriangleAlert, Monitor, Grid3X3, Volume2,
} from 'lucide-react';
import { PINS, tempToVolts, lightToVolts } from '../emulator/pins.js';
import {
  PART_DEFS, PRESETS, DIGITAL_PIN_OPTIONS, ANALOG_PIN_OPTIONS, ANALOG_TYPES,
  ADDABLE_PART_TYPES, SINGLETON_TYPES, LCD_PINS, KEYPAD_ROWS, KEYPAD_COLS, KEYPAD_KEYS,
  analogChannelForPin, getPinAttachments, getConnections, getCircuitWarnings,
} from '../emulator/circuit.js';

const FUNCTION_TONE = {
  U1TX: 'uart', U1RTS: 'uart', U1RX: 'uart',
  SDO1: 'spi', SCK1OUT: 'spi', SS1OUT: 'spi', SDI1: 'spi',
  OC1: 'pwm', OC2: 'pwm',
};

const PART_ICON = {
  led: Lightbulb, button: Hand, switch: ToggleLeft, pot: SlidersHorizontal, temp: Thermometer,
  light: Sun, spi_eeprom: HardDrive, i2c_eeprom: MemoryStick, uart: Terminal,
  lcd: Monitor, keypad: Grid3X3, buzzer: Volume2,
};

// Palette = the components actually wired in the CEN318 labs.
const PALETTE = ADDABLE_PART_TYPES.map((type) => [type, PART_DEFS[type].short]);

const ANALOG_CFG = {
  pot: { title: 'Potentiometer', min: 0, max: 3.3, step: 0.01, format: (v) => `${Number(v).toFixed(2)} V`, volts: (v) => Number(v), tone: 'pot' },
  temp: { title: 'Temperature sensor', min: -20, max: 80, step: 1, format: (v) => `${Math.round(v)} °C`, volts: tempToVolts, tone: 'temp' },
  light: { title: 'Light sensor', min: 0, max: 1000, step: 5, format: (v) => `${Math.round(v)} lx`, volts: lightToVolts, tone: 'light' },
};

const WIDE_TYPES = new Set(['spi_eeprom', 'i2c_eeprom', 'uart', 'lcd', 'keypad']);

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// ---- chip view ------------------------------------------------------------------------------

function pinSubLabel(pin, st, snap, attachments, specialPins) {
  if (pin.kind !== 'io') {
    if (pin.num === 1) return { text: 'RESET', tone: 'control' };
    if (pin.name === 'VCAP') return { text: '10 µF', tone: 'control' };
    if (pin.name === 'VDD' || pin.name === 'AVDD') return { text: '3.3 V', tone: 'power' };
    return { text: 'GND', tone: 'ground' };
  }
  if (!st) return { text: '', tone: 'muted' };
  const key = `R${pin.port}${pin.bit}`;
  const att = attachments?.[key];
  if (att?.analog) return { text: att.label, tone: 'analog' };
  if (specialPins?.[key]) return specialPins[key];
  if (snap.i2cPins?.includes(key)) {
    return { text: key === snap.i2c.sclPin ? 'SCL1' : 'SDA1', tone: 'i2c' };
  }
  if (st.output && FUNCTION_TONE[st.output]) return { text: st.output, tone: FUNCTION_TONE[st.output] };
  if (pin.port === 'B') {
    if (snap.pps?.u1rx === pin.bit) return { text: 'U1RX', tone: 'uart' };
    if (snap.pps?.sdi1 === pin.bit) return { text: 'SDI1', tone: 'spi' };
  }
  if (att) return { text: att.label, tone: att.tone === 'led' || att.tone === 'key' ? att.tone : att.tone };
  if (st.analog && pin.analog !== null && pin.analog !== undefined) return { text: `AN${pin.analog}`, tone: 'analog' };
  if (pin.port === 'A') {
    if (pin.bit === 2) return { text: 'OSC1', tone: 'muted' };
    if (pin.bit === 3) return { text: 'OSC2', tone: 'muted' };
    if (pin.bit === 4) return { text: 'SOSCO', tone: 'muted' };
    if (pin.analog !== null) return { text: `AN${pin.analog}`, tone: 'muted' };
  }
  if (pin.port === 'B') {
    if (pin.bit === 4) return { text: 'SOSCI', tone: 'muted' };
    if (pin.bit === 13) return { text: 'AN11', tone: 'muted' };
    if (pin.bit === 14) return { text: 'AN10', tone: 'muted' };
    if (pin.bit === 15) return { text: 'AN9', tone: 'muted' };
  }
  return { text: '', tone: 'muted' };
}

function pinTone(pin, sub, st) {
  if (pin.kind === 'power') return 'power';
  if (pin.kind === 'ground') return 'ground';
  if (pin.kind === 'control') return 'control';
  if (!st) return 'muted';
  if (['i2c', 'uart', 'spi', 'pwm'].includes(sub.tone)) return sub.tone;
  if (st.analog) return 'analog';
  return st.level ? 'high' : 'low';
}

function ChipView({ snapshot, attachments, specialPins, pinPadTones }) {
  const snap = snapshot;
  const rows = [];
  for (let r = 0; r < 14; r++) {
    const left = PINS[r];
    const right = PINS[14 + r];
    const y = 28 + r * 30;
    const item = (pin, side, yy) => {
      if (!pin) return null;
      const isLeft = side === 'L';
      const key = pin.kind === 'io' ? `R${pin.port}${pin.bit}` : null;
      const st = key ? snap.pins[key] : null;
      const sub = pinSubLabel(pin, st, snap, attachments, specialPins);
      const tone = pinTone(pin, sub, st);
      const padTone = key ? pinPadTones[key] : null;
      const title = st
        ? `${pin.functions}\nPin ${pin.num} · ${st.analog ? `analog ${st.voltage.toFixed(2)} V` : (st.level ? 'logic HIGH' : 'logic LOW')} · ${st.tris ? 'input' : 'output'}${st.output && st.output !== 'GPIO' ? ` · ${st.output}` : ''}`
        : `${pin.functions}\nPin ${pin.num}`;
      return (
        <g className={`pin-row pin-${tone}`} key={`${side}${pin.num}`}>
          <title>{title}</title>
          <rect x={isLeft ? 107 : 285} y={yy - 4} width="28" height="8" rx="1" className="pin-lead" />
          <text x={isLeft ? 121 : 299} y={yy - 7} textAnchor="middle" className="pin-num">{pin.num}</text>
          <rect x={isLeft ? 58 : 400} y={yy - 4} width="8" height="8" rx="1" className="pin-led" />
          <text x={isLeft ? 102 : 320} y={yy + 2} textAnchor={isLeft ? 'end' : 'start'} className="pin-name">{pin.name}</text>
          {sub.text ? (
            <text x={isLeft ? 102 : 320} y={yy + 12} textAnchor={isLeft ? 'end' : 'start'} className={`pin-sub sub-${sub.tone}`}>{sub.text}</text>
          ) : null}
          {key ? (
            <rect
              data-anchor-pin={key}
              x={isLeft ? 408 : 414}
              y={yy - 3}
              width="5"
              height="6"
              rx="1"
              className={`wire-pad ${padTone ? `on pad-${padTone}` : ''}`}
            />
          ) : null}
        </g>
      );
    };
    rows.push(<g key={r}>{item(left, 'L', y)}{item(right, 'R', y)}</g>);
  }
  const isPll = snap.osc.pll;
  const sourceName = ({
    0: 'FRC', 1: 'FRC + PLL', 2: 'Primary OSC', 3: 'Primary + PLL', 4: 'Secondary OSC',
    5: 'LPRC', 6: 'FRC / 16', 7: 'FRC / postscaler',
  })[snap.osc.source] || 'FRC';

  return (
    <div className="chip-wrap">
      <svg className="chip-svg" viewBox="0 0 420 452" role="img" aria-label="PIC24HJ32GP202 28-pin SPDIP with live pin states">
        <defs>
          <linearGradient id="chipBodyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#202529" />
            <stop offset="0.5" stopColor="#161a1d" />
            <stop offset="1" stopColor="#111416" />
          </linearGradient>
        </defs>
        {rows}
        <rect x="135" y="10" width="150" height="432" rx="7" fill="url(#chipBodyGrad)" stroke="#3b444b" strokeWidth="1.2" />
        <rect x="141" y="16" width="138" height="420" rx="4" fill="none" stroke="rgba(255,255,255,0.045)" />
        <path d="M 192 10 A 18 18 0 0 0 228 10 Z" fill="#0d1012" stroke="#3b444b" strokeWidth="1" />
        <circle cx="151" cy="26" r="2.6" fill="#6f7c86" />
        <text x="210" y="74" textAnchor="middle" className="chip-mark-small">MICROCHIP</text>
        <line x1="160" y1="85" x2="260" y2="85" stroke="rgba(190,200,208,0.22)" />
        <text x="210" y="104" textAnchor="middle" className="chip-mark-series">PIC24H</text>
        <text x="210" y="192" textAnchor="middle" className="chip-mark-part">PIC24HJ32GP202</text>
        <text x="210" y="210" textAnchor="middle" className="chip-mark-spec">16-BIT MCU · 32K FLASH · 2K RAM</text>
        <line x1="157" y1="228" x2="263" y2="228" stroke="rgba(190,200,208,0.22)" />
        <text x="210" y="250" textAnchor="middle" className="chip-mark-label">FCY</text>
        <text x="210" y="272" textAnchor="middle" className="chip-mark-fcy">{snap.mips.toFixed(2)} MIPS</text>
        <text x="210" y="289" textAnchor="middle" className="chip-mark-spec">{sourceName}</text>
        <line x1="157" y1="308" x2="263" y2="308" stroke="rgba(190,200,208,0.22)" />
        <text x="210" y="330" textAnchor="middle" className="chip-mark-label">PC</text>
        <text x="210" y="349" textAnchor="middle" className="chip-mark-pc">0x{snap.pc.toString(16).toUpperCase().padStart(6, '0')}</text>
        <text x="210" y="368" textAnchor="middle" className="chip-mark-spec">{snap.sleeping ? `SLEEP (${snap.sleeping})` : 'RUN / READY'}</text>
        {isPll ? <text x="210" y="392" textAnchor="middle" className="chip-mark-spec">PLL LOCKED</text> : null}
      </svg>
    </div>
  );
}

// ---- part controls --------------------------------------------------------------------------

function PinSelect({ value, onChange, analog = false, title }) {
  const options = analog ? ANALOG_PIN_OPTIONS : DIGITAL_PIN_OPTIONS;
  return (
    <select className="part-select" value={value || ''} onChange={(e) => onChange(e.target.value)} title={title || 'Wire to PIC24 pin'}>
      {!options.some((o) => o.value === value) && <option value={value || ''}>{value || '—'}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function PolarityToggle({ activeLow, onChange, kind }) {
  const hiTitle = kind === 'led'
    ? 'Active high: pin → LED → GND (lit when the pin is high)'
    : 'Active high: pin → 3V3 when closed, pull-down when open';
  const loTitle = kind === 'led'
    ? 'Active low: 3V3 → LED → pin (lit when the pin is low)'
    : 'Active low: pin → GND when closed, pull-up when open';
  return (
    <div className="seg-toggle" title={activeLow ? loTitle : hiTitle}>
      <button type="button" className={!activeLow ? 'on' : ''} onClick={() => onChange(false)} title={hiTitle}>HIGH</button>
      <button type="button" className={activeLow ? 'on' : ''} onClick={() => onChange(true)} title={loTitle}>LOW</button>
    </div>
  );
}

function PartCard({ part, snapshot, pps, onConfigure, onInteract, onRemove, onOpenInstrument }) {
  const def = PART_DEFS[part.type];
  const Icon = PART_ICON[part.type] || Lightbulb;
  const wide = WIDE_TYPES.has(part.type);
  const analog = ANALOG_TYPES.has(part.type);
  const spanClass = wide ? 'part-wide' : analog ? 'part-analog' : 'part-digital';
  const snap = snapshot;
  let titleText = def.name;
  let body = null;

  if (part.type === 'led') {
    const st = snap.pins[part.pin];
    const oc = st?.output ? snap.oc.find((o) => `OC${o.channel}` === st.output) : null;
    // An LED only lights when the pin actively drives it: a GPIO output (TRIS = 0) or a peripheral
    // output (OC/PPS/I2C). A pin configured as an input is high-impedance, so it sources no current.
    const driven = !!st && (st.tris === 0 || !!(st.output && st.output !== 'GPIO'));
    const pinLevel = st?.level ?? 0;
    let intensity, pwm = false;
    if (oc && oc.enabled && oc.pwm) { pwm = true; intensity = oc.duty; }
    else intensity = pinLevel ? 1 : 0;
    if (part.activeLow) intensity = 1 - intensity;
    if (!driven) intensity = 0;
    intensity = clamp01(intensity);
    const on = intensity > 0.015;
    const stateTitle = driven
      ? `${part.label}: ${part.pin} driven ${pinLevel ? 'HIGH (1)' : 'LOW (0)'}`
      : `${part.label}: ${part.pin} is an input (high-impedance). Set its TRIS bit to 0 to drive the LED.`;
    titleText = 'LED';
    body = (
      <>
        <div className="part-visual">
          <div className={`led ${on ? 'on' : ''}`} style={{ '--i': on ? intensity : 0 }} title={`${part.label} · ${part.pin}`}>
            <span className="led-shine" />
          </div>
          <span className="part-state" title={stateTitle}>
            {pwm ? `PWM ${Math.round(intensity * 100)}%` : on ? 'ON' : 'OFF'}
            <em>{part.pin} = {pinLevel}{driven ? '' : ' · input'}</em>
          </span>
        </div>
        <div className="part-wire-row">
          <PinSelect value={part.pin} onChange={(pin) => onConfigure(part.id, { pin })} title={`${part.label} signal pin`} />
          <PolarityToggle activeLow={part.activeLow} onChange={(activeLow) => onConfigure(part.id, { activeLow })} kind="led" />
        </div>
      </>
    );
  } else if (part.type === 'button') {
    titleText = 'Pushbutton';
    body = (
      <>
        <div className="part-visual">
          <button
            type="button"
            className={`push-btn ${part.asserted ? 'pressed' : ''}`}
            aria-label={`${part.label} pushbutton on ${part.pin}`}
            onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ } onInteract(part.id, { asserted: true }); }}
            onPointerUp={() => onInteract(part.id, { asserted: false })}
            onPointerCancel={() => onInteract(part.id, { asserted: false })}
            onLostPointerCapture={() => { if (part.asserted) onInteract(part.id, { asserted: false }); }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="push-inner" />
          </button>
          <span
            className="part-state"
            title={part.activeLow ? 'LOW wiring: closed to GND (pin reads 0), open pulled up (pin reads 1)' : 'HIGH wiring: closed to 3V3 (pin reads 1), open pulled down (pin reads 0)'}
          >
            {part.asserted ? 'CLOSED' : 'OPEN'}<em>{part.pin} = {snap.pins[part.pin]?.level ?? 0}</em>
          </span>
        </div>
        <div className="part-wire-row">
          <PinSelect value={part.pin} onChange={(pin) => onConfigure(part.id, { pin })} title={`${part.label} signal pin`} />
          <PolarityToggle activeLow={part.activeLow} onChange={(activeLow) => onConfigure(part.id, { activeLow })} kind="button" />
        </div>
      </>
    );
  } else if (part.type === 'switch') {
    titleText = 'Slide switch';
    body = (
      <>
        <div className="part-visual">
          <button
            type="button"
            className={`slide-switch ${part.asserted ? 'on' : ''}`}
            role="switch"
            aria-checked={!!part.asserted}
            aria-label={`${part.label} slide switch on ${part.pin}`}
            onClick={() => onInteract(part.id, { asserted: !part.asserted })}
          >
            <span className="knob" />
          </button>
          <span
            className="part-state"
            title={part.activeLow ? 'LOW wiring: ON connects to GND (pin reads 0), OFF pulled up (pin reads 1)' : 'HIGH wiring: ON connects to 3V3 (pin reads 1), OFF pulled down (pin reads 0)'}
          >
            {part.asserted ? 'ON' : 'OFF'}<em>{part.pin} = {snap.pins[part.pin]?.level ?? 0}</em>
          </span>
        </div>
        <div className="part-wire-row">
          <PinSelect value={part.pin} onChange={(pin) => onConfigure(part.id, { pin })} title={`${part.label} signal pin`} />
          <PolarityToggle activeLow={part.activeLow} onChange={(activeLow) => onConfigure(part.id, { activeLow })} kind="switch" />
        </div>
      </>
    );
  } else if (analog) {
    const cfg = ANALOG_CFG[part.type];
    const value = Number(part.value);
    const pct = clamp01((value - cfg.min) / (cfg.max - cfg.min)) * 100;
    const volts = cfg.volts(value);
    const ch = analogChannelForPin(part.pin);
    titleText = cfg.title;
    body = (
      <>
        <div className="analog-top">
          <span className={`analog-name tone-${cfg.tone}`}>AN{ch ?? '—'} input</span>
          <span className="analog-val">{cfg.format(value)}<em>{volts.toFixed(2)} V</em></span>
        </div>
        <div className="analog-slider-wrap">
          <input
            type="range"
            className={`analog-slider slider-${cfg.tone}`}
            style={{ '--pct': `${pct}%` }}
            min={cfg.min}
            max={cfg.max}
            step={cfg.step}
            value={value}
            aria-label={`${part.label} ${cfg.title}`}
            onChange={(e) => onInteract(part.id, { value: Number(e.target.value) })}
          />
        </div>
        <div className="part-wire-row">
          <PinSelect analog value={part.pin} onChange={(pin) => onConfigure(part.id, { pin })} title={`${part.label} wiper / signal pin (analog-capable pins only)`} />
          <span className="analog-pin">0–3.3 V out</span>
        </div>
      </>
    );
  } else if (part.type === 'lcd') {
    titleText = '16×2 LCD module';
    const lcd = snap.lcd || { lines: [' '.repeat(16), ' '.repeat(16)], on: false, backlight: false, writes: 0, commands: 0 };
    body = (
      <div className="lcd-layout">
        <div className={`lcd-screen ${lcd.on ? 'on' : ''} ${lcd.backlight ? 'backlight' : ''}`} aria-label="LCD display">
          <div className="lcd-line">{lcd.lines[0]}</div>
          <div className="lcd-line">{lcd.lines[1]}</div>
        </div>
        <div className="lcd-info">
          <div className="part-wide-block">
            <span>RS <b>{LCD_PINS.rs}</b></span>
            <span>RW <b>{LCD_PINS.rw}</b></span>
            <span>E <b>{LCD_PINS.e}</b></span>
            <span>D0–D7 <b>RB8–RB15</b></span>
            <span>BL <b>{LCD_PINS.backlight}</b></span>
          </div>
          <div className="part-wide-stats">CMD {lcd.commands} · DATA {lcd.writes} · {lcd.backlight ? 'BACKLIGHT ON' : 'BACKLIGHT OFF'}</div>
        </div>
      </div>
    );
  } else if (part.type === 'keypad') {
    titleText = '4×3 matrix keypad';
    const pressedKey = Number.isInteger(part.pressed) ? KEYPAD_KEYS[Math.floor(part.pressed / 3)]?.[part.pressed % 3] : null;
    body = (
      <div className="keypad-layout">
        <div className="keypad-grid" role="group" aria-label="4 by 3 keypad">
          {KEYPAD_KEYS.flatMap((row, r) => row.map((key, c) => {
            const idx = r * 3 + c;
            return (
              <button
                key={key}
                type="button"
                className={`keypad-key ${part.pressed === idx ? 'pressed' : ''} ${key.length > 1 ? 'wide-label' : ''}`}
                aria-label={`Keypad ${key}`}
                onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ } onInteract(part.id, { pressed: idx }); }}
                onPointerUp={() => onInteract(part.id, { pressed: null })}
                onPointerCancel={() => onInteract(part.id, { pressed: null })}
                onLostPointerCapture={() => { if (part.pressed === idx) onInteract(part.id, { pressed: null }); }}
                onContextMenu={(e) => e.preventDefault()}
              >{key}</button>
            );
          }))}
        </div>
        <div className="part-wide-block keypad-info">
          <span>ROWS <b>{KEYPAD_ROWS.join(' · ')}</b></span>
          <span>COLS <b>{KEYPAD_COLS.join(' · ')}</b></span>
          <span>KEY <b>{pressedKey || '—'}</b></span>
        </div>
      </div>
    );
  } else if (part.type === 'buzzer') {
    titleText = 'Buzzer';
    const st = snap.pins[part.pin];
    const oc = st?.output ? snap.oc.find((o) => `OC${o.channel}` === st.output) : null;
    const driven = !!st && (st.tris === 0 || !!(st.output && st.output !== 'GPIO'));
    let on = false, summary = 'OFF', detail = `${part.pin} = ${st?.level ?? 0}`;
    if (oc && oc.enabled && oc.pwm) {
      on = oc.duty > 0.001;
      const timer = oc.timer === 'T3' ? snap.timers.t3 : snap.timers.t2;
      const presc = [1, 8, 64, 256][(timer.con >> 4) & 3];
      const freq = snap.fcy / (presc * (timer.pr + 1));
      summary = on ? 'TONE' : 'OFF';
      detail = `${freq >= 1000 ? `${(freq / 1000).toFixed(2)} kHz` : `${freq.toFixed(0)} Hz`} · ${Math.round(oc.duty * 100)}%`;
    } else if (driven && st.level) {
      on = true; summary = 'ON';
    }
    titleText = 'Buzzer';
    body = (
      <>
        <div className="part-visual">
          <div className={`buzzer ${on ? 'on' : ''}`} title={`${part.label} · ${part.pin}`}>
            <Volume2 size={15} />
            <span className="buzzer-wave" />
          </div>
          <span className="part-state" title={`${part.label}: ${part.pin}${oc ? ' · ' + oc.modeName : ''}`}>
            {summary}<em>{detail}</em>
          </span>
        </div>
        <div className="part-wire-row">
          <PinSelect value={part.pin} onChange={(pin) => onConfigure(part.id, { pin })} title={`${part.label} signal pin`} />
          <span className="analog-pin">PWM / GPIO</span>
        </div>
      </>
    );
  } else if (part.type === 'spi_eeprom') {
    titleText = '25LC256 · SPI EEPROM';
    const e = snap.eeprom.spi;
    body = (
      <div className="part-wide-layout">
        <label className="part-field"><span>CS</span>
          <PinSelect value={part.csPin} onChange={(csPin) => onConfigure(part.id, { csPin })} title="EEPROM /CS pin (must match the firmware's chip-select pin)" />
        </label>
        <div className="part-wide-block">
          <span>SCK <b className={pps.sckPin ? '' : 'missing'}>{pps.sckPin || '—'}</b></span>
          <span>SDO <b className={pps.sdoPin ? '' : 'missing'}>{pps.sdoPin || '—'}</b></span>
          <span>SDI <b className={pps.sdiPin ? '' : 'missing'}>{pps.sdiPin || '—'}</b></span>
        </div>
        <div className="part-wide-stats">R {e.reads} · W {e.writes}</div>
        <button type="button" className="part-link-btn" onClick={() => onOpenInstrument('eeprom', 'spi')}>Memory ↗</button>
      </div>
    );
  } else if (part.type === 'i2c_eeprom') {
    titleText = '24LC256 · I²C EEPROM';
    const e = snap.eeprom.i2c;
    body = (
      <div className="part-wide-layout">
        <label className="part-field"><span>ADDR</span>
          <select className="part-select addr-select" value={part.address} onChange={(ev) => onConfigure(part.id, { address: Number(ev.target.value) })} title="24LC256 slave address">
            {[0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57].map((a) => <option key={a} value={a}>0x{a.toString(16).toUpperCase()}</option>)}
          </select>
        </label>
        <div className="part-wide-block">
          <span>SCL <b>{snap.i2c.sclPin}</b></span>
          <span>SDA <b>{snap.i2c.sdaPin}</b></span>
        </div>
        <div className="part-wide-stats">R {e.reads} · W {e.writes}</div>
        <button type="button" className="part-link-btn" onClick={() => onOpenInstrument('eeprom', 'i2c')}>Memory ↗</button>
      </div>
    );
  } else if (part.type === 'uart') {
    titleText = 'UART1 bridge';
    body = (
      <div className="part-wide-layout">
        <div className="part-wide-block">
          <span>TX <b className={pps.u1txPin ? '' : 'missing'}>{pps.u1txPin || 'not mapped'}</b></span>
          <span>RX <b className={pps.u1rxPin ? '' : 'missing'}>{pps.u1rxPin || 'not mapped'}</b></span>
        </div>
        <div className="part-wide-stats">TX {snap.uart.txCount} · RX {snap.uart.rxCount}{!pps.u1txPin ? ' · map U1TX/U1RX in firmware PPS' : ''}</div>
        <button type="button" className="part-link-btn" onClick={() => onOpenInstrument('serial')}>Serial ↗</button>
      </div>
    );
  }

  return (
    <div className={`part-card ${spanClass} tone-${def.tone}`} data-part-id={part.id}>
      <span className="part-anchor" data-anchor-part={part.id} />
      <div className="part-head">
        <Icon size={12} className="part-icon" />
        <span className="part-label">{part.label}</span>
        <span className="part-type">{titleText}</span>
        <button type="button" className="part-remove" onClick={() => onRemove(part.id)} title={`Remove ${part.label}`} aria-label={`Remove ${part.label}`}>
          <X size={12} />
        </button>
      </div>
      {body}
    </div>
  );
}

// ---- workbench ------------------------------------------------------------------------------

export default function Bench({ snapshot, circuit, onAddPart, onRemovePart, onConfigurePart, onInteractPart, onLoadPreset, onOpenInstrument }) {
  const snap = snapshot;
  const parts = circuit?.parts || [];
  const presetId = circuit?.presetId || 'custom';
  const bodyRef = useRef(null);
  const [wires, setWires] = useState([]);

  const attachments = useMemo(() => getPinAttachments(circuit), [circuit]);
  const hasI2c = parts.some((p) => p.type === 'i2c_eeprom');
  const specialPins = useMemo(() => {
    if (!hasI2c) return {};
    return {
      [snap.i2c.sclPin]: { text: 'SCL1', tone: 'i2c' },
      [snap.i2c.sdaPin]: { text: 'SDA1', tone: 'i2c' },
    };
  }, [hasI2c, snap.i2c.sclPin, snap.i2c.sdaPin]);

  const pinWithOutput = (fn) => {
    for (const [key, p] of Object.entries(snap.pins)) if (p.output === fn) return key;
    return null;
  };
  const u1txPin = pinWithOutput('U1TX');
  const sdoPin = pinWithOutput('SDO1');
  const sckPin = pinWithOutput('SCK1OUT');
  const u1rxPin = snap.pps.u1rx < 16 ? `RB${snap.pps.u1rx}` : null;
  const sdiPin = snap.pps.sdi1 < 16 ? `RB${snap.pps.sdi1}` : null;
  const pps = { u1txPin, u1rxPin, sdoPin, sckPin, sdiPin, sclPin: snap.i2c.sclPin, sdaPin: snap.i2c.sdaPin };

  const wireSpec = useMemo(
    () => getConnections(circuit, pps),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [circuit, u1txPin, u1rxPin, sdoPin, sckPin, sdiPin, snap.i2c.sclPin, snap.i2c.sdaPin],
  );
  const wireSpecRef = useRef(wireSpec);
  wireSpecRef.current = wireSpec;

  const pinPadTones = useMemo(() => {
    const m = {};
    for (const w of wireSpec) if (!m[w.pin]) m[w.pin] = w.tone;
    return m;
  }, [wireSpec]);
  const warnings = useMemo(() => getCircuitWarnings(circuit), [circuit]);

  const measure = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    const br = body.getBoundingClientRect();
    const pins = new Map();
    body.querySelectorAll('[data-anchor-pin]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) pins.set(el.dataset.anchorPin, { x: r.left + r.width / 2 - br.left, y: r.top + r.height / 2 - br.top });
    });
    const partPts = new Map();
    body.querySelectorAll('[data-anchor-part]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) partPts.set(el.dataset.anchorPart, { x: r.left + r.width / 2 - br.left, y: r.top + r.height / 2 - br.top });
    });
    const next = [];
    for (const w of wireSpecRef.current) {
      const a = pins.get(w.pin), b = partPts.get(w.partId);
      if (!a || !b) continue;
      const dx = Math.max(22, Math.min(110, (b.x - a.x) * 0.45));
      const d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${(a.x + dx).toFixed(1)} ${a.y.toFixed(1)}, ${(b.x - dx).toFixed(1)} ${b.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      next.push({ ...w, d });
    }
    setWires((prev) => (
      prev.length === next.length && prev.every((p, i) => p.key === next[i].key && p.d === next[i].d && p.tone === next[i].tone)
        ? prev : next
    ));
  }, []);

  useEffect(() => {
    measure();
    const ro = new ResizeObserver(() => measure());
    if (bodyRef.current) ro.observe(bodyRef.current);
    window.addEventListener('resize', measure);
    const settle = setTimeout(measure, 60);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); clearTimeout(settle); };
  }, [measure]);

  useLayoutEffect(() => { measure(); }, [wireSpec, parts.length, measure]);

  const groups = ['CEN318 Labs', 'Examples', 'Templates'];

  return (
    <section className="bench-card circuit-card">
      <div className="bench-head">
        <div className="bench-title">
          <span className={`live-dot ${snap.sleeping ? 'sleep' : 'on'}`} />
          <span>Circuit</span>
          <span className="bench-sub">PIC24HJ32GP202 · 28-PDIP</span>
        </div>
        <label className="bench-template" title="Load a circuit template. Replaces the current parts and wiring; your code is not changed.">
          <span>CIRCUIT</span>
          <select value={presetId} onChange={(e) => { if (e.target.value !== 'custom') onLoadPreset(e.target.value); }}>
            {presetId === 'custom' && <option value="custom">Custom circuit</option>}
            {groups.map((g) => (
              <optgroup label={g} key={g}>
                {PRESETS.filter((p) => p.group === g).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="bench-badges">
          <span className="bench-badge"><span className="badge-led power" />VDD 3.30 V</span>
          <span className="bench-badge"><span className="badge-led clock" />FOSC {snap.osc.fosc / 1e6 >= 1 ? `${(snap.osc.fosc / 1e6).toFixed(2)} MHz` : `${(snap.osc.fosc / 1e3).toFixed(1)} kHz`}</span>
          <span className="bench-badge"><span className="badge-led mips" />FCY {snap.mips.toFixed(2)} MIPS</span>
        </div>
      </div>

      <div className="parts-palette">
        <span className="palette-label">ADD PART</span>
        {PALETTE.map(([type, label]) => {
          const Icon = PART_ICON[type];
          const singleton = SINGLETON_TYPES.has(type);
          const fitted = singleton && parts.some((p) => p.type === type);
          return (
            <button
              key={type}
              type="button"
              className="palette-btn"
              disabled={fitted}
              onClick={() => onAddPart(type)}
              title={fitted ? `${PART_DEFS[type].name} already fitted (one supported)` : PART_DEFS[type].description}
            >
              <Plus size={9} /><Icon size={11} />{label}
            </button>
          );
        })}
        <span className="palette-count">{parts.length} FITTED</span>
      </div>

      <div className="circuit-body" ref={bodyRef}>
        <svg className="wire-layer" aria-hidden="true">
          {wires.map((w) => <path key={w.key} d={w.d} className={`wire-line wire-${w.tone}`} />)}
        </svg>
        <ChipView snapshot={snap} attachments={attachments} specialPins={specialPins} pinPadTones={pinPadTones} />
        <div className="parts-col">
          <div className="parts-grid">
            {parts.length === 0 ? (
              <div className="circuit-empty">
                <b>NO PERIPHERALS FITTED</b>
                Use the palette above to add a lab part, or load a CEN318 lab circuit template.
              </div>
            ) : parts.map((part) => (
              <PartCard
                key={part.id}
                part={part}
                snapshot={snap}
                pps={pps}
                onConfigure={onConfigurePart}
                onInteract={onInteractPart}
                onRemove={onRemovePart}
                onOpenInstrument={onOpenInstrument}
              />
            ))}
          </div>
          {warnings.length > 0 && (
            <div className="circuit-warnings">
              {warnings.map((w) => (
                <div className="circuit-warning" key={w}><TriangleAlert size={10} /><span>{w}</span></div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
