// Virtual serial EEPROMs on the lab bench.
//  - Microchip 24LC256: 32 Kbyte I2C EEPROM, slave address 1010xxx (0x50-0x57)
//  - Microchip 25LC256: 32 Kbyte SPI EEPROM (READ 0x03, WRITE 0x02, WRDI 0x04, RDSR 0x05, WREN 0x06, WRSR 0x01)

export const EEPROM_SIZE = 32768;

class EepromBase {
  constructor() {
    this.mem = new Uint8Array(EEPROM_SIZE).fill(0xff);
    this.changed = new Set();
    this.reads = 0;
    this.writes = 0;
    this.lastAddress = 0;
  }
  clear() {
    this.mem.fill(0xff);
    this.changed.clear();
    this.reads = 0;
    this.writes = 0;
    this.lastAddress = 0;
  }
  /** Bytes that differ from the erased 0xFF state, for quick UI highlighting. */
  writeAt(addr, value) {
    addr &= EEPROM_SIZE - 1;
    this.mem[addr] = value & 0xff;
    if (value === 0xff) this.changed.delete(addr); else this.changed.add(addr);
    this.lastAddress = addr;
  }
}

export class EEPROM24LC256 extends EepromBase {
  constructor(baseAddress = 0x50) {
    super();
    this.baseAddress = baseAddress;
    this.pointer = 0;
    this.addrStage = 0;
    this.byteCount = 0;
  }
  /** True when the 7-bit slave address matches this chip's A2:A0 address straps (e.g. 0x50). */
  matches(slave7) {
    return slave7 === this.baseAddress;
  }
  /** Start a new I2C message (START or repeated START). Does not reset the memory pointer. */
  begin() {
    this.addrStage = 0;
    this.byteCount = 0;
  }
  /** A data byte written by the I2C master. First two bytes after the address are the 16-bit pointer. */
  writeByte(value) {
    value &= 0xff;
    this.byteCount++;
    if (this.addrStage === 0) { this.pointer = (value << 8) & 0xff00; this.addrStage = 1; }
    else if (this.addrStage === 1) { this.pointer = (this.pointer | value) & 0xffff; this.addrStage = 2; }
    else {
      this.writeAt(this.pointer, value);
      this.pointer = (this.pointer + 1) & 0xffff;
      this.writes++;
    }
  }
  /** A byte read by the I2C master (current address read). */
  readByte() {
    const v = this.mem[this.pointer & 0x7fff];
    this.lastAddress = this.pointer & 0x7fff;
    this.pointer = (this.pointer + 1) & 0xffff;
    this.reads++;
    return v;
  }
}

export class EEPROM25LC256 extends EepromBase {
  constructor() {
    super();
    this.csLow = false;
    this.cmd = null;
    this.stage = 0;
    this.addr = 0;
    this.data = [];
    this.wel = false;
    this.status = 0x00;
    this.transactions = 0;
  }
  /** CS edge (active low). A rising edge completes a WRITE instruction. */
  setCS(low) {
    low = !!low;
    if (low && !this.csLow) this.beginCommand();
    else if (!low && this.csLow) this.endCommand();
    this.csLow = low;
  }
  beginCommand() {
    this.cmd = null;
    this.stage = 0;
    this.addr = 0;
    this.data = [];
  }
  endCommand() {
    if (this.cmd === 0x02) {
      if (this.wel && this.stage === 2) {
        const pageBase = this.addr & ~0x3f;
        let off = this.addr & 0x3f;
        for (const b of this.data) {
          this.writeAt(pageBase + off, b);
          off = (off + 1) & 0x3f;
          this.writes++;
        }
      }
      this.wel = false;
    }
    this.cmd = null;
    this.stage = 0;
    this.data = [];
  }
  /** One SPI byte exchange while CS is low; returns the byte shifted out on MISO. */
  transfer(byte) {
    byte &= 0xff;
    if (!this.csLow) return 0xff;
    if (this.cmd === null) {
      this.cmd = byte;
      this.stage = 0;
      this.transactions++;
      if (this.cmd === 0x06) this.wel = true;
      else if (this.cmd === 0x04) this.wel = false;
      else if (this.cmd === 0x01) this.stage = 1;
      return 0xff;
    }
    switch (this.cmd) {
      case 0x05: return (this.wel ? 0x02 : 0x00) | (this.status & 0x0c); // RDSR: WIP is always 0 here
      case 0x01: this.status = byte & 0x0c; return 0xff;                // WRSR (block protection bits)
      case 0x02: // WRITE
        if (this.stage === 0) { this.addr = (byte << 8) & 0xff00; this.stage = 1; }
        else if (this.stage === 1) { this.addr |= byte; this.stage = 2; }
        else this.data.push(byte);
        return 0xff;
      case 0x03: { // READ
        if (this.stage === 0) { this.addr = (byte << 8) & 0xff00; this.stage = 1; }
        else if (this.stage === 1) { this.addr |= byte; this.stage = 2; }
        else {
          const v = this.mem[this.addr & 0x7fff];
          this.lastAddress = this.addr & 0x7fff;
          this.addr = (this.addr + 1) & 0x7fff;
          this.reads++;
          return v;
        }
        return 0xff;
      }
      default: return 0xff;
    }
  }
}
