// Browser-side compiler entry point for the hosted web demo.
// The site ships a small C-subset compiler that emits PIC24 machine code directly,
// so edited C programs run without the native XC16 toolchain.

import { compileC } from './compiler/index.js';

export function isWebDemo() {
  return !window.pic24?.compile;
}

export async function webCompile({ code = '', optLevel = '1' } = {}) {
  return compileC(code, { optLevel });
}
