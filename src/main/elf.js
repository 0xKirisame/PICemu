// Minimal ELF32 (little-endian, pic30-elf) reader for XC16 output, plus the objdump listing parser
// used by the debugger (disassembly and source-line mapping).

export const FLASH_END = 0x0057fe;
export const FLASH_WORDS = (FLASH_END >> 1) + 1;

/** Parse an XC16 ELF executable into 24-bit program words, configuration words and symbols. */
export function parseElf(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 52 || buf.readUInt32BE(0) !== 0x7f454c46) throw new Error('Not an ELF file');
  if (buf[4] !== 1 || buf[5] !== 1) throw new Error('Expected a 32-bit little-endian ELF file');
  const phoff = buf.readUInt32LE(28), phentsize = buf.readUInt16LE(42), phnum = buf.readUInt16LE(44);
  const shoff = buf.readUInt32LE(32), shentsize = buf.readUInt16LE(46), shnum = buf.readUInt16LE(48);

  const words = new Array(FLASH_WORDS).fill(0xffffff);
  const config = [];
  let loadedWords = 0;

  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    if (o + 32 > buf.length) break;
    const type = buf.readUInt32LE(o);
    if (type !== 1) continue; // PT_LOAD
    const offset = buf.readUInt32LE(o + 4);
    const vaddr = buf.readUInt32LE(o + 8);
    const paddr = buf.readUInt32LE(o + 12);
    const filesz = buf.readUInt32LE(o + 16);
    if (paddr <= FLASH_END) {
      // The pic30 ELF stores every 24-bit instruction word in 4 bytes (upper byte unused), while
      // program addresses advance by 2 per instruction. VMA/paddr are already CPU addresses.
      for (let k = 0; k + 3 < filesz; k += 4) {
        const addr = paddr + (k >> 1);
        if (addr > FLASH_END) break;
        const word = (buf[offset + k] | (buf[offset + k + 1] << 8) | (buf[offset + k + 2] << 16)) & 0xffffff;
        words[addr >> 1] = word;
        loadedWords++;
      }
    } else if (paddr >= 0xf80000 && paddr < 0xf90000) {
      for (let k = 0; k + 3 < filesz; k += 4) {
        const addr = (paddr + (k >> 1)) & 0xfffffe;
        const word = (buf[offset + k] | (buf[offset + k + 1] << 8) | (buf[offset + k + 2] << 16)) & 0xffffff;
        config.push([addr, word]);
      }
    } else if (paddr >= 0x0800 && paddr <= 0x0fff && filesz > 0) {
      // Anything linked directly into data memory (not normally produced by the XC16 linker, which
      // uses .dinit copied at startup) is returned separately.
      // (Handled as raw bytes by the caller if ever present.)
    }
  }

  // Symbols from .symtab
  const symbols = [];
  if (shoff && shnum) {
    const sections = [];
    for (let i = 0; i < shnum; i++) {
      const o = shoff + i * shentsize;
      if (o + 40 > buf.length) break;
      sections.push({
        nameOff: buf.readUInt32LE(o), type: buf.readUInt32LE(o + 4), flags: buf.readUInt32LE(o + 8),
        addr: buf.readUInt32LE(o + 12), offset: buf.readUInt32LE(o + 16), size: buf.readUInt32LE(o + 20),
        link: buf.readUInt32LE(o + 24), entsize: buf.readUInt32LE(o + 36),
      });
    }
    for (const sec of sections) {
      if (sec.type !== 2) continue; // SHT_SYMTAB
      const str = sections[sec.link];
      if (!str) continue;
      const count = Math.floor(sec.size / Math.max(1, sec.entsize || 16));
      for (let i = 0; i < count; i++) {
        const o = sec.offset + i * (sec.entsize || 16);
        if (o + 16 > buf.length) break;
        const nameOff = buf.readUInt32LE(o), value = buf.readUInt32LE(o + 4), size = buf.readUInt32LE(o + 8);
        const info = buf[o + 12];
        const type = info & 0x0f, bind = info >> 4;
        let end = sec.link >= 0 ? str.offset + nameOff : 0;
        while (end < buf.length && buf[end] !== 0) end++;
        const name = buf.toString('latin1', str.offset + nameOff, end);
        if (!name || name.startsWith('.L') || name.startsWith('$')) continue;
        symbols.push({ name, value, size, type, bind });
      }
    }
  }
  symbols.sort((a, b) => a.value - b.value);

  return { words, config, symbols, loadedWords };
}

/** Parse `xc16-objdump -d -l` output into instructions and a source-line map. */
export function parseObjdump(text) {
  const instructions = [];
  const addrToLine = {};
  const lineToAddr = {};
  const labels = {};
  let currentLine = 0;
  let currentFile = '';
  let pending = null;

  for (const raw of String(text).split(/\r?\n/)) {
    // Symbol label, e.g. `000002ce <_main>:`
    let m = raw.match(/^([0-9a-fA-F]+)\s+<([^>]+)>:\s*$/);
    if (m) {
      labels[parseInt(m[1], 16)] = m[2];
      pending = null;
      continue;
    }
    // Source line marker, e.g. `/path/main.c:12` or `main.c:12`
    m = raw.match(/^(.+\.(?:c|h|s|S|cc|cpp)):(\d+)\s*$/);
    if (m) {
      currentFile = m[1];
      currentLine = parseInt(m[2], 10);
      pending = null;
      continue;
    }
    // Instruction line, e.g. ` 2ce:\tc8 22 ef \tclr.w 0x2c8`
    m = raw.match(/^\s*([0-9a-fA-F]+):\s*\t?\s*((?:[0-9a-fA-F]{2}[ \t]+)+)\s*(.*)$/);
    if (m && /\t/.test(raw)) {
      const addr = parseInt(m[1], 16);
      const bytes = m[2].trim().split(/\s+/);
      const asm = (m[3] || '').trim();
      if (!asm) {
        // Continuation word(s) of a two-word instruction (CALL/GOTO): append bytes to the previous one.
        if (pending) pending.bytes.push(...bytes);
        continue;
      }
      const ins = { addr, bytes, text: asm };
      if (currentLine) {
        ins.line = currentLine;
        ins.file = currentFile;
        const base = currentFile.split('/').pop();
        if (base === 'main.c' || !(ins.addr in addrToLine)) {
          if (!(addr in addrToLine)) addrToLine[addr] = { line: currentLine, file: base };
        }
      }
      instructions.push(ins);
      pending = ins;
      continue;
    }
    // Continuation line without mnemonic (spaces instead of tabs in some objdump builds)
    m = raw.match(/^\s*([0-9a-fA-F]+):\s+((?:[0-9a-fA-F]{2}\s+)+)\s*$/);
    if (m && pending) {
      pending.bytes.push(...m[2].trim().split(/\s+/));
    }
  }

  // Build the line -> address map from main.c first (and only fall back to other files if absent).
  const preferMain = Object.entries(addrToLine).filter(([, v]) => v.file === 'main.c');
  const source = preferMain.length ? preferMain : Object.entries(addrToLine);
  for (const [addr, info] of source) {
    if (!(info.line in lineToAddr) || Number(addr) < lineToAddr[info.line]) lineToAddr[info.line] = Number(addr);
  }
  return { instructions, addrToLine, lineToAddr, labels };
}

/** Readable pseudo-instruction for addresses that objdump skipped (data, empty flash). */
export function wordToHex(word) {
  return (word & 0xffffff).toString(16).toUpperCase().padStart(6, '0');
}
