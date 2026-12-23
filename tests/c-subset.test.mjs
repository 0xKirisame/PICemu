import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compileC } from '../src/renderer/compiler/index.js';
import { PIC24HJ32GP202 } from '../src/renderer/emulator/pic24hj32gp202.js';
import { getPreset } from '../src/renderer/emulator/circuit.js';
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
