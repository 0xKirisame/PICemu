// Virtual 16x2 character LCD module wired as in the CEN318 labs:
// RS = RB5, RW = RB6, E = RB7, D0-D7 = RB8-RB15, backlight = RA1.
// It models the busy flag as always clear and captures writes on the falling edge of E.

export function attachLcd(board) {
  const BLANK = ' '.repeat(16);
  const state = {
    present: false,
    lines: [BLANK, BLANK],
    cursor: 0,
    inc: true,
    on: true,
    backlight: false,
    writes: 0,
    commands: 0,
    prevE: 0,
  };

  function clear() {
    state.lines = [BLANK, BLANK];
    state.cursor = 0;
  }

  function advance() {
    state.cursor = state.inc ? (state.cursor + 1) & 0x7f : (state.cursor - 1) & 0x7f;
  }

  function mapAddr(addr) {
    if (addr >= 0x40 && addr <= 0x67) return { line: 1, col: addr - 0x40 };
    if (addr <= 0x27) return { line: 0, col: addr };
    return null;
  }

  function writeData(code) {
    const pos = mapAddr(state.cursor);
    if (pos && pos.col < 16) {
      const row = state.lines[pos.line].split('');
      row[pos.col] = String.fromCharCode(code & 0xff);
      state.lines[pos.line] = row.join('');
    }
    state.writes++;
    advance();
  }

  function command(cmd) {
    state.commands++;
    if (cmd === 0x01) clear();
    else if (cmd === 0x02) state.cursor = 0;
    else if ((cmd & 0xfc) === 0x04) state.inc = !!(cmd & 0x02);
    else if ((cmd & 0xf8) === 0x08) state.on = !!(cmd & 0x04);
    else if ((cmd & 0xc0) === 0x40) { /* CGRAM: ignored */ }
    else if (cmd & 0x80) state.cursor = cmd & 0x7f;
  }

  function latch(data, rs) {
    if (!state.present) return;
    if (rs) writeData(data);
    else command(data);
  }

  /** Called after pins are recomputed: capture LCD writes on E's falling edge. */
  function update() {
    if (!state.present) { state.prevE = 0; return; }
    const e = board.lcdControlBit(7);
    const rw = board.lcdControlBit(6);
    const rs = board.lcdControlBit(5);
    if (state.prevE && !e && !rw) {
      const data = (board.latReg('B') >> 8) & 0xff;
      latch(data, rs);
    }
    state.prevE = e;
    state.backlight = !!board.pinLevel('RA1');
  }

  function setPresent(present) {
    if (present && !state.present) {
      clear();
      state.on = true;
      state.inc = true;
      state.writes = 0;
      state.commands = 0;
    }
    state.present = present;
    state.prevE = 0;
  }

  function reset() {
    clear();
    state.on = true;
    state.inc = true;
    state.writes = 0;
    state.commands = 0;
    state.prevE = 0;
  }

  function readByte() {
    // Busy flag (bit 7) is clear; address/cursor bits are not used by the labs.
    return 0x00;
  }

  function snapshot() {
    return {
      present: state.present,
      lines: [...state.lines],
      cursor: state.cursor,
      on: state.on,
      backlight: state.backlight,
      writes: state.writes,
      commands: state.commands,
    };
  }

  board.lcd = {
    isPresent: () => state.present,
    readByte,
    update,
    setPresent,
    reset,
    snapshot,
  };
  board.resetHandlers.push(reset);
}
