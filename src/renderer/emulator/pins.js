// 28-pin SPDIP pinout of the PIC24HJ32GP202 (DS70289J page 3).
// Only the functions relevant to this device and the virtual lab are listed.

export const PINS = [
  { num: 1, name: 'MCLR', kind: 'control', side: 'L', label: 'MCLR', functions: 'Master Clear (active low)' },
  { num: 2, name: 'RA0', kind: 'io', side: 'L', port: 'A', bit: 0, rp: null, cn: 2, analog: 0, label: 'RA0', functions: 'AN0 / VREF+ / CN2 / RA0' },
  { num: 3, name: 'RA1', kind: 'io', side: 'L', port: 'A', bit: 1, rp: null, cn: 3, analog: 1, label: 'RA1', functions: 'AN1 / VREF- / CN3 / RA1' },
  { num: 4, name: 'RB0', kind: 'io', side: 'L', port: 'B', bit: 0, rp: 0, cn: 4, analog: 2, label: 'RB0', functions: 'PGED1 / AN2 / C2IN- / RP0 / CN4 / RB0' },
  { num: 5, name: 'RB1', kind: 'io', side: 'L', port: 'B', bit: 1, rp: 1, cn: 5, analog: 3, label: 'RB1', functions: 'PGEC1 / AN3 / C2IN+ / RP1 / CN5 / RB1' },
  { num: 6, name: 'RB2', kind: 'io', side: 'L', port: 'B', bit: 2, rp: 2, cn: 6, analog: 4, label: 'RB2', functions: 'AN4 / RP2 / CN6 / RB2' },
  { num: 7, name: 'RB3', kind: 'io', side: 'L', port: 'B', bit: 3, rp: 3, cn: 7, analog: 5, label: 'RB3', functions: 'AN5 / RP3 / CN7 / RB3' },
  { num: 8, name: 'VSS', kind: 'ground', side: 'L', label: 'VSS', functions: 'Ground' },
  { num: 9, name: 'RA2', kind: 'io', side: 'L', port: 'A', bit: 2, rp: null, cn: 30, analog: null, label: 'RA2', functions: 'OSC1 / CLKI / CN30 / RA2' },
  { num: 10, name: 'RA3', kind: 'io', side: 'L', port: 'A', bit: 3, rp: null, cn: 29, analog: null, label: 'RA3', functions: 'OSC2 / CLKO / CN29 / RA3' },
  { num: 11, name: 'RB4', kind: 'io', side: 'L', port: 'B', bit: 4, rp: 4, cn: 1, analog: null, label: 'RB4', functions: 'SOSCI / RP4 / CN1 / RB4' },
  { num: 12, name: 'RA4', kind: 'io', side: 'L', port: 'A', bit: 4, rp: null, cn: 0, analog: null, label: 'RA4', functions: 'SOSCO / T1CK / CN0 / RA4' },
  { num: 13, name: 'VDD', kind: 'power', side: 'L', label: 'VDD', functions: 'Positive supply (3.3 V)' },
  { num: 14, name: 'RB5', kind: 'io', side: 'L', port: 'B', bit: 5, rp: 5, cn: 27, analog: null, label: 'RB5', functions: 'PGED3 / ASDA1 / RP5 / CN27 / RB5' },
  { num: 28, name: 'AVDD', kind: 'power', side: 'R', label: 'AVDD', functions: 'Analog positive supply' },
  { num: 27, name: 'AVSS', kind: 'ground', side: 'R', label: 'AVSS', functions: 'Analog ground' },
  { num: 26, name: 'RB15', kind: 'io', side: 'R', port: 'B', bit: 15, rp: 15, cn: 11, analog: 9, label: 'RB15', functions: 'AN9 / RP15 / CN11 / RB15' },
  { num: 25, name: 'RB14', kind: 'io', side: 'R', port: 'B', bit: 14, rp: 14, cn: 12, analog: 10, label: 'RB14', functions: 'AN10 / RP14 / CN12 / RB14' },
  { num: 24, name: 'RB13', kind: 'io', side: 'R', port: 'B', bit: 13, rp: 13, cn: 13, analog: 11, label: 'RB13', functions: 'AN11 / RP13 / CN13 / RB13' },
  { num: 23, name: 'RB12', kind: 'io', side: 'R', port: 'B', bit: 12, rp: 12, cn: 14, analog: 12, label: 'RB12', functions: 'AN12 / RP12 / CN14 / RB12' },
  { num: 22, name: 'RB11', kind: 'io', side: 'R', port: 'B', bit: 11, rp: 11, cn: 15, analog: null, label: 'RB11', functions: 'PGEC2 / TMS / RP11 / CN15 / RB11' },
  { num: 21, name: 'RB10', kind: 'io', side: 'R', port: 'B', bit: 10, rp: 10, cn: 16, analog: null, label: 'RB10', functions: 'PGED2 / TDI / RP10 / CN16 / RB10' },
  { num: 20, name: 'VCAP', kind: 'control', side: 'R', label: 'VCAP', functions: 'Core regulator filter capacitor (10 µF)' },
  { num: 19, name: 'VSS', kind: 'ground', side: 'R', label: 'VSS', functions: 'Ground' },
  { num: 18, name: 'RB9', kind: 'io', side: 'R', port: 'B', bit: 9, rp: 9, cn: 21, analog: null, label: 'RB9', functions: 'TDO / SDA1 / RP9 / CN21 / RB9' },
  { num: 17, name: 'RB8', kind: 'io', side: 'R', port: 'B', bit: 8, rp: 8, cn: 22, analog: null, label: 'RB8', functions: 'TCK / SCL1 / RP8 / CN22 / RB8' },
  { num: 16, name: 'RB7', kind: 'io', side: 'R', port: 'B', bit: 7, rp: 7, cn: 23, analog: null, label: 'RB7', functions: 'INT0 / RP7 / CN23 / RB7' },
  { num: 15, name: 'RB6', kind: 'io', side: 'R', port: 'B', bit: 6, rp: 6, cn: 24, analog: null, label: 'RB6', functions: 'PGEC3 / ASCL1 / RP6 / CN24 / RB6' },
];

export const IO_PINS = PINS.filter((p) => p.kind === 'io');
export const PIN_BY_KEY = Object.fromEntries(IO_PINS.map((p) => [`R${p.port}${p.bit}`, p]));
export const CN_BY_PORTBIT = Object.fromEntries(IO_PINS.map((p) => [`R${p.port}${p.bit}`, p.cn]));

/** Analog channel -> pin key. AN0, AN1, AN2..AN5, AN9..AN12 on the 28-pin device. */
export const ANALOG_PINS = Object.fromEntries(IO_PINS.filter((p) => p.analog !== null).map((p) => [p.analog, `R${p.port}${p.bit}`]));

export const LAB_LEDS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `RB${i}`);       // D0..D7
export const LAB_BUTTONS = [8, 9, 10, 11].map((i) => `RB${i}`);             // S1..S4 (active low)
export const LAB_ANALOGS = [
  { channel: 0, pin: 'RA0', label: 'Potentiometer', short: 'AN0 / RA0', unit: 'V', min: 0, max: 3.3, step: 0.01, initial: 1.65 },
  { channel: 1, pin: 'RA1', label: 'Temperature (TC1047A)', short: 'AN1 / RA1', unit: '°C', min: -20, max: 80, step: 1, initial: 25 },
  { channel: 12, pin: 'RB12', label: 'Light sensor', short: 'AN12 / RB12', unit: 'lx', min: 0, max: 1000, step: 5, initial: 400 },
];

/** TC1047A transfer function: 10 mV/°C + 500 mV (0 °C = 500 mV, 25 °C = 750 mV). */
export const tempToVolts = (c) => 0.5 + c * 0.01;
export const lightToVolts = (lx) => Math.min(3.3, lx / 1000 * 3.3);
