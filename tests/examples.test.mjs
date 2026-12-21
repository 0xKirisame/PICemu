import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExample, loadDevice, runCycles, hasXc16, setButtonByLabel, updatePart, removePart } from './helpers.mjs';
import { tempToVolts } from '../src/renderer/emulator/pins.js';

const opts = { skip: !hasXc16 && 'XC16 toolchain not staged (run npm run fetch:xc16)' };

test('example 01: Blinky & Hello prints over UART and lights LED D0', opts, async () => {
  const r = await buildExample('01_blinky_hello.c');
  assert.equal(r.ok, true, r.log);
  assert.equal(r.problems.filter((p) => p.severity === 'error').length, 0);
  const dev = loadDevice(r);
  assert.ok(Math.abs(dev.fcy - 23_031_250) < 1, 'FRCPLL Fcy');
  runCycles(dev, 2_600_000);
  assert.match(dev.uart.all, /PIC24 Lab ready!/);
  assert.match(dev.uart.all, /chaser step 0/);
  assert.equal(dev.cpu.log.length, 0);
  assert.equal(dev.snapshot().pins.RB0.level, 1, 'LED D0 should be driven high during step 0');
  assert.ok(dev.waveEvents.some((e) => e.key === 'U1TX'), 'U1TX waveform edges captured');
});

test('example 02: S1 (INT1) counts, S2 (CN21) resets, LEDs show binary count', opts, async () => {
  const r = await buildExample('02_buttons_interrupts.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  runCycles(dev, 800_000);
  assert.match(dev.uart.all, /Button counter ready/);
  assert.equal(dev.events.length, 0, 'no PPS lock warnings');

  setButtonByLabel(dev, 'S1', true); runCycles(dev, 400_000);
  assert.equal(dev.snapshot().pins.RB0.level, 1);
  assert.match(dev.uart.all, /INT1! count = 1/);

  setButtonByLabel(dev, 'S1', false); runCycles(dev, 120_000);
  setButtonByLabel(dev, 'S1', true); runCycles(dev, 400_000);
  assert.equal(dev.snapshot().pins.RB0.level, 0);
  assert.equal(dev.snapshot().pins.RB1.level, 1);
  assert.match(dev.uart.all, /INT1! count = 2/);

  setButtonByLabel(dev, 'S1', false); runCycles(dev, 120_000);
  setButtonByLabel(dev, 'S2', true); runCycles(dev, 400_000);
  assert.match(dev.uart.all, /CN21! counter cleared/);
  assert.equal(dev.snapshot().pins.RB1.level, 0);
  setButtonByLabel(dev, 'S2', false);
  assert.equal(dev.cpu.log.length, 0);
});

test('example 03: Timer1 interrupt fires at 4 Hz and toggles LED D0', opts, async () => {
  const r = await buildExample('03_timer1.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  runCycles(dev, 7_000_000);
  assert.match(dev.uart.all, /T1 tick #1/);
  assert.equal(dev.snapshot().pins.RB0.level, 1);
  assert.equal(dev.snapshot().timers.t1.con & 0x8000, 0x8000);
  assert.equal(dev.cpu.log.length, 0);
  // INTTREG latched vector 11 (T1, IRQ 3) at priority 4
  assert.equal(dev.cpu.mem[0x00e0 >> 1], 0x040b);
});

test('example 04: AN0 potentiometer controls PWM duty on OC1 and OC2', opts, async () => {
  const r = await buildExample('04_adc_pwm_dimmer.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  runCycles(dev, 2_500_000);
  let oc = dev.snapshot().oc;
  assert.ok(Math.abs(oc[0].duty - 0.5) < 0.03, `mid-scale duty ${oc[0].duty}`);
  assert.ok(Math.abs(oc[1].duty - 0.5) < 0.03);
  assert.match(dev.uart.all, /ADC = 512/);
  assert.ok(dev.waveEvents.filter((e) => e.key === 'OC1').length > 100);
  assert.ok(dev.waveEvents.filter((e) => e.key === 'OC2').length > 100);

  dev.setAnalog(0, 3.3);
  runCycles(dev, 2_500_000);
  oc = dev.snapshot().oc;
  assert.ok(oc[0].duty > 0.95, `pot at 3.3 V -> ${oc[0].duty}`);
  assert.ok(oc[1].duty < 0.06, `complement -> ${oc[1].duty}`);
  assert.match(dev.uart.all, /duty = 100%/);

  dev.setAnalog(0, 0);
  runCycles(dev, 2_500_000);
  oc = dev.snapshot().oc;
  assert.ok(oc[0].duty < 0.02);
  assert.ok(oc[1].duty > 0.98);
  assert.equal(dev.cpu.log.length, 0);
});

test('example 05: UART console echoes and handles help/on/off/status', opts, async () => {
  const r = await buildExample('05_uart_console.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  runCycles(dev, 300_000);
  assert.match(dev.uart.all, /PIC24 Lab UART console/);

  dev.uart.receiveString('status\r'); runCycles(dev, 700_000);
  assert.match(dev.uart.all, /LEDs = 0x00/);

  dev.uart.receiveString('on\r'); runCycles(dev, 700_000);
  assert.match(dev.uart.all, /LED D0 \(RB0\) is ON/);
  assert.equal(dev.snapshot().pins.RB0.level, 1);

  dev.uart.receiveString('help\r'); runCycles(dev, 700_000);
  assert.match(dev.uart.all, /Commands: help \| on \| off \| status/);

  dev.uart.receiveString('off\r'); runCycles(dev, 700_000);
  assert.match(dev.uart.all, /LED D0 \(RB0\) is OFF/);
  assert.equal(dev.snapshot().pins.RB0.level, 0);
  assert.equal(dev.uart.snapshot().oerr, false);
  assert.equal(dev.cpu.log.length, 0);
});

test('example 06: I2C boot logger writes the 24LC256 and counts boots across reset', opts, async () => {
  const r = await buildExample('06_i2c_eeprom_logger.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  runCycles(dev, 6_500_000);
  assert.match(dev.uart.all, /boot counter = 1  \(0x0001\)/);
  assert.match(dev.uart.all, /signature written at 0x0010: 50 49 43 21/);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0x10, 0x14)], [0x50, 0x49, 0x43, 0x21]);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0, 2)], [0x00, 0x01]);
  assert.ok(dev.eepromI2C.writes > 5 && dev.eepromI2C.reads > 5);
  assert.equal(dev.cpu.log.length, 0);

  // Reset keeps the EEPROM contents (non-volatile) and increments the counter.
  dev.cpu.cycles = 0;
  dev.reset('MCLR');
  runCycles(dev, 6_500_000);
  assert.match(dev.uart.all, /boot counter = 2  \(0x0002\)/);
  assert.match(dev.uart.all, /signature at 0x0010 verified/);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0, 2)], [0x00, 0x02]);
});

test('example 07: SPI temperature logger samples AN1, writes and verifies the 25LC256', opts, async () => {
  const r = await buildExample('07_spi_eeprom_sensor.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  dev.setAnalog(1, tempToVolts(40));
  runCycles(dev, 5_000_000);
  assert.match(dev.uart.all, /temp = 40 C/);
  assert.match(dev.uart.all, /EEPROM\[0x0100\.\.0x0107\] = 01 17 01 17 01 17 01 17/);
  assert.match(dev.uart.all, /verify OK - LED D0 is ON/);
  assert.deepEqual([...dev.eepromSPI.mem.slice(0x100, 0x108)], [1, 0x17, 1, 0x17, 1, 0x17, 1, 0x17]);
  assert.equal(dev.snapshot().pins.RB0.level, 1);
  assert.equal(dev.snapshot().spi.transfers, 23); // WREN 1 + WRITE 11 + READ 11
  assert.equal(dev.cpu.log.length, 0);
});

test('example 08: dual PWM scope produces 1 kHz waveforms with OC1 at 25 %', opts, async () => {
  const r = await buildExample('08_pwm_scope.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r);
  runCycles(dev, 6_000_000);
  const oc = dev.snapshot().oc;
  assert.ok(Math.abs(oc[0].duty - 720 / 2879) < 0.01, `OC1 duty ${oc[0].duty}`);
  assert.equal(oc[1].enabled, true);
  assert.ok(oc[1].duty > 0.1 && oc[1].duty < 0.95);
  assert.ok(dev.waveEvents.filter((e) => e.key === 'OC1').length > 100);
  assert.ok(dev.waveEvents.filter((e) => e.key === 'OC2').length > 100);
  assert.equal(dev.cpu.log.length, 0);
});
