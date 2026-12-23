import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compileC } from '../src/renderer/compiler/index.js';
import { PIC24HJ32GP202 } from '../src/renderer/emulator/pic24hj32gp202.js';
import { getPreset, PART_DEFS, ADDABLE_PART_TYPES, getPinAttachments } from '../src/renderer/emulator/circuit.js';
import { ROOT, runCycles, hasXc16, setButtonByLabel } from './helpers.mjs';

function compileSource(source) {
  const r = compileC(source);
  assert.equal(r.ok, true, r.log);
  return r;
}

function loadCompiled(result, preset = 'dev-board') {
  const dev = new PIC24HJ32GP202();
  const elf = result.elf;
  for (let i = 0; i < elf.words.length; i++) dev.cpu.setProgWord(i * 2, elf.words[i]);
  dev.cpu.configSpace = new Map([[0xff0000, 0x0f1d], [0xff0002, 0x3006]]);
  for (const [addr, word] of elf.config) dev.cpu.configSpace.set(addr & 0xfffffe, word);
  dev.setCircuit(getPreset(preset));
  dev.cpu.cycles = 0;
  dev.reset('power-on');
  return dev;
}

test('browser C compiler builds all built-in examples', () => {
  const dir = path.join(ROOT, 'examples');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.c')).sort()) {
    const r = compileC(fs.readFileSync(path.join(dir, file), 'utf8'));
    assert.equal(r.ok, true, `${file}: ${r.log}`);
    assert.ok(r.elf.words.length > 0);
    assert.ok(r.elf.config.length >= 4);
  }
});

test('browser C compiler: Blinky example runs and prints over UART', () => {
  const r = compileSource(fs.readFileSync(path.join(ROOT, 'examples/01_blinky_hello.c'), 'utf8'));
  const dev = loadCompiled(r, 'blinky');
  assert.ok(Math.abs(dev.fcy - 23_031_250) < 1, 'FRCPLL config from #pragma');
  runCycles(dev, 3_000_000);
  assert.match(dev.uart.all, /PIC24 Lab ready!/);
  assert.match(dev.uart.all, /chaser step 0/);
  assert.equal(dev.snapshot().pins.RB0.level, 1);
  assert.equal(dev.cpu.log.length, 0);
});

test('browser C compiler: interrupts and switches work (examples 02 and 03)', () => {
  const r2 = compileSource(fs.readFileSync(path.join(ROOT, 'examples/02_buttons_interrupts.c'), 'utf8'));
  const dev = loadCompiled(r2, 'buttons');
  runCycles(dev, 800_000);
  setButtonByLabel(dev, 'S1', true);
  runCycles(dev, 400_000);
  assert.match(dev.uart.all, /INT1! count = 1/);
  assert.equal(dev.snapshot().pins.RB0.level, 1);
  setButtonByLabel(dev, 'S1', false);
  runCycles(dev, 120_000);
  setButtonByLabel(dev, 'S2', true);
  runCycles(dev, 400_000);
  assert.match(dev.uart.all, /CN21! counter cleared/);
  assert.equal(dev.cpu.log.length, 0);

  const r3 = compileSource(fs.readFileSync(path.join(ROOT, 'examples/03_timer1.c'), 'utf8'));
  const dev3 = loadCompiled(r3, 'timer1');
  runCycles(dev3, 7_000_000);
  assert.match(dev3.uart.all, /T1 tick #1/);
  assert.equal(dev3.snapshot().pins.RB0.level, 1);
  assert.equal(dev3.cpu.log.length, 0);
});

test('browser C compiler: 32-bit math, arrays, pointers and I2C/EEPROM (example 06)', () => {
  const r = compileSource(fs.readFileSync(path.join(ROOT, 'examples/06_i2c_eeprom_logger.c'), 'utf8'));
  const dev = loadCompiled(r, 'i2c-logger');
  runCycles(dev, 6_500_000);
  assert.match(dev.uart.all, /boot counter = 1  \(0x0001\)/);
  assert.match(dev.uart.all, /signature written at 0x0010: 50 49 43 21/);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0x10, 0x14)], [0x50, 0x49, 0x43, 0x21]);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0, 2)], [0x00, 0x01]);
  assert.equal(dev.cpu.log.length, 0);
});

test('browser C compiler handles CEN318-style C: typedefs, bit aliases, switch, asm, float constants', () => {
  const src = `
    #define LED _LATB0
    #define HALF 1.5
    _FOSCSEL(FNOSC_FRC);
    void _ISR __attribute__((auto_psv)) _T1Interrupt(void) { _T1IF = 0; }
    uint8 step(uint8 x) {
      switch (x) {
        case 0: return 1;
        case 1: return 2;
        default: return 3;
      }
    }
    int main(void) {
      uint16 value = (uint16)(HALF * 10) + step(1);
      uint8 buf[4];
      uint8 i;
      for (i = 0; i < 4; i++) buf[i] = i + 1;
      LED = 0;
      TRISBbits.TRISB0 = 0;
      asm("DISI #0x3FFF");
      Nop();
      if (value == 17) LED = 1;
      LED = LED ^ (buf[3] & 1);
      while (1) { }
    }
  `;
  const r = compileSource(src);
  assert.equal(r.elf.config[0][1], 0, 'FNOSC_FRC config value');
  const dev = loadCompiled(r, 'dev-board');
  runCycles(dev, 100_000);
  assert.equal(dev.snapshot().pins.RB0.level, 1);
  assert.equal(dev.cpu.log.length, 0);
});

test('browser C compiler provides CEN318 LCD/keypad stubs when lab files are not included', () => {
  const src = `
    uint8 key;
    int main(void) {
      init_LCD();
      init_keypad();
      print_string_xy("CEN318", 1, 0);
      key = read_key();
      if (key_pressed()) print_byte_decimal_xy(key, 4, 1);
      while (1) { }
    }
  `;
  const r = compileSource(src);
  const dev = loadCompiled(r, 'dev-board');
  runCycles(dev, 100_000);
  assert.equal(dev.cpu.log.length, 0);
});

test('native XC16 tests still available when staged', { skip: !hasXc16 && 'XC16 not staged' }, () => {
  assert.equal(hasXc16, true);
});

test('bench palette/parts match CEN318 labs and LCD/keypad/buzzer presets work', () => {
  assert.deepEqual(ADDABLE_PART_TYPES, ['led', 'button', 'buzzer', 'pot', 'temp', 'lcd', 'keypad', 'spi_eeprom']);
  for (const t of ['lcd', 'keypad', 'buzzer']) assert.ok(PART_DEFS[t]);
  for (const old of ['switch', 'light', 'i2c_eeprom', 'uart']) assert.ok(!ADDABLE_PART_TYPES.includes(old));
  for (const id of ['lab2', 'lab3', 'lab4', 'lab5', 'lab6', 'lab7', 'lab-board']) {
    const c = getPreset(id);
    assert.ok(c.parts.length > 0, id);
  }
  const lab7 = getPreset('lab7');
  assert.equal(lab7.parts.find((p) => p.type === 'spi_eeprom').csPin, 'RB5');
  const att = getPinAttachments(getPreset('lab6'));
  assert.match(att.RB8.label, /R1/);
  assert.match(att.RA1.label, /C1/);
});

test('virtual LCD module displays CEN318 LCD library output', () => {
  const src = `
    int main(void) {
      init_LCD();
      print_string_xy("CEN318", 1, 0);
      print_byte_decimal_xy(42, 8, 1);
      while (1) { }
    }
  `;
  const r = compileSource(src);
  const dev = loadCompiled(r, 'lab3');
  runCycles(dev, 120_000);
  const lcd = dev.snapshot().lcd;
  assert.equal(lcd.present, true);
  assert.equal(lcd.lines[0].trimEnd(), ' CEN318');
  assert.equal(lcd.lines[1].slice(8, 11), '042');
  assert.equal(dev.cpu.log.length, 0);
});

test('virtual 4x3 keypad part drives the CEN318 keypad stubs', async () => {
  const src = `
    uint8 k;
    int main(void) {
      init_keypad();
      for (;;) {
        if (key_pressed()) { k = read_key(); LATB = (LATB & 0xFF00) | k; }
      }
    }
  `;
  const r = compileSource(src);
  const dev = loadCompiled(r, 'lab6');
  const preset = getPreset('lab6');
  const withKey = (idx) => ({ presetId: 'custom', parts: preset.parts.map((p) => (p.type === 'keypad' ? { ...p, pressed: idx } : p)) });
  dev.setCircuit(withKey(4)); // key 5: row 2, column 2
  runCycles(dev, 30_000);
  assert.equal(dev.cpu.mem[0x2cc >> 1] & 0xff, 5);
  dev.setCircuit(withKey(null));
  runCycles(dev, 20_000);
  dev.setCircuit(withKey(9)); // ESC
  runCycles(dev, 30_000);
  assert.equal(dev.cpu.mem[0x2cc >> 1] & 0xff, 0xfe);
  assert.equal(dev.cpu.log.length, 0);
});

test('virtual LCD + keypad + SPI EEPROM run a Lab 7 style read/write flow', async () => {
  const src = `
    uint8 io(uint8 b) { SPI1BUF = b; while (!SPI1STATbits.SPIRBF) { } return (uint8)SPI1BUF; }
    int main(void) {
      uint8 i, b0, b1, b2;
      init_LCD(); init_keypad();
      SPI1CON1 = 0x007D;
      _RP2R = 7; _RP3R = 8; _SDI1R = 4;
      _ODCB5 = 0; _TRISB5 = 0;
      SPI1STATbits.SPIEN = 1;
      _LATB5 = 0; io(6); _LATB5 = 1;       // WREN
      _LATB5 = 0; io(2); io(0x00); io(0x40); io(0xCC); io(0xAA); io(0x93); _LATB5 = 1; // WRITE
      for (i = 0; i < 2000; i++) { }
      _LATB5 = 0; io(3); io(0x00); io(0x40);
      b0 = io(0); b1 = io(0); b2 = io(0);
      _LATB5 = 1;
      print_byte_hex_xy(b0, 4, 0);
      print_byte_hex_xy(b1, 7, 0);
      print_byte_hex_xy(b2, 10, 0);
      while (1) { }
    }
  `;
  const r = compileSource(src);
  const dev = loadCompiled(r, 'lab7');
  runCycles(dev, 400_000);
  assert.deepEqual([...dev.eepromSPI.mem.slice(0x40, 0x43)], [0xcc, 0xaa, 0x93]);
  assert.match(dev.snapshot().lcd.lines[0], /CC AA 93/);
  assert.equal(dev.cpu.log.length, 0);
});
