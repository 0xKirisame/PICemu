import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExample, compileSource, loadDevice, runCycles, hasXc16, updatePart, setButtonByLabel, removePart,
} from './helpers.mjs';
import { PIC24HJ32GP202 } from '../src/renderer/emulator/pic24hj32gp202.js';
import {
  PRESETS, getPreset, createPart, normalizeCircuit, getPinAttachments, getConnections, getCircuitWarnings,
  ANALOG_TYPES, PART_DEFS,
} from '../src/renderer/emulator/circuit.js';
import { tempToVolts, lightToVolts } from '../src/renderer/emulator/pins.js';

const opts = { skip: !hasXc16 && 'XC16 toolchain not staged (run npm run fetch:xc16)' };

test('circuit templates are valid and normalise cleanly', () => {
  assert.ok(PRESETS.length >= 10);
  for (const p of PRESETS) {
    const circuit = normalizeCircuit(getPreset(p.id));
    assert.equal(circuit.presetId, p.id);
    assert.equal(circuit.parts.length, p.parts.length);
    for (const part of circuit.parts) {
      assert.ok(PART_DEFS[part.type], `known type ${part.type}`);
      if (part.type === 'button') assert.equal(part.asserted, false);
    }
  }
  // A restored circuit with a bad pin / missing fields gets safe defaults.
  const fixed = normalizeCircuit({ presetId: 'custom', parts: [{ id: 'x', type: 'led', pin: 'NOPE', label: 'D9' }, { type: 'nonsense' }] });
  assert.equal(fixed.parts.length, 1);
  assert.match(fixed.parts[0].pin, /^R[AB]\d+$/);
  // createPart allocates unique labels/ids/pins.
  let c = getPreset('empty');
  const a = createPart('led', c); c = { ...c, parts: [...c.parts, a] };
  const b = createPart('led', c);
  assert.equal(a.label, 'D0'); assert.equal(b.label, 'D1'); assert.notEqual(a.id, b.id); assert.notEqual(a.pin, b.pin);
  const pot = createPart('pot', getPreset('empty'));
  assert.ok(ANALOG_TYPES.has(pot.type));
});

test('circuit helpers report connections, attachments and wiring conflicts', () => {
  const circuit = getPreset('adc-pwm');
  const att = getPinAttachments(circuit);
  assert.equal(att.RA0.label, 'RV1');
  assert.equal(att.RA0.analog, true);
  const conns = getConnections(circuit, { sclPin: 'RB6', sdaPin: 'RB5' });
  assert.ok(conns.some((c) => c.pin === 'RA0' && c.tone === 'analog'));
  assert.ok(conns.some((c) => c.pin === 'RB13' && c.tone === 'led'));
  assert.ok(conns.some((c) => c.pin === 'RB6' && c.tone === 'led'));

  const bad = {
    presetId: 'custom',
    parts: [
      { id: 'a', type: 'pot', label: 'RV1', pin: 'RA0', value: 1 },
      { id: 'b', type: 'temp', label: 'T1', pin: 'RA0', value: 20 },
      { id: 'c', type: 'button', label: 'S1', pin: 'RB8', activeLow: true, asserted: false },
      { id: 'd', type: 'spi_eeprom', label: 'U2', csPin: 'RB8' },
    ],
  };
  const warnings = getCircuitWarnings(bad);
  assert.ok(warnings.some((w) => w.includes('RA0') && w.includes('RV1') && w.includes('T1')));
  assert.ok(warnings.some((w) => w.includes('RB8') && w.includes('S1') && w.includes('U2')));
});

test('analog sources are routed to the ANx channel of the wired pin', () => {
  const dev = new PIC24HJ32GP202();
  dev.setCircuit({
    presetId: 'custom',
    parts: [
      { id: 'p', type: 'pot', label: 'RV1', pin: 'RB3', value: 2.5 },       // RB3 = AN5
      { id: 't', type: 'temp', label: 'T1', pin: 'RA1', value: 40 },     // RA1 = AN1
      { id: 'l', type: 'light', label: 'LDR1', pin: 'RB14', value: 500 }, // RB14 = AN10
    ],
  });
  assert.ok(Math.abs(dev.analog[5] - 2.5) < 1e-9);
  assert.ok(Math.abs(dev.analog[1] - tempToVolts(40)) < 1e-9);
  assert.ok(Math.abs(dev.analog[10] - lightToVolts(500)) < 1e-9);
  // Move the potentiometer to RA0 (AN0): AN5 returns to 0 V and AN0 gets the wiper voltage.
  dev.setCircuit({
    presetId: 'custom',
    parts: [
      { id: 'p', type: 'pot', label: 'RV1', pin: 'RA0', value: 1.1 },
      { id: 't', type: 'temp', label: 'T1', pin: 'RA1', value: 40 },
    ],
  });
  assert.ok(Math.abs(dev.analog[0] - 1.1) < 1e-9);
  assert.equal(dev.analog[5], 0);
  assert.equal(dev.analog[10], 0);
  assert.equal(dev.analog[12], 0);
});

test('rewiring a button input changes what the firmware reads (RB12 -> RB0 copy)', opts, async () => {
  const src = `
#include <xc.h>
#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
int main(void) {
    AD1PCFGL = 0x1E3F;             /* all digital */
    TRISBbits.TRISB0 = 0;
    for (;;) { LATBbits.LATB0 = PORTBbits.RB12; }
}`;
  const r = await compileSource(src, '1');
  assert.equal(r.ok, true, r.log);
  const circuit = (activeLow) => ({
    presetId: 'custom',
    parts: [{ id: 'btn-1', type: 'button', label: 'S1', pin: 'RB12', activeLow, asserted: false }],
  });

  // Active-low wiring (pull-up): released = high, pressed = low.
  const dev = loadDevice(r, circuit(true));
  runCycles(dev, 20_000);
  assert.equal(dev.snapshot().pins.RB0.level, 1, 'released active-low button -> pull-up high -> RB0 high');
  setButtonByLabel(dev, 'S1', true);
  runCycles(dev, 20_000);
  assert.equal(dev.snapshot().pins.RB0.level, 0, 'pressed active-low button pulls RB12 low -> RB0 low');
  setButtonByLabel(dev, 'S1', false);
  runCycles(dev, 20_000);
  assert.equal(dev.snapshot().pins.RB0.level, 1);

  // Active-high wiring (pull-down): released = low, pressed = high.
  const dev2 = loadDevice(r, circuit(false));
  runCycles(dev2, 20_000);
  assert.equal(dev2.snapshot().pins.RB0.level, 0, 'released active-high button -> pull-down low -> RB0 low');
  setButtonByLabel(dev2, 'S1', true);
  runCycles(dev2, 20_000);
  assert.equal(dev2.snapshot().pins.RB0.level, 1, 'pressed active-high button drives RB12 high -> RB0 high');

  // Removing the only external driver leaves RB12 low (no pull-up configured in firmware).
  removePart(dev2, 'btn-1');
  runCycles(dev2, 20_000);
  assert.equal(dev2.snapshot().pins.RB0.level, 0);
});

test('moving SPI EEPROM /CS away from the firmware chip-select pin makes verify fail', opts, async () => {
  const r = await buildExample('07_spi_eeprom_sensor.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r, getPreset('spi-logger'));
  updatePart(dev, 'spi-1', { csPin: 'RB5' }); // firmware toggles RB12 as /CS
  runCycles(dev, 5_000_000);
  assert.match(dev.uart.all, /verify FAILED/);
  assert.equal(dev.eepromSPI.writes, 0);
  assert.equal(dev.eepromSPI.mem[0x100], 0xff);
  assert.equal(dev.snapshot().peripherals.spiCsPin, 'RB5');
});

test('removing / adding the I2C EEPROM takes effect live and its memory is non-volatile', opts, async () => {
  const r = await buildExample('06_i2c_eeprom_logger.c');
  assert.equal(r.ok, true, r.log);
  const withEeprom = getPreset('i2c-logger');

  // Start with the EEPROM unplugged: writes are NACKed, memory is untouched, read-back is 0xFFFF.
  const without = { presetId: 'custom', parts: withEeprom.parts.filter((p) => p.type !== 'i2c_eeprom') };
  const dev = loadDevice(r, without);
  runCycles(dev, 6_500_000);
  assert.equal(dev.eepromI2C.writes, 0);
  assert.equal(dev.eepromI2C.mem[0], 0xff);
  assert.match(dev.uart.all, /boot counter = 65535/);
  assert.equal(dev.snapshot().peripherals.i2cEeprom, false);

  // Plug it back in live, then reset and run: the firmware now talks to a 24LC256 at 0x50.
  dev.setCircuit(withEeprom);
  assert.equal(dev.snapshot().peripherals.i2cEeprom, true);
  dev.cpu.cycles = 0;
  dev.reset('MCLR');
  runCycles(dev, 6_500_000);
  assert.match(dev.uart.all, /boot counter = 1  \(0x0001\)/);
  assert.ok(dev.eepromI2C.writes > 3);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0, 2)], [0x00, 0x01]);
  assert.deepEqual([...dev.eepromI2C.mem.slice(0x10, 0x14)], [0x50, 0x49, 0x43, 0x21]);
});

test('I2C EEPROM address straps matter: a chip at 0x53 does not answer firmware using 0x50', opts, async () => {
  const r = await buildExample('06_i2c_eeprom_logger.c');
  assert.equal(r.ok, true, r.log);
  const dev = loadDevice(r, getPreset('i2c-logger'));
  updatePart(dev, 'i2c-1', { address: 0x53 });
  assert.equal(dev.snapshot().peripherals.i2cAddress, 0x53);
  runCycles(dev, 6_500_000);
  assert.equal(dev.eepromI2C.writes, 0);
  assert.equal(dev.eepromI2C.mem[0], 0xff);
  assert.match(dev.uart.all, /boot counter = 65535/);
});

test('UART bridge can be unplugged and plugged back in live', opts, async () => {
  const r = await buildExample('05_uart_console.c');
  assert.equal(r.ok, true, r.log);
  const full = getPreset('uart-console');
  const noBridge = { presetId: 'custom', parts: full.parts.filter((p) => p.type !== 'uart') };
  const dev = loadDevice(r, noBridge);
  runCycles(dev, 300_000);
  assert.equal(dev.uart.receiveString('status\r'), 0, 'no bridge -> RX bytes are not delivered');
  assert.equal(dev.snapshot().peripherals.uartBridge, false);

  dev.setCircuit(full);
  assert.equal(dev.snapshot().peripherals.uartBridge, true);
  runCycles(dev, 60_000);
  assert.equal(dev.uart.receiveString('status\r'), 7);
  runCycles(dev, 700_000);
  assert.match(dev.uart.all.slice(-200), /LEDs = 0x00/);
});
