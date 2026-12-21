import blinky from '../../../examples/01_blinky_hello.c?raw';
import buttons from '../../../examples/02_buttons_interrupts.c?raw';
import timer1 from '../../../examples/03_timer1.c?raw';
import adcPwm from '../../../examples/04_adc_pwm_dimmer.c?raw';
import uartConsole from '../../../examples/05_uart_console.c?raw';
import i2cLogger from '../../../examples/06_i2c_eeprom_logger.c?raw';
import spiLogger from '../../../examples/07_spi_eeprom_sensor.c?raw';
import pwmScope from '../../../examples/08_pwm_scope.c?raw';

export const EXAMPLES = [
  {
    id: 'blinky',
    circuitPreset: 'blinky',
    title: 'Blinky + UART',
    category: 'Startup',
    summary: 'RB0–RB7 LED chaser; UART output at 115200 baud.',
    wiring: 'D0–D7 = RB0–RB7 · U1TX = RP14 · U1RX = RP15',
    instrument: 'serial',
    scopeSignals: ['U1TX', 'RB0', 'RB1'],
    code: blinky,
  },
  {
    id: 'buttons',
    circuitPreset: 'buttons',
    title: 'INT1 + CN Pushbuttons',
    category: 'GPIO / Interrupts',
    summary: 'S1 on INT1 increments the LED counter; S2 on CN21 resets it.',
    wiring: 'S1 = RB8 (INT1) · S2 = RB9 (CN21) · D0–D7 = RB0–RB7',
    instrument: 'serial',
    scopeSignals: ['RB8', 'RB9', 'RB0', 'RB1'],
    code: buttons,
  },
  {
    id: 'timer1',
    circuitPreset: 'timer1',
    title: 'Timer1 4 Hz Interrupt',
    category: 'Timers / PWM',
    summary: 'Timer1 toggles D0 and reports on UART every 250 ms.',
    wiring: 'D0 = RB0 · U1TX = RP14',
    instrument: 'registers',
    scopeSignals: ['RB0', 'U1TX'],
    code: timer1,
  },
  {
    id: 'pwm-scope',
    circuitPreset: 'pwm-scope',
    title: 'Dual PWM 1 kHz',
    category: 'Timers / PWM',
    summary: 'OC1 fixed 25 %, OC2 ramping. Inspect both in Scope.',
    wiring: 'OC1 = RP13 · OC2 = RP6 · U1TX = RP14',
    instrument: 'scope',
    scopeSignals: ['OC1', 'OC2'],
    code: pwmScope,
  },
  {
    id: 'adc-pwm',
    circuitPreset: 'adc-pwm',
    title: 'ADC → PWM Dimmer',
    category: 'Analog / PWM',
    summary: 'AN0 potentiometer sets duty on OC1 (RP13) and OC2 (RP6).',
    wiring: 'AN0 = RA0 pot · OC1 = RP13 · OC2 = RP6 · U1TX = RP14',
    instrument: 'scope',
    scopeSignals: ['OC1', 'OC2'],
    code: adcPwm,
  },
  {
    id: 'spi-logger',
    circuitPreset: 'spi-logger',
    title: 'SPI Temperature Logger',
    category: 'Analog / PWM',
    summary: 'AN1 sensor → 25LC256 at 0x0100, then read-back verify.',
    wiring: 'CS = RB12 · SCK = RP13 · SDO = RP14 · SDI = RP15 · AN1 = RA1',
    instrument: 'eeprom',
    scopeSignals: ['SCK1OUT', 'SDO1', 'U1TX'],
    code: spiLogger,
  },
  {
    id: 'uart-console',
    circuitPreset: 'uart-console',
    title: 'UART Command Console',
    category: 'Serial / Memory',
    summary: 'RX interrupt, echo, and commands: help, on, off, status.',
    wiring: 'U1TX = RP14 · U1RX = RP15 · D0 = RB0',
    instrument: 'serial',
    scopeSignals: ['U1TX', 'RB0'],
    code: uartConsole,
  },
  {
    id: 'i2c-logger',
    circuitPreset: 'i2c-logger',
    title: 'I²C EEPROM Boot Logger',
    category: 'Serial / Memory',
    summary: '24LC256 at 0x50 stores boot count and signature; Reset increments.',
    wiring: 'ASCL1 = RB6 · ASDA1 = RB5 · 24LC256 @ 0x50',
    instrument: 'eeprom',
    scopeSignals: ['SCL1', 'SDA1', 'U1TX'],
    code: i2cLogger,
  },
];

export const CATEGORIES = [...new Set(EXAMPLES.map((e) => e.category))];
