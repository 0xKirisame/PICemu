// Output Compare channels 1 and 2 (DS70289J section 14): one-shot and continuous compare, toggle,
// and edge-aligned PWM without fault protection. OCxRS is buffered into OCxR at each timer period.
// PWM edges are driven by clock events at the period boundary and at the duty-cycle match, so the
// OC1/OC2 signals (and pins mapped with RPOR) carry real waveforms for the logic analyzer.
// Pin levels are also evaluated dynamically from the timer's current value for CPU port reads.

import { IRQ } from '../device.js';
import { SYS } from './system.js';

export const OC_REG = {
  OC1RS: 0x180, OC1R: 0x182, OC1CON: 0x184,
  OC2RS: 0x186, OC2R: 0x188, OC2CON: 0x18a,
};
const MODE_NAMES = [
  'Disabled', 'One-shot: active-low', 'One-shot: active-high', 'Toggle', 'Delayed one-shot',
  'Continuous pulse', 'PWM (edge-aligned)', 'PWM with fault',
];

export function attachOc(board) {
  const cpu = board.cpu, m = cpu.mem;
  const chans = [
    { n: 1, RS: OC_REG.OC1RS, R: OC_REG.OC1R, CON: OC_REG.OC1CON, irq: IRQ.OC1, pmd: 0x0001, signal: 'OC1' },
    { n: 2, RS: OC_REG.OC2RS, R: OC_REG.OC2R, CON: OC_REG.OC2CON, irq: IRQ.OC2, pmd: 0x0002, signal: 'OC2' },
  ];
  const state = {
    1: { level: 0, edgeEvent: null, singleDone: false },
    2: { level: 0, edgeEvent: null, singleDone: false },
  };
  const conOf = (ch) => m[ch.CON >> 1];
  const disabledByPmd = (ch) => !!(m[SYS.PMD2 >> 1] & ch.pmd);

  function cancelEdge(ch) {
    const st = state[ch.n];
    if (st.edgeEvent) { cpu.clearClockEvent(st.edgeEvent); st.edgeEvent = null; }
  }
  function scheduleEdge(ch, cycles, fn) {
    cancelEdge(ch);
    const st = state[ch.n];
    const wrapped = () => { st.edgeEvent = null; fn(); };
    st.edgeEvent = cpu.addClockEvent(wrapped, Math.max(1, Math.round(cycles)));
  }

  /** Current output level: PWM is computed from the live timer value, other modes keep their latch. */
  function levelNow(n) {
    const ch = chans[n - 1], con = conOf(ch), ocm = con & 7, octsel = (con >> 3) & 1;
    if (ocm === 0 || disabledByPmd(ch)) return 0;
    if (ocm >= 6) {
      const tmr = board.timers.valueForOC(octsel, cpu.cycles);
      return tmr < m[ch.R >> 1] ? 1 : 0;
    }
    return state[n].level ? 1 : 0;
  }

  function driveSignal(ch) {
    const lvl = levelNow(ch.n);
    state[ch.n].level = lvl;
    board.setSignal(ch.signal, lvl);
  }
  function driveAll() { driveSignal(chans[0]); driveSignal(chans[1]); }

  /** Called by the timer module when TMR resets to 0 at a period match. */
  function onPeriod(source) {
    const now = cpu.cycles;
    let pr = 0, presc = 1;
    try { pr = board.timers.periodForOC(source); presc = board.timers.prescaleForOC(source); } catch { /* timers always attached */ }

    for (const ch of chans) {
      const st = state[ch.n], con = conOf(ch), ocm = con & 7, octsel = (con >> 3) & 1;
      if (octsel !== source) continue;
      cancelEdge(ch);
      if (ocm === 0 || disabledByPmd(ch)) { st.level = 0; board.setSignal(ch.signal, 0); continue; }

      if (ocm >= 6) {
        // PWM: latch buffered duty, drive high at the period boundary and low at TMR == OCxR.
        m[ch.R >> 1] = m[ch.RS >> 1];
        const ocr = m[ch.R >> 1];
        if (ocr === 0) { st.level = 0; board.setSignal(ch.signal, 0); }
        else if (ocr > pr) { st.level = 1; board.setSignal(ch.signal, 1); }
        else {
          st.level = 1; board.setSignal(ch.signal, 1);
          scheduleEdge(ch, ocr * presc, () => {
            st.level = 0;
            board.setSignal(ch.signal, 0);
          });
        }
      } else {
        const ocr = m[ch.R >> 1];
        // Initialize the pin for the new period.
        if (ocm === 1 || ocm === 4 || ocm === 5) { st.level = 0; board.setSignal(ch.signal, 0); }
        else if (ocm === 2) { st.level = 1; board.setSignal(ch.signal, 1); }
        // ocm === 3 (toggle) keeps its current level
        if (ocr <= pr) {
          scheduleEdge(ch, ocr * presc, () => {
            const mode = conOf(ch) & 7, s = state[ch.n];
            if (mode === 1) s.level = 1;
            else if (mode === 2) s.level = 0;
            else if (mode === 3) s.level = s.level ? 0 : 1;
            else if (mode === 4) { if (s.singleDone) return; s.singleDone = true; s.level = 0; }
            else if (mode === 5) s.level = 0;
            else return;
            board.setSignal(ch.signal, s.level);
            cpu.raise(ch.irq, true);
          });
        }
      }
    }
    void now;
  }

  function onConfigChange() {
    for (const ch of chans) if (disabledByPmd(ch)) { cancelEdge(ch); state[ch.n].level = 0; }
    driveAll();
  }

  for (const ch of chans) {
    for (const addr of [ch.RS, ch.R]) {
      cpu.writeHooks[addr] = (nv) => {
        m[addr >> 1] = nv & 0xffff;
        driveSignal(ch);
        return true;
      };
    }
    cpu.writeHooks[ch.CON] = (nv) => {
      const old = conOf(ch), st = state[ch.n];
      m[ch.CON >> 1] = nv & 0x200f;
      const newMode = nv & 7, oldMode = old & 7;
      if (newMode !== oldMode) {
        cancelEdge(ch);
        st.singleDone = false;
        if (newMode === 2) st.level = 1;
        else if (newMode === 3) { /* keep current level */ }
        else st.level = 0;
        // Starting PWM: use the buffered duty immediately.
        if (newMode >= 6 && m[ch.R >> 1] === 0 && m[ch.RS >> 1] !== 0) m[ch.R >> 1] = m[ch.RS >> 1];
      }
      driveSignal(ch);
      return true;
    };
  }

  function reset() {
    for (const ch of chans) {
      cancelEdge(ch);
      m[ch.RS >> 1] = 0; m[ch.R >> 1] = 0; m[ch.CON >> 1] = 0;
      state[ch.n] = { level: 0, edgeEvent: null, singleDone: false };
    }
    board.signals.OC1 = 0; board.signals.OC2 = 0;
  }

  function snapshot() {
    return chans.map((ch) => {
      const con = conOf(ch), ocm = con & 7, octsel = (con >> 3) & 1;
      const ocr = m[ch.R >> 1], ocrs = m[ch.RS >> 1], pr = board.timers ? board.timers.periodForOC(octsel) : 0;
      const enabled = ocm !== 0 && !disabledByPmd(ch);
      const pwm = ocm >= 6;
      let duty = 0;
      if (pwm && enabled) duty = Math.max(0, Math.min(1, ocr / (pr + 1)));
      return {
        channel: ch.n, enabled, mode: ocm, modeName: MODE_NAMES[ocm], pwm, duty,
        ocr, ocrs, pr, timer: octsel === 0 ? 'T2' : 'T3', level: levelNow(ch.n) ? 1 : 0,
      };
    });
  }

  board.oc = { onPeriod, onConfigChange, levelNow, snapshot, driveAll };
  board.resetHandlers.push(reset);
}
