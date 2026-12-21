import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCompiler } from '../src/main/compiler.js';
import { PIC24HJ32GP202 } from '../src/renderer/emulator/pic24hj32gp202.js';
import { getPreset } from '../src/renderer/emulator/circuit.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const XC16_DIR = path.join(ROOT, 'vendor', 'xc16');
export const EXAMPLES_DIR = path.join(ROOT, 'examples');
export const hasXc16 = fs.existsSync(path.join(XC16_DIR, 'bin', 'xc16-gcc')) && fs.existsSync(path.join(XC16_DIR, 'support', 'PIC24H', 'gld', 'p24HJ32GP202.gld'));

export function exampleSource(name) {
  return fs.readFileSync(path.join(EXAMPLES_DIR, name), 'utf8');
}

export async function compileSource(source, optLevel = '1') {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pic24lab-test-'));
  const compiler = createCompiler({ xc16Dir: XC16_DIR, workDir });
  const result = await compiler.compile({ code: source, optLevel });
  return { ...result, workDir };
}

export async function buildExample(name, optLevel = '1') {
  return compileSource(exampleSource(name), optLevel);
}

/** Load an XC16 build result into a fresh virtual PIC24HJ32GP202 with a circuit (defaults to the full dev board). */
export function loadDevice(result, circuit = getPreset('dev-board')) {
  const dev = new PIC24HJ32GP202();
  const elf = result.elf;
  for (let i = 0; i < elf.words.length; i++) dev.cpu.setProgWord(i * 2, elf.words[i]);
  dev.cpu.configSpace = new Map([[0xff0000, 0x0f1d], [0xff0002, 0x3006]]);
  for (const [addr, word] of elf.config) dev.cpu.configSpace.set(addr & 0xfffffe, word);
  dev.setCircuit(circuit);
  dev.cpu.cycles = 0;
  dev.reset('power-on');
  return dev;
}

/** Press/release a button or toggle a switch in the device's current circuit, by component label. */
export function setButtonByLabel(dev, label, asserted) {
  const part = dev.circuit.parts.find((p) => (p.type === 'button' || p.type === 'switch') && p.label === label);
  if (!part) throw new Error(`no button/switch ${label} in circuit`);
  const next = {
    ...dev.circuit,
    parts: dev.circuit.parts.map((p) => (p.id === part.id ? { ...p, asserted } : p)),
  };
  dev.setCircuit(next);
  return part;
}

/** Replace or rewrite a part's wiring in the device's current circuit. */
export function updatePart(dev, id, patch) {
  dev.setCircuit({ ...dev.circuit, parts: dev.circuit.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
}

export function removePart(dev, id) {
  dev.setCircuit({ ...dev.circuit, parts: dev.circuit.parts.filter((p) => p.id !== id) });
}

export function runCycles(dev, cycles, chunk = 100000) {
  let done = 0;
  while (done < cycles) {
    const c = Math.min(chunk, cycles - done);
    dev.runCycles(c);
    done += c;
  }
  return done;
}
