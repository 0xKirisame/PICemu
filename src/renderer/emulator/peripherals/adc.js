// ADC1 (DS70289J section 18): 10-bit/12-bit, single channel (CH0SA), manual or auto-sample conversion.
// Analog channels are driven by the active circuit: any potentiometer/temperature/light part routes its
// value to the ANx channel of its selected pin; channels without a fitted source read 0 V.

import { IRQ } from '../device.js';
import { SYS } from './system.js';

export const ADC_REG = {
  BUF0: 0x300, CON1: 0x320, CON2: 0x322, CON3: 0x324, CHS123: 0x326, CHS0: 0x328, PCFGL: 0x32c, CSSL: 0x330,
};
const ADON = 0x8000, AD12B = 0x0400, FORM_MASK = 0x0300, SSRC_MASK = 0x00e0, ASAM = 0x0004, SAMP = 0x0002, DONE = 0x0001;
const PCFG_MASK = 0x1e3f;

export function attachAdc(board) {
  const cpu = board.cpu, m = cpu.mem;
  const con1 = () => m[ADC_REG.CON1 >> 1];
  const st = { event: null, converting: false, autoSample: false, conversions: 0, result: 0, channel: 0 };

  function cancel() {
    if (st.event) { cpu.clearClockEvent(st.event); st.event = null; }
    st.converting = false;
  }
  const pcfg = () => m[ADC_REG.PCFGL >> 1] & PCFG_MASK;
  const enabled = () => !!(con1() & ADON) && !(m[SYS.PMD1 >> 1] & 0x0001);
  const convCycles = () => Math.max(60, 14 * 2 * ((m[ADC_REG.CON3 >> 1] & 0xff) + 1));

  function setCon1Bits(clr = 0, set = 0) {
    m[ADC_REG.CON1 >> 1] = ((con1() & ~clr) | set) & 0xffff;
  }

  function sampleValue(ch) {
    const v = (ch >= 0 && ch < board.analog.length) ? board.analog[ch] : 0;
    const max = (con1() & AD12B) ? 4095 : 1023;
    let result = Math.max(0, Math.min(max, Math.round(v / 3.3 * max)));
    const form = (con1() & FORM_MASK) >> 8;
    if (form === 1) result = (result - (max + 1) / 2) & 0xffff;      // signed integer
    else if (form === 2) result = (result << ((con1() & AD12B) ? 4 : 6)) & 0xffff; // unsigned fractional
    else if (form === 3) result = ((result - (max + 1) / 2) << ((con1() & AD12B) ? 4 : 6)) & 0xffff;
    return result & 0xffff;
  }

  function finishConversion() {
    st.event = null; st.converting = false;
    const chs = m[ADC_REG.CHS0 >> 1];
    const ch = chs & 0x1f;
    st.channel = ch;
    const result = sampleValue(ch);
    st.result = result;
    m[ADC_REG.BUF0 >> 1] = result;
    st.conversions++;
    let c = con1();
    c = (c & ~SAMP) | DONE;
    m[ADC_REG.CON1 >> 1] = c;
    cpu.raise(IRQ.AD1, true);
    if (!enabled()) return;
    if (c & ASAM) {
      // Auto-sample: SAMP is set after conversion. With SSRC = 111 (auto convert) the next conversion
      // starts after a sampling interval; with SSRC = 000 software clears SAMP to trigger it.
      setCon1Bits(0, SAMP);
      st.autoSample = true;
      if (((c & SSRC_MASK) >> 5) === 7) scheduleNextAuto();
    }
  }

  function scheduleNextAuto() {
    if (st.event) { cpu.clearClockEvent(st.event); st.event = null; }
    const fn = () => {
      st.event = null;
      if (!enabled() || !(con1() & ASAM) || ((con1() & SSRC_MASK) >> 5) !== 7) return;
      beginConversion();
    };
    st.event = cpu.addClockEvent(fn, Math.max(8, Math.round(convCycles() / 2)));
  }

  function beginConversion() {
    if (!enabled() || st.converting) return;
    if (st.event) { cpu.clearClockEvent(st.event); st.event = null; }
    setCon1Bits(DONE | SAMP, 0);
    st.converting = true; st.autoSample = false;
    const fn = () => { st.event = null; finishConversion(); };
    st.event = cpu.addClockEvent(fn, convCycles());
  }

  cpu.writeHooks[ADC_REG.CON1] = (nv, old) => {
    const wasOn = !!(old & ADON);
    let v = nv & 0xa7ef;
    m[ADC_REG.CON1 >> 1] = v;
    const nowOn = !!(v & ADON);
    if (!nowOn) {
      cancel(); st.autoSample = false;
      m[ADC_REG.CON1 >> 1] = v & ~(SAMP | DONE);
      return true;
    }
    if (!wasOn && nowOn) {
      // Enabling the ADC: auto-sample starts if ASAM is set.
      if (v & ASAM) {
        setCon1Bits(0, SAMP);
        st.autoSample = true;
        if (((v & SSRC_MASK) >> 5) === 7) beginConversion();
      }
      return true;
    }
    const oldSamp = !!(old & SAMP), newSamp = !!(v & SAMP);
    if (oldSamp && !newSamp && !st.converting) beginConversion();
    return true;
  };
  cpu.writeHooks[ADC_REG.CON2] = (nv) => { m[ADC_REG.CON2 >> 1] = nv & 0xe7bf; return true; };
  cpu.writeHooks[ADC_REG.CON3] = (nv) => { m[ADC_REG.CON3 >> 1] = nv & 0x9fff; return true; };
  cpu.writeHooks[ADC_REG.CHS123] = (nv) => { m[ADC_REG.CHS123 >> 1] = nv & 0x77ff; return true; };
  cpu.writeHooks[ADC_REG.CHS0] = (nv) => { m[ADC_REG.CHS0 >> 1] = nv & 0x9f9f; return true; };
  cpu.writeHooks[ADC_REG.PCFGL] = (nv) => { m[ADC_REG.PCFGL >> 1] = nv & PCFG_MASK; board.recheckPins(); return true; };
  cpu.writeHooks[ADC_REG.CSSL] = (nv) => { m[ADC_REG.CSSL >> 1] = nv & PCFG_MASK; return true; };

  function reset() {
    cancel(); st.autoSample = false; st.conversions = 0; st.result = 0; st.channel = 0;
    for (let i = 0; i < 16; i++) m[(ADC_REG.BUF0 >> 1) + i] = 0;
    m[ADC_REG.CON1 >> 1] = 0; m[ADC_REG.CON2 >> 1] = 0; m[ADC_REG.CON3 >> 1] = 0;
    m[ADC_REG.CHS123 >> 1] = 0; m[ADC_REG.CHS0 >> 1] = 0; m[ADC_REG.PCFGL >> 1] = 0; m[ADC_REG.CSSL >> 1] = 0;
  }

  function snapshot() {
    const c = con1();
    const chs = m[ADC_REG.CHS0 >> 1];
    return {
      on: enabled(), done: !!(c & DONE), samp: !!(c & SAMP), converting: st.converting,
      autoSample: st.autoSample, channel: chs & 0x1f, ch0sa: chs & 0x1f,
      twelveBit: !!(c & AD12B), form: (c & FORM_MASK) >> 8, ssrc: (c & SSRC_MASK) >> 5, asam: !!(c & ASAM),
      result: m[ADC_REG.BUF0 >> 1], conversions: st.conversions, pcfg: pcfg(),
      con1: c, con2: m[ADC_REG.CON2 >> 1], con3: m[ADC_REG.CON3 >> 1], chs0: chs,
      cssl: m[ADC_REG.CSSL >> 1], convCycles: convCycles(),
      voltages: Array.from(board.analog),
    };
  }

  board.adc = { snapshot, pcfg };
  board.resetHandlers.push(reset);
}
