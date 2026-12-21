import test from 'node:test';
import assert from 'node:assert/strict';
import { EEPROM24LC256, EEPROM25LC256 } from '../src/renderer/emulator/peripherals/memories.js';

test('24LC256 I2C protocol: pointer write, sequential write, current-address read', () => {
  const ee = new EEPROM24LC256(0x50);
  assert.equal(ee.matches(0x50), true);
  assert.equal(ee.matches(0x57), false); // one chip, one strapped address
  assert.equal(ee.matches(0x4f), false);
  const ee53 = new EEPROM24LC256(0x53);
  assert.equal(ee53.matches(0x53), true);
  assert.equal(ee53.matches(0x50), false);
  ee.begin();
  ee.writeByte(0x01); ee.writeByte(0x00);        // pointer = 0x0100
  ee.writeByte(0xde); ee.writeByte(0xad);        // two data bytes
  assert.equal(ee.mem[0x0100], 0xde);
  assert.equal(ee.mem[0x0101], 0xad);
  assert.equal(ee.writes, 2);
  assert.equal(ee.pointer, 0x0102);
  // Current-address read continues at 0x0102 (erased); a dummy write sets the pointer back.
  assert.equal(ee.mem[0x0102], 0xff);
  ee.begin();
  ee.writeByte(0x01); ee.writeByte(0x00);
  assert.equal(ee.pointer, 0x0100);
  ee.begin();
  assert.equal(ee.readByte(), 0xde);
  assert.equal(ee.readByte(), 0xad);
  assert.equal(ee.reads, 2);
  assert.equal(ee.addrStage, 0);
});

test('25LC256 SPI protocol: WREN + WRITE commits on CS rising, READ streams bytes', () => {
  const ee = new EEPROM25LC256();
  ee.setCS(true);
  assert.equal(ee.transfer(0x06), 0xff);          // WREN
  ee.setCS(false);
  assert.equal(ee.wel, true);

  ee.setCS(true);
  ee.transfer(0x02);                              // WRITE
  ee.transfer(0x02); ee.transfer(0x00);           // address 0x0200
  ee.transfer(0x11); ee.transfer(0x22); ee.transfer(0x33);
  assert.equal(ee.mem[0x0200], 0xff);             // not committed before CS rises
  ee.setCS(false);
  assert.deepEqual([...ee.mem.slice(0x0200, 0x0203)], [0x11, 0x22, 0x33]);
  assert.equal(ee.wel, false);                    // WREN cleared after write

  ee.setCS(true);
  assert.equal(ee.transfer(0x03), 0xff);          // READ
  assert.equal(ee.transfer(0x02), 0xff);
  assert.equal(ee.transfer(0x00), 0xff);
  assert.equal(ee.transfer(0x00), 0x11);
  assert.equal(ee.transfer(0x00), 0x22);
  assert.equal(ee.transfer(0x00), 0x33);
  ee.setCS(false);
  assert.equal(ee.reads, 3);
});

test('25LC256 WRITE is ignored without WREN and respects 64-byte page wrap', () => {
  const ee = new EEPROM25LC256();
  ee.setCS(true); ee.transfer(0x02); ee.transfer(0x00); ee.transfer(0x00); ee.transfer(0x99); ee.setCS(false);
  assert.equal(ee.mem[0], 0xff);

  ee.setCS(true); ee.transfer(0x06); ee.setCS(false);
  ee.setCS(true);
  ee.transfer(0x02); ee.transfer(0x00); ee.transfer(0x3f);
  ee.transfer(0xa1); ee.transfer(0xa2); ee.transfer(0xa3);
  ee.setCS(false);
  assert.equal(ee.mem[0x3f], 0xa1);
  assert.equal(ee.mem[0x00], 0xa2); // wrapped to the start of the 64-byte page (0x00..0x3F)
  assert.equal(ee.mem[0x01], 0xa3);
  assert.equal(ee.mem[0x40], 0xff);
});
