import { useEffect, useState } from 'react';
import { Lightbulb, Gauge, Hand, SlidersHorizontal } from 'lucide-react';
import { PINS, LAB_ANALOGS, tempToVolts, lightToVolts } from '../emulator/pins.js';

const FUNCTION_TONE = {
  U1TX: 'uart', U1RTS: 'uart', U1RX: 'uart',
  SDO1: 'spi', SCK1OUT: 'spi', SS1OUT: 'spi', SDI1: 'spi',
  OC1: 'pwm', OC2: 'pwm',
};
const AMP_TONE = { 'Getting Started': 'analog' };

function pinSubLabel(pin, st, snap) {
  if (pin.kind !== 'io') {
    if (pin.num === 1) return { text: 'RESET', tone: 'control' };
    if (pin.name === 'VCAP') return { text: '10 µF', tone: 'control' };
    if (pin.name === 'VDD' || pin.name === 'AVDD') return { text: '3.3 V', tone: 'power' };
    return { text: 'GND', tone: 'ground' };
  }
  if (!st) return { text: '', tone: 'muted' };
  const key = `R${pin.port}${pin.bit}`;
  if ((pin.analog !== null && pin.analog !== undefined) && st.analog) {
    const wired = [0, 1, 12].includes(pin.analog);
    return { text: wired ? `AN${pin.analog} ${st.voltage.toFixed(2)}V` : `AN${pin.analog}`, tone: 'analog' };
  }
  if (snap.i2cPins?.includes(key)) {
    return { text: key === snap.i2c.sclPin ? 'SCL1' : 'SDA1', tone: 'i2c' };
  }
  if (st.output && FUNCTION_TONE[st.output]) return { text: st.output, tone: FUNCTION_TONE[st.output] };
  if (pin.port === 'B') {
    if (snap.pps?.u1rx === pin.bit) return { text: 'U1RX', tone: 'uart' };
    if (snap.pps?.sdi1 === pin.bit) return { text: 'SDI1', tone: 'spi' };
    if (pin.bit === 12) return { text: 'CS', tone: 'spi' };
    if (pin.bit < 8) return { text: `LED D${pin.bit}`, tone: st.level ? 'high' : 'muted' };
    if (pin.bit >= 8 && pin.bit <= 11) return { text: `S${pin.bit - 7}`, tone: 'button' };
  }
  if (pin.port === 'A') {
    if (pin.bit === 2) return { text: 'OSC1', tone: 'muted' };
    if (pin.bit === 3) return { text: 'OSC2', tone: 'muted' };
    if (pin.bit === 4) return { text: 'SOSCO', tone: 'muted' };
    if (pin.analog !== null) return { text: `AN${pin.analog}`, tone: 'muted' };
  }
  if (pin.port === 'B' && pin.bit === 4) return { text: 'SOSCI', tone: 'muted' };
  if (pin.port === 'B' && pin.bit === 13) return { text: 'AN11', tone: 'muted' };
  if (pin.port === 'B' && pin.bit === 14) return { text: 'AN10', tone: 'muted' };
  if (pin.port === 'B' && pin.bit === 15) return { text: 'AN9', tone: 'muted' };
  return { text: '', tone: 'muted' };
}

function pinTone(pin, sub, st, snap) {
  if (pin.kind === 'power') return 'power';
  if (pin.kind === 'ground') return 'ground';
  if (pin.kind === 'control') return 'control';
  if (!st) return 'muted';
  if (sub.tone === 'i2c' || sub.tone === 'uart' || sub.tone === 'spi' || sub.tone === 'pwm') return sub.tone;
  if (st.analog) return 'analog';
  return st.level ? 'high' : 'low';
}

function ChipView({ snapshot }) {
  const snap = snapshot;
  const rows = [];
  for (let r = 0; r < 14; r++) {
    const left = PINS[r];
    const right = PINS[14 + r];
    const y = 28 + r * 30;
    const item = (pin, side, yy) => {
      if (!pin) return null;
      const isLeft = side === 'L';
      const st = pin.kind === 'io' ? snap.pins[`R${pin.port}${pin.bit}`] : null;
      const sub = pinSubLabel(pin, st, snap);
      const tone = pinTone(pin, sub, st, snap);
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

        {/* package pins and labels */}
        {rows}

        {/* package body */}
        <rect x="135" y="10" width="150" height="432" rx="7" fill="url(#chipBodyGrad)" stroke="#3b444b" strokeWidth="1.2" />
        <rect x="141" y="16" width="138" height="420" rx="4" fill="none" stroke="rgba(255,255,255,0.045)" />
        <path d="M 192 10 A 18 18 0 0 0 228 10 Z" fill="#0d1012" stroke="#3b444b" strokeWidth="1" />
        <circle cx="151" cy="26" r="2.6" fill="#6f7c86" />

        {/* laser markings */}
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

function ledInfo(snap, i) {
  const key = `RB${i}`;
  const st = snap.pins[key];
  if (!st) return { intensity: 0, pwm: false };
  if (st.output === 'GPIO') return { intensity: st.level ? 1 : 0, pwm: false };
  if (st.output === 'OC1' || st.output === 'OC2') {
    const oc = snap.oc.find((o) => `OC${o.channel}` === st.output);
    if (oc && oc.enabled && oc.pwm) return { intensity: Math.max(0, Math.min(1, oc.duty)), pwm: true };
  }
  return { intensity: 0, pwm: false };
}

function pwmPinLabel(snap, channel) {
  const name = `OC${channel}`;
  const key = Object.keys(snap.pins).find((k) => snap.pins[k].output === name);
  return key ? `${key} · pin ${PINS.find((p) => p.name === key)?.num ?? '?'}` : 'not mapped (PPS)';
}

export default function Bench({ snapshot, analogUi, onAnalogChange, onButton, resetNonce }) {
  const [pressed, setPressed] = useState([false, false, false, false]);
  useEffect(() => { setPressed([false, false, false, false]); }, [resetNonce]);

  const press = (index, down) => {
    setPressed((prev) => { const next = [...prev]; next[index] = down; return next; });
    onButton(index, down);
  };

  const snap = snapshot;
  return (
    <section className="bench-card">
      <div className="bench-head">
        <div className="bench-title">
          <span className={`live-dot ${snap.sleeping ? 'sleep' : 'on'}`} />
          <span>Target Board</span>
          <span className="bench-sub">PIC24HJ32GP202 · 28-PDIP</span>
        </div>
        <div className="bench-badges">
          <span className="bench-badge"><span className="badge-led power" />VDD 3.30 V</span>
          <span className="bench-badge"><span className="badge-led clock" />FOSC {snap.osc.fosc / 1e6 >= 1 ? `${(snap.osc.fosc / 1e6).toFixed(2)} MHz` : `${(snap.osc.fosc / 1e3).toFixed(1)} kHz`}</span>
          <span className="bench-badge"><span className="badge-led mips" />FCY {snap.mips.toFixed(2)} MIPS</span>
        </div>
      </div>

      <div className="bench-body">
        <ChipView snapshot={snap} />

        <div className="io-panel">
          <div className="io-card leds-card">
            <div className="io-title"><Lightbulb size={12} /><span>LEDs</span><em>D0–D7 / RB0–RB7</em></div>
            <div className="led-bank">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
                const info = ledInfo(snap, i);
                const on = info.intensity > 0.015;
                return (
                  <div className="led-unit" key={i} title={info.pwm ? `D${i} · PWM ${(info.intensity * 100).toFixed(0)}%` : `D${i} · RB${i}`}>
                    <div className={`led ${on ? 'on' : ''} ${info.pwm ? 'pwm' : ''}`} style={{ '--i': on ? info.intensity : 0 }}>
                      <span className="led-shine" />
                    </div>
                    <span className="led-label">D{i}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="io-card buttons-card">
            <div className="io-title"><Hand size={12} /><span>Keys</span><em>S1–S4 / RB8–RB11 · LOW = PRESSED</em></div>
            <div className="button-bank">
              {[0, 1, 2, 3].map((i) => (
                <div className="push-unit" key={i}>
                  <button
                    type="button"
                    className={`push-btn ${pressed[i] ? 'pressed' : ''}`}
                    aria-label={`Pushbutton S${i + 1} on RB${8 + i}`}
                    onPointerDown={(e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ } press(i, true); }}
                    onPointerUp={() => press(i, false)}
                    onPointerCancel={() => press(i, false)}
                    onLostPointerCapture={() => { if (pressed[i]) press(i, false); }}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <span className="push-inner" />
                  </button>
                  <span className="push-label">S{i + 1}<em>RB{8 + i}</em></span>
                </div>
              ))}
            </div>
          </div>

          <div className="io-card pwm-card">
            <div className="io-title"><Gauge size={12} /><span>PWM Out</span><em>OC1 / OC2</em></div>
            <div className="pwm-rows">
              {snap.oc.map((oc) => (
                <div className={`pwm-row ${oc.enabled ? '' : 'idle'}`} key={oc.channel}>
                  <span className="pwm-name">PWM{oc.channel}</span>
                  <div className="pwm-meta">
                    <span>{pwmPinLabel(snap, oc.channel)}</span>
                    <div className="pwm-meter"><div className="pwm-fill" style={{ width: `${oc.enabled ? Math.round(oc.duty * 100) : 0}%` }} /></div>
                  </div>
                  <span className="pwm-pct">{oc.enabled ? `${Math.round(oc.duty * 100)}%` : 'off'}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="io-card analog-card">
            <div className="io-title"><SlidersHorizontal size={12} /><span>Analog Inputs</span><em>AN0 · AN1 · AN12</em></div>
            <div className="analog-rows">
              {LAB_ANALOGS.map((ch) => {
                const key = ch.channel === 0 ? 'pot' : ch.channel === 1 ? 'temp' : 'light';
                const value = analogUi[key];
                const pct = ((value - ch.min) / (ch.max - ch.min)) * 100;
                const volts = ch.channel === 0 ? value : ch.channel === 1 ? tempToVolts(value) : lightToVolts(value);
                const display = ch.channel === 0 ? `${value.toFixed(2)} V` : ch.channel === 1 ? `${value} °C` : `${value} lx`;
                return (
                  <div className="analog-row" key={key}>
                    <div className="analog-top">
                      <span className={`analog-name tone-${key}`}>{ch.label}</span>
                      <span className="analog-val">{display}<em>{volts.toFixed(2)} V</em></span>
                    </div>
                    <div className="analog-slider-wrap">
                      <input
                        type="range"
                        className={`analog-slider slider-${key}`}
                        style={{ '--pct': `${pct}%` }}
                        min={ch.min}
                        max={ch.max}
                        step={ch.step}
                        value={value}
                        aria-label={`${ch.label} (${ch.short})`}
                        onChange={(e) => onAnalogChange(key, Number(e.target.value))}
                      />
                      <span className="analog-pin">{ch.short}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
