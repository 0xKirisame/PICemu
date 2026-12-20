// Timer1, Timer2 and Timer3 (DS70289J sections 11 and 12).
// Internal clock: Fcy (one CPU instruction cycle), prescaler 1/8/64/256. TON starts/stops a timer;
// on a period match the timer resets to 0 on the next clock and its interrupt flag is set.
// T2CON.T32 joins Timer2 (low word) and Timer3 (high word) into one 32-bit timer using T3IF.
//
// Performance note: timers do not raise a clock event for every tick. The counter value is evaluated
// lazily from the elapsed instruction cycles, and one clock event is scheduled for the next period
// match. TMR reads, SFR writes and snapshots materialize the current value.

import { IRQ } from '../device.js';
import { SYS } from './system.js';

export const TIMER_REG = {
  TMR1: 0x100, PR1: 0x102, T1CON: 0x104,
  TMR2: 0x106, TMR3HLD: 0x108, TMR3: 0x10a, PR2: 0x10c, PR3: 0x10e, T2CON: 0x110, T3CON: 0x112,
};

const T1_MASK = 0xa076;
const T2_MASK = 0xa07a;
const T3_MASK = 0xa072;
const PRESCALE = [1, 8, 64, 256];
const PMD1 = SYS.PMD1, PMD2 = SYS.PMD2;
const TWO32 = 0x100000000;

export function attachTimers(board) {
  const cpu = board.cpu, m = cpu.mem;
  const states = {
    1: { tmr: 0, lastUpdate: 0, event: null },
    2: { tmr: 0, lastUpdate: 0, event: null },
    3: { tmr: 0, lastUpdate: 0, event: null },
  };

  const is32 = () => !!(m[TIMER_REG.T2CON >> 1] & 0x0008);

  function config(id) {
    if (id === 1) {
      const con = m[TIMER_REG.T1CON >> 1] ?? 0;
      return {
        running: !!(con & 0x8000) && !(con & 0x0002) && !(m[PMD1 >> 1] & 0x0800),
        presc: PRESCALE[(con >> 4) & 3], pr: m[TIMER_REG.PR1 >> 1] ?? 0xffff, bits: 16, period: ((m[TIMER_REG.PR1 >> 1] ?? 0xffff) + 1),
      };
    }
    if (id === 2) {
      const con = m[TIMER_REG.T2CON >> 1] ?? 0;
      const running = !!(con & 0x8000) && !(con & 0x0002) && !(m[PMD1 >> 1] & 0x1000);
      const presc = PRESCALE[(con >> 4) & 3];
      if (con & 0x0008) {
        const pr = (m[TIMER_REG.PR3 >> 1] << 16) | m[TIMER_REG.PR2 >> 1];
        return { running, presc, pr, bits: 32, period: pr + 1 };
      }
      const pr = m[TIMER_REG.PR2 >> 1] ?? 0xffff;
      return { running, presc, pr, bits: 16, period: pr + 1 };
    }
    if (is32()) return null; // Timer3 is the high word of Timer2/3
    const con = m[TIMER_REG.T3CON >> 1] ?? 0;
    const pr = m[TIMER_REG.PR3 >> 1] ?? 0xffff;
    return {
      running: !!(con & 0x8000) && !(con & 0x0002) && !(m[PMD1 >> 1] & 0x2000),
      presc: PRESCALE[(con >> 4) & 3], pr, bits: 16, period: pr + 1,
    };
  }

  function storeTmr(id, value) {
    if (id === 1) { m[TIMER_REG.TMR1 >> 1] = value & 0xffff; return; }
    if (id === 2) {
      if (is32()) {
        m[TIMER_REG.TMR2 >> 1] = value & 0xffff;
        m[TIMER_REG.TMR3 >> 1] = Math.floor(value / 65536) & 0xffff;
      } else m[TIMER_REG.TMR2 >> 1] = value & 0xffff;
      return;
    }
    m[TIMER_REG.TMR3 >> 1] = value & 0xffff;
  }

  /** Advance the timer's stored value to cycle `now` using its current configuration. */
  function sync(id, now = cpu.cycles) {
    const cfg = config(id), st = states[id];
    if (!cfg) return;
    if (cfg.running) {
      const elapsed = now - st.lastUpdate;
      if (elapsed > 0) {
        const ticks = Math.floor(elapsed / cfg.presc);
        if (ticks > 0) {
          st.tmr = (st.tmr + ticks) % cfg.period;
          st.lastUpdate += ticks * cfg.presc;
        }
      }
    } else {
      st.lastUpdate = now;
    }
    storeTmr(id, st.tmr);
  }

  function syncAll(now = cpu.cycles) {
    sync(1, now); sync(2, now);
    if (!is32()) sync(3, now);
  }

  function cancel(id) {
    if (states[id].event) { cpu.clearClockEvent(states[id].event); states[id].event = null; }
  }

  function schedule(id, now = cpu.cycles) {
    cancel(id);
    const cfg = config(id), st = states[id];
    if (!cfg) return;
    if (!cfg.running) { st.lastUpdate = now; return; }
    let ticks;
    if (cfg.bits === 16) ticks = ((cfg.pr - st.tmr) & 0xffff) + 1;
    else ticks = ((cfg.pr - st.tmr + TWO32) % TWO32) + 1;
    const cyclesUntil = ticks * cfg.presc;
    const fn = () => onMatch(id);
    st.event = cpu.addClockEvent(fn, cyclesUntil);
  }

  function rescheduleAll(now = cpu.cycles) {
    schedule(1, now); schedule(2, now);
    if (!is32()) schedule(3, now); else cancel(3);
  }

  function onMatch(id) {
    const st = states[id];
    st.event = null;
    const cfg = config(id);
    if (!cfg || !cfg.running) return;
    const now = cpu.cycles;
    st.tmr = 0; st.lastUpdate = now;
    storeTmr(id, 0);
    if (id === 1) cpu.raise(IRQ.T1, true);
    else if (id === 2) {
      cpu.raise(is32() ? IRQ.T3 : IRQ.T2, true);
      board.oc?.onPeriod(0);
    } else {
      cpu.raise(IRQ.T3, true);
      board.oc?.onPeriod(1);
    }
    schedule(id, now);
  }

  // ---- SFR hooks
  cpu.writeHooks[TIMER_REG.T1CON] = (nv) => {
    const now = cpu.cycles; syncAll(now);
    m[TIMER_REG.T1CON >> 1] = nv & T1_MASK;
    rescheduleAll(now);
    return true;
  };
  cpu.writeHooks[TIMER_REG.T2CON] = (nv) => {
    const now = cpu.cycles;
    const old32 = is32();
    if (old32) sync(2, now); else syncAll(now);
    m[TIMER_REG.T2CON >> 1] = nv & T2_MASK;
    const new32 = is32();
    if (old32 && !new32) {
      // Timer3 becomes a separate 16-bit timer, continuing from its high word.
      states[3].tmr = m[TIMER_REG.TMR3 >> 1];
      states[3].lastUpdate = now;
    } else if (!old32 && new32) {
      cancel(3);
      states[2].tmr = (m[TIMER_REG.TMR3 >> 1] * 65536) + m[TIMER_REG.TMR2 >> 1];
      states[2].lastUpdate = now;
      states[3].event = null;
    }
    rescheduleAll(now);
    return true;
  };
  cpu.writeHooks[TIMER_REG.T3CON] = (nv) => {
    const now = cpu.cycles;
    if (!is32()) sync(3, now);
    m[TIMER_REG.T3CON >> 1] = nv & T3_MASK;
    if (!is32()) schedule(3, now); else cancel(3);
    return true;
  };

  const tmrWrite = (id, reg) => (nv) => {
    const now = cpu.cycles;
    syncAll(now);
    nv &= 0xffff;
    if (id === 1) {
      states[1].tmr = nv; states[1].lastUpdate = now; storeTmr(1, nv); schedule(1, now);
    } else if (id === 3) {
      if (is32()) {
        states[2].tmr = nv * 65536 + m[TIMER_REG.TMR2 >> 1];
        states[2].lastUpdate = now;
        storeTmr(2, states[2].tmr);
        schedule(2, now);
      } else {
        states[3].tmr = nv; states[3].lastUpdate = now; storeTmr(3, nv); schedule(3, now);
      }
    } else {
      if (is32()) {
        states[2].tmr = m[TIMER_REG.TMR3 >> 1] * 65536 + nv;
        states[2].lastUpdate = now;
        storeTmr(2, states[2].tmr);
        schedule(2, now);
      } else {
        states[2].tmr = nv; states[2].lastUpdate = now; storeTmr(2, nv); schedule(2, now);
      }
    }
    return true;
  };
  cpu.writeHooks[TIMER_REG.TMR1] = tmrWrite(1, TIMER_REG.TMR1);
  cpu.writeHooks[TIMER_REG.TMR2] = tmrWrite(2, TIMER_REG.TMR2);
  cpu.writeHooks[TIMER_REG.TMR3] = tmrWrite(3, TIMER_REG.TMR3);
  cpu.writeHooks[TIMER_REG.TMR3HLD] = (nv) => { m[TIMER_REG.TMR3HLD >> 1] = nv & 0xffff; return true; };
  cpu.readHooks[TIMER_REG.TMR1] = () => { sync(1); return states[1].tmr & 0xffff; };
  cpu.readHooks[TIMER_REG.TMR2] = () => {
    if (is32()) sync(2); else sync(2);
    return states[2].tmr & 0xffff;
  };
  cpu.readHooks[TIMER_REG.TMR3] = () => {
    if (is32()) { sync(2); return Math.floor(states[2].tmr / 65536) & 0xffff; }
    sync(3); return states[3].tmr & 0xffff;
  };

  const prWrite = (reg) => (nv) => {
    const now = cpu.cycles; syncAll(now);
    m[reg >> 1] = nv & 0xffff;
    rescheduleAll(now);
    return true;
  };
  cpu.writeHooks[TIMER_REG.PR1] = prWrite(TIMER_REG.PR1);
  cpu.writeHooks[TIMER_REG.PR2] = prWrite(TIMER_REG.PR2);
  cpu.writeHooks[TIMER_REG.PR3] = prWrite(TIMER_REG.PR3);

  // PMD1/PMD2 module disable bits stop the timers / output compares
  cpu.writeHooks[PMD1] = (nv) => {
    const now = cpu.cycles; syncAll(now);
    m[PMD1 >> 1] = nv & 0x38a9;
    rescheduleAll(now);
    return true;
  };
  cpu.writeHooks[PMD2] = (nv) => { m[PMD2 >> 1] = nv & 0x60c3; board.oc?.onConfigChange(); return true; };

  board.rescheduleTimers = () => { const now = cpu.cycles; syncAll(now); rescheduleAll(now); };

  // ---- queries used by the output-compare module and the UI
  function valueAt(id, cycle) {
    const cfg = config(id), st = states[id];
    if (!cfg) return 0;
    if (!cfg.running) return st.tmr;
    const ticks = Math.floor((cycle - st.lastUpdate) / cfg.presc);
    let v = (st.tmr + ticks) % cfg.period;
    if (v < 0) v += cfg.period;
    return v;
  }
  function periodForOC(source) {
    if (is32()) return ((m[TIMER_REG.PR3 >> 1] << 16) | m[TIMER_REG.PR2 >> 1]);
    return m[(source === 1 ? TIMER_REG.PR3 : TIMER_REG.PR2) >> 1];
  }
  function prescaleForOC(source) {
    if (is32() || source === 0) return PRESCALE[(m[TIMER_REG.T2CON >> 1] >> 4) & 3];
    return PRESCALE[(m[TIMER_REG.T3CON >> 1] >> 4) & 3];
  }
  function valueForOC(source, cycle) {
    if (is32()) return valueAt(2, cycle);
    return source === 1 ? valueAt(3, cycle) : valueAt(2, cycle);
  }

  function reset() {
    cancel(1); cancel(2); cancel(3);
    const now = cpu.cycles;
    for (const id of [1, 2, 3]) { states[id].tmr = 0; states[id].lastUpdate = now; }
    m[TIMER_REG.TMR1 >> 1] = 0; m[TIMER_REG.PR1 >> 1] = 0xffff; m[TIMER_REG.T1CON >> 1] = 0;
    m[TIMER_REG.TMR2 >> 1] = 0; m[TIMER_REG.TMR3HLD >> 1] = 0; m[TIMER_REG.TMR3 >> 1] = 0;
    m[TIMER_REG.PR2 >> 1] = 0xffff; m[TIMER_REG.PR3 >> 1] = 0xffff;
    m[TIMER_REG.T2CON >> 1] = 0; m[TIMER_REG.T3CON >> 1] = 0;
  }

  function snapshot() {
    syncAll(cpu.cycles);
    const t = (tmr, pr, con) => ({ tmr: m[tmr >> 1], pr: m[pr >> 1], con: m[con >> 1] });
    return {
      t1: t(TIMER_REG.TMR1, TIMER_REG.PR1, TIMER_REG.T1CON),
      t2: t(TIMER_REG.TMR2, TIMER_REG.PR2, TIMER_REG.T2CON),
      t3: t(TIMER_REG.TMR3, TIMER_REG.PR3, TIMER_REG.T3CON),
      t32: is32(),
    };
  }

  board.timers = {
    snapshot, syncAll, rescheduleAll, valueAt, valueForOC, periodForOC, prescaleForOC,
  };
  board.resetHandlers.push(reset);
}
