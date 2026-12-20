// PIC24HJ32GP202 device constants and memory map.
// Sources: PIC24HJ32GP202/204 and PIC24HJ16GP304 Data Sheet DS70289J (sections 4, 7 and 19) and
// the 16-bit MCU and DSC Programmer's Reference Manual DS70000157.
//
// The CPU core in this folder is adapted from silinx-pic24 (MIT, see licenses/silinx-pic24-LICENSE.txt).

/** User program memory: 0x000000..0x0057FE (11,264 instruction words; 33 Kbytes of flash). */
export const FLASH_END = 0x0057fe;
export const FLASH_WORDS = (FLASH_END >> 1) + 1;
export const ERASED = 0xffffff;

/** Configuration words live at the top of the 24-bit program address space. */
export const CONFIG_BASE = 0xf80000;
export const CONFIG_WORDS = {
  FBS: 0xf80000, FGS: 0xf80004, FOSCSEL: 0xf80006, FOSC: 0xf80008, FWDT: 0xf8000a,
  FPOR: 0xf8000c, FICD: 0xf8000e, FUID0: 0xf80010, FUID1: 0xf80012, FUID2: 0xf80014, FUID3: 0xf80016,
};
export const DEVID_ADDR = 0xff0000;
export const DEVREV_ADDR = 0xff0002;
export const DEVID = 0x0f1d; // PIC24HJ32GP202
export const DEVREV = 0x3006; // silicon revision A6

/** Data memory: SFRs 0x0000..0x07FF, SRAM 0x0800..0x0FFF, unimplemented above. */
export const SFR_END = 0x07ff;
export const RAM_START = 0x0800;
export const RAM_END = 0x0fff;
export const DATA_BYTES = 0x10000; // allocated address space (only 0x0000..0x0FFF is implemented)

/** Core and interrupt-controller SFR addresses (DS70289J tables 4-1 and 4-4). */
export const SFR = {
  WREG0: 0x0000, SPLIM: 0x0020, PCL: 0x002e, PCH: 0x0030, TBLPAG: 0x0032, PSVPAG: 0x0034,
  RCOUNT: 0x0036, SR: 0x0042, CORCON: 0x0044, DISICNT: 0x0052,
  INTCON1: 0x0080, INTCON2: 0x0082, IFS0: 0x0084, IFS1: 0x0086, IFS4: 0x008c,
  IEC0: 0x0094, IEC1: 0x0096, IEC4: 0x009c, IPC0: 0x00a4, INTTREG: 0x00e0,
};

export const IFS_BASE = 0x0084;
export const IEC_BASE = 0x0094;
export const IPC_BASE = 0x00a4;

// SR bits and CORCON bits
export const C = 0x0001, Z = 0x0002, OV = 0x0004, N = 0x0008, RA = 0x0010, DC = 0x0100;
export const IPL_SHIFT = 5, IPL_MASK = 0x00e0;
export const IPL3 = 0x0008, PSV = 0x0004;

// INTCON1 bits
export const NSTDIS = 0x8000, DIV0ERR = 0x0040, MATHERR = 0x0010, ADDRERR = 0x0008, STKERR = 0x0004, OSCFAIL = 0x0002;
// INTCON2 bits (PIC24H has no GIE bit: interrupts are enabled by IECx and priority > CPU IPL)
export const ALTIVT = 0x8000, DISI_BIT = 0x4000;

/** Trap vectors (DS70289J table 7-2). Indices follow TRAP. */
export const TRAPS = [
  { name: 'oscillator failure', vector: 0x000006, altVector: 0x000106, priority: 14, flag: OSCFAIL },
  { name: 'address error', vector: 0x000008, altVector: 0x000108, priority: 13, flag: ADDRERR },
  null,
  { name: 'stack error', vector: 0x00000a, altVector: 0x00010a, priority: 12, flag: STKERR },
  { name: 'math error', vector: 0x00000c, altVector: 0x00010c, priority: 11, flag: MATHERR, flag2: DIV0ERR },
  null,
  null,
];
export const TRAP = { OSCFAIL: 0, ADDRERR: 1, HARD: 2, STKERR: 3, MATHERR: 4, SOFT: 6 };

export const IRQS = 118;
export const IVT_BASE = 0x000014;
export const AIVT_BASE = 0x000114;
export const irqVector = (n, alternate = false) => (alternate ? AIVT_BASE : IVT_BASE) + 2 * n;

/** Interrupt request numbers implemented on this device (DS70289J table 7-1). */
export const IRQ = {
  INT0: 0, IC1: 1, OC1: 2, T1: 3, IC2: 5, OC2: 6, T2: 7, T3: 8,
  SPI1E: 9, SPI1: 10, U1RX: 11, U1TX: 12, AD1: 13, SI2C1: 16, MI2C1: 17,
  CN: 19, INT1: 20, IC7: 22, IC8: 23, INT2: 29, U1E: 65,
};

/** Reset priorities for the implemented IPC registers (DS70289J table 4-4). */
export const IPC_RESET = {
  0: 0x4444, 1: 0x4440, 2: 0x4444, 3: 0x0044, 4: 0x4044, 5: 0x4404, 7: 0x0040, 16: 0x0040,
};
