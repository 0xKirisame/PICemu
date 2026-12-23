# PIC24 Lab

A native macOS IDE and virtual electronics bench for the **Microchip PIC24HJ32GP202** (28-pin SPDIP, PIC24H core, 32 KB flash, 2 KB RAM). Write real C, compile it with Microchip's XC16 toolchain, load the ELF into an emulated device, then build your own virtual circuit: add peripherals from a parts palette, wire each one to a PIC24 pin on a visual workbench, and run or rewire it live.

![PIC24 Lab](docs/screenshot.png)

## Try it in the browser

**Live web demo:** <https://0xkirisame.github.io/PICemu/>

The whole virtual lab (emulator, circuit workbench, scope, serial monitor, EEPROM viewer, registers and disassembly) runs in the browser on GitHub Pages. A built-in C-subset compiler emits PIC24 machine code directly in the browser, so you can edit and build C right on the site — no XC16 required. It supports the C features used in the PIC24 Lab examples and CEN318 labs: 8/16/32-bit integers, pointers, arrays, functions, control flow (`if`, `for`, `while`, `do`, `switch`), SFR bit names and aliases such as `TRISBbits.TRISB2` / `_TRISB2`, interrupts, `#define`/`#if`, inline `DISI`, `Nop()`, `Sleep()`, `Idle()` and the CEN318 LCD/keypad API (with no-op stubs when the lab library files are not included).

The site is deployed automatically from `main` by `.github/workflows/deploy.yml` using `npm run build:renderer` and GitHub Pages. The desktop app below still uses Microchip's native XC16 toolchain for full C and optimisation support.

## Open the desktop app

The built app is at:

```
release/mac-arm64/PIC24 Lab.app
```

Double-click it in Finder, or run `open "release/mac-arm64/PIC24 Lab.app"`. No terminal is needed once the app is built. The app bundle includes the free XC16 v2.10 toolchain for this Mac (see [XC16 licence](#licences-and-third-party-components)).

> The XC16 compiler is an Intel (x86_64) binary; on Apple Silicon it runs through Rosetta 2 (already present on this Mac).

## What is in the lab

### IDE

- **Editor**: CodeMirror 6 with C syntax highlighting, diagnostics from XC16, line-number breakpoints (`F9` or click a line number), and problem-to-line navigation.
- **Build**: MPLAB XC16 (`xc16-gcc -mcpu=24HJ32GP202 -g -O{0,1,2,s}`, device linker script, XC16 C library), executed in the Electron main process. Build output, warnings, errors, and a device log are shown in the bottom console.
- **Debug controls**: Build (`⌘B`), Run/Pause (`F5`), Step one instruction (`F10`), Reset (`⌘⇧R`). Run is real-time paced against the computed `Fcy`; speed can be 0.25×–4× or Max. The target keeps running while the window is in the background.
- **Disassembly** panel follows `PC` and maps instructions back to `main.c` lines when debug info is available.
- **Registers** panel shows W0–W15, PC, SR flags, interrupt controller, timers, clock tree, UART/SPI/I²C/ADC/PWM state, and PPS mapping.
- **Project files**: Open/Save C files with native dialogs (`⌘O` / `⌘S`); the current project is auto-saved in local storage.

### Circuit workbench (visual parts + wiring)

The right-hand **Circuit** panel is a small Tinkercad-style workbench built around the 28-pin PIC24 package. Nothing is fixed to the chip except the MCU itself: you choose which peripherals are fitted and which pins they use.

- **Parts palette (`ADD PART`)**: the CEN318 lab parts — LED, pushbutton (SW1), buzzer, potentiometer, temperature sensor, 16×2 LCD module, 4×3 matrix keypad and 25LC256 SPI EEPROM. Multiple LEDs/buttons/analog sources are supported; one each of LCD/keypad/EEPROM can be fitted at a time.
- **Wiring**: LEDs/buttons/buzzer/potentiometer/temperature sensor and SPI EEPROM have PIC pin selectors (and polarity for LEDs/buttons). The LCD and keypad use the fixed lab-board wiring (LCD: RS RB5, RW RB6, E RB7, D0–D7 RB8–RB15, backlight RA1; keypad: rows RB8–RB11, columns RA1/RA4/RA2). Wiring applies immediately, even while the firmware is running, and requires no rebuild.
- **Visual patch panel**: the chip shows live pin levels, peripheral functions (PPS outputs/inputs, I²C, analog) and attached part labels. Colored wires run from pin pads on the chip to the fitted part cards; the wires redraw as parts are added, removed, rewired or the window is resized.
- **Interactive parts**: hold a pushbutton with the mouse/touchpad, toggle a slide switch, drag a potentiometer/temperature/light slider. Analog parts map to the ADC channel of the pin you select (only `ANx`-capable pins are offered).
- **Loads and inputs**: LEDs light from the electrical pin level (including inverted active-low wiring) and show brightness for OC1/OC2 PWM outputs. Pushbuttons and slide switches model either active-low (`GND` + pull-up) or active-high (`3V3` + pull-down) wiring and can drive GPIO reads, INT0/1/2, Change Notification, IC and timer inputs.
- **Interactive lab parts**: the LCD shows the characters written by `lcd.c`/the course LCD stubs with backlight state; the keypad has clickable keys mapped to the 4×3 matrix scanned by `keypad.c`; the buzzer shows GPIO/PWM tone state (OC1/OC2); removing the SPI EEPROM really disconnects it (floating MISO) and EEPROM contents stay non-volatile for the session.
- **Circuit templates**: the `CIRCUIT` selector includes `CEN318 Labs` presets for Lab 2–7 and the full CEN318 lab board, plus the original example circuits. Loading a template replaces parts without changing your code; `PIC only` starts bare. Any edit switches the circuit to `Custom circuit`, which is saved with the project in local storage.
- **Local checks**: the workbench warns when two input/output parts share the same pin or two analog parts share an `ANx` input; the chip labels and wires show the current physical connections as you edit.

The workbench is a point-to-point peripheral-to-PIC wiring model, not a full SPICE netlist: each part terminal is wired to a PIC pin (plus an implied supply/ground rail through the active-high/active-low choice). UART, SPI clock/data and OC outputs still reach pins through the firmware's PPS configuration, and I²C pins still follow the `ALTI2C` configuration bit.

### On-chip peripherals available to the circuit

- **GPIO / PPS / CN / external interrupts / input capture**: pins read wired buttons, switches, SPI MISO and the UART bridge RX line; CN pull-ups still work when no part drives a pin. Analog-configured pins (PCFG = 0) disable their digital input buffer, as on the device.
- **UART1 bridge**: terminal attached to the UART1 module; TX/RX framing is clocked at the baud rate from `U1BRG`/`BRGH`, and received bytes are queued at the frame rate. PPS routing is modelled so `U1TX`/`U1RX` appear on the chip pins and as wires to the bridge card.
- **SPI 25LC256**: 32 KB SPI EEPROM; `/CS` is the pin chosen in its card and SCK1OUT/SDO1/SDI1 follow PPS. WREN/WRITE/READ/RDSR/WRSR, 64-byte page wrap, non-volatile across Reset. View bytes in the EEPROM tab.
- **I²C 24LC256**: 32 KB I²C EEPROM at `0x50–0x57` with pointer write, sequential write, repeated-start read, ACK/NACK, non-volatile across Reset. Pin mapping follows the XC16 `ALTI2C` configuration bit: `ALTI2C = ON` → `ASDA1/RB5` + `ASCL1/RB6`; `ALTI2C = OFF` (or erased default) → `SDA1/RB9` + `SCL1/RB8`.
- **Instruments** panel: Serial monitor (shows a "bridge not fitted" state when no UART part is present), Scope (rolling edge-capture logic analyzer with 5/20/50/100 ms windows and up to 6 signals), EEPROM hex viewer/eraser for whichever EEPROM is fitted, Registers, Disassembly.

### Eight built-in example programs

Each example loads both its C source and a matching circuit preset, then builds and runs immediately. You can then rewire or add parts without touching the code.

| # | Program | Shows | Example circuit preset |
|---|---------|-------|------------------------|
| 01 | Blinky + UART | LED chaser on RB0–RB7, 115200 baud UART print | 8 LEDs + UART |
| 02 | INT1 + CN Pushbuttons | S1 on INT1 increments LED counter; S2 on CN21 resets | 8 LEDs + S1, S2 + UART |
| 03 | Timer1 4 Hz Interrupt | Timer1 period interrupt toggles D0 and prints on UART | D0 + UART |
| 04 | Dual PWM 1 kHz | Timer2 drives OC1 (25 %) and ramping OC2; view in Scope | PWM1 (RB13), PWM2 (RB6) + UART |
| 05 | ADC → PWM Dimmer | AN0 pot → 10-bit ADC → PWM duty on OC1/OC2 | Pot RV1 + PWM1, PWM2 + UART |
| 06 | SPI Temperature Logger | AN1 → 25LC256 at 0x0100 → read-back verify | 25LC256 /CS RB12 + T1 + D0 + UART |
| 07 | UART Command Console | RX interrupt, echo, `help`, `on`, `off`, `status` | D0 + UART |
| 08 | I²C EEPROM Boot Logger | 24LC256 boot counter + signature; Reset increments | 24LC256 @ 0x50 + UART |

Example source files live in [`examples/`](examples). Each has a header comment describing the wiring assumed by its preset; selecting the example loads that preset into the workbench.

## Emulated PIC24HJ32GP202 features

References: **PIC24HJ32GP202/204 and PIC24HJ16GP304 Data Sheet DS70289J** and the **16-bit MCU and DSC Programmer's Reference Manual DS70000157**.

- CPU: PIC24H instruction set used by XC16 C code (ALU, multiply/divide, shifts/rotates, bit ops, branches/skips, calls, stack, `REPEAT`, table reads, PSV via `PSVPAG`, `DISI`, `PWRSAV`, `RESET`, `CLRWDT`), with cycle counts, RAW stalls, SPLIM stack checks, address-error and math traps.
- Memory: 11,264 × 24-bit flash words (0x000000–0x0057FE), 2 KB RAM (0x0800–0x0FFF), SFR area 0x0000–0x07FF, configuration space 0xF80000–0xF80016, device ID/rev at 0xFF0000.
- Interrupts: primary and alternate vector tables, 75 implemented vectors / 118 IRQ slots as wired on this device, priorities, nesting and `NSTDIS`, traps, `INT0/1/2` edge polarity, Change Notification, input capture modules IC1/2/7/8 (edge modes, capture buffers).
- Clock: FRC (7.37 MHz), FRCPLL, primary 8 MHz, primary PLL, SOSC, LPRC, `CLKDIV`/`PLLFBD` dividers, OSCCON unlock sequences and clock switching. Default erased configuration runs FRC postscaler at 3.685 MIPS; `FNOSC = FRCPLL` gives 23.03125 MIPS.
- GPIO & PPS: PORTA/PORTB, TRIS/LAT/ODC, CN pull-ups, PPS input registers RPINR0…21 and output registers RPOR0…7, `OSCCON.IOLOCK` write protection with the XC16 unlock sequence. External pin drivers come from the current circuit (buttons/switches with pull-up or pull-down, SPI MISO, UART bridge RX).
- Timers: Timer1, Timer2, Timer3, 1/8/64/256 prescalers, period match interrupts, 32-bit Timer2/3 mode (`T32`), PMD stop bits. Timer values are evaluated lazily so long-running high-frequency timers stay fast.
- Output Compare: OC1/OC2, compare/one-shot/toggle modes and edge-aligned PWM with buffered `OCxRS → OCxR` transfer, real clock-event edges for the Scope.
- UART1: TX/RX at `BRGH` baud rates, 2-deep TX path with `UTXBF`/`TRMT`, `UTXISEL` interrupts, RX queue and `URXDA`/`OERR`, loopback, error interrupt. RX/TX reaching the terminal requires a UART bridge part in the circuit.
- SPI1 master: 8/16-bit, all primary/secondary prescalers, CKP/CKE, `SPITBF`/`SPIRBF`/`SPIROV`, SPI1/SPI1E interrupts, `SDO1`/`SCK1OUT` waveforms. Transfers reach the 25LC256 only when that part is fitted and its selected `/CS` pin is low.
- I²C1 master: START, repeated START, STOP, transmit/receive, ACK/NACK, `TRSTAT`/`TBF`/`RBF`/`ACKSTAT`/`IWCOL`/`I2COV`, MI2C1 interrupt. The 24LC256 model only ACKs when fitted at the selected address (0x50–0x57).
- ADC1: 10/12-bit, single channel (CH0SA), manual or auto-sample (`ASAM`, `SSRC`), result formats, `DONE`/`SAMP`, conversion-complete interrupt, PCFG digital/analog gating.
- System: RCON reset causes, watchdog timer from FWDT configuration or `SWDTEN`, PMD1/PMD2, `IDLE`/`SLEEP` wake on enabled interrupts.

### Known limitations

- Flash erase/write via `NVMCON` is not emulated (table writes stay in the write latches; PSV reads of flash work).
- SPI slave, I²C slave, framed SPI, and external timer clock/capture pins are not modelled; timers run from the internal `Fcy` clock only.
- ADC scan/multi-channel sampling, comparator/fault features, and center-aligned PWM details are simplified. DO/DSP accumulator instructions and JTAG are not emulated.
- The circuit workbench wires each peripheral terminal to a PIC24 pin and an implied rail; it does not simulate arbitrary pin-to-pin nets, resistors/capacitors or transistors. SPI clock/data and OC outputs still require the firmware to configure PPS. Legacy example presets keep working with I²C EEPROM and UART bridge, but those parts are no longer in the CEN318 `ADD PART` palette.
- The instruction core is adapted from [silinx-pic24](https://github.com/pmnmalo/Silinx) (MIT). See [licences](#licences-and-third-party-components).

## Workbench reference

Parts in the `ADD PART` palette and how their terminals behave:

| Part | Wiring options | Electrical/behaviour model |
|---|---|---|
| LED | any I/O pin + `HIGH` or `LOW` | `HIGH`: anode → pin, cathode → GND (lit when the pin is driven high). `LOW`: anode → 3V3, cathode → pin (lit when the pin is driven low). The pin must be an output (`TRIS = 0`) or a peripheral output; an input pin is high-impedance and leaves the LED off. PWM on OC1/OC2 changes brightness. |
| Pushbutton | any I/O pin + `HIGH` or `LOW` | Momentary. `LOW` (default): pin → GND when pressed, pull-up when open — so the pin reads `0` when pressed and `1` when released. `HIGH`: pin → 3V3 when pressed (reads `1`), pull-down when open (reads `0`). |
| Buzzer | any I/O pin (default RB3/RP3) | Shows ON for a driven-high GPIO output, or TONE with frequency/duty when driven by OC1/OC2 PWM (Lab 4). |
| Potentiometer | analog-capable pin (`AN0–AN12`) | Wiper drives that pin's ADC channel, 0–3.3 V slider. |
| Temperature sensor | analog-capable pin | TC1047A: 0.5 V + 10 mV/°C (−20…80 °C). |
| 16×2 LCD module | fixed lab wiring | HD44780-style 16×2 display: RS RB5, RW RB6, E RB7, D0–D7 RB8–RB15, backlight RA1. Busy flag reads clear; writes latch on E falling edge. |
| 4×3 matrix keypad | fixed lab wiring | Rows RB8–RB11 (pulled high) and columns RA1 / RA4 / RA2. Pressing a key grounds its row only while that key's column is driven low, matching the `keypad.c` scan. |
| SPI EEPROM 25LC256 | any I/O pin for `/CS` (Lab 7 uses RB5); SCK/SDO/SDI via SPI1 PPS | Selected while `/CS` is low. WREN/WRITE/READ/RDSR/WRSR, 64-byte page wrap. No ACK/MISO data when not fitted. |

The bench also keeps legacy internal support for the original example circuits (slide switch, light sensor, 24LC256 I²C EEPROM and UART bridge), but they are not offered in the CEN318 `ADD PART` palette.

Analog-capable pins and their ADC channels: `RA0/AN0`, `RA1/AN1`, `RB0/AN2`, `RB1/AN3`, `RB2/AN4`, `RB3/AN5`, `RB15/AN9`, `RB14/AN10`, `RB13/AN11`, `RB12/AN12`.

## Build from source

Requirements: macOS 12+ (Apple Silicon), Node.js 20+, `npm`, and Xcode Command Line Tools (for the icon script if you regenerate it). Rosetta 2 is required on Apple Silicon to run XC16.

```sh
npm install
npm run fetch:xc16        # downloads the official Microchip XC16 2.10 installer and stages vendor/xc16
npm run build:renderer
npm test                  # 19 tests: examples, circuit rewiring/presence tests, EEPROM protocol tests
npm run package           # creates release/mac-arm64/PIC24 Lab.app
open "release/mac-arm64/PIC24 Lab.app"
```

`npm start` runs the app from the repository without packaging. `npm run dev` starts Vite's dev server only.

If you have not staged XC16 yet, the app still opens but reports a clear compiler error; run `npm run fetch:xc16` first.

## Tests

`npm test` uses Node's built-in test runner:

- `tests/examples.test.mjs` builds each example with XC16, loads its circuit/ELF into the emulator, and checks UART output, interrupts, PWM duty, EEPROM contents and non-volatility across Reset.
- `tests/circuit.test.mjs` validates presets and normalisation, analog channel routing, wiring conflict detection, live button rewiring, moving the SPI EEPROM `/CS` away from firmware's chip select, I²C address straps, unplugging/replugging the I²C EEPROM and the UART bridge while running.
- `tests/memories.test.mjs` unit-tests the 24LC256 and 25LC256 protocol models.

Tests that compile C skip cleanly if `vendor/xc16` is not present.

## Project layout

```
examples/                 eight C example programs
src/renderer/
  App.jsx                 application state, build/run loop, breakpoints, IPC use
  components/             Toolbar, Sidebar, CodeEditor, Bench (circuit workbench), Instruments, Scope, EEPROM, Registers, Disassembly, Console
  emulator/
    cpu.js, exec-*.js     PIC24H CPU core (adapted from silinx-pic24)
    device.js             PIC24HJ32GP202 memory map, SFRs, vectors
    interrupts.js         interrupt/trap controller for this device
    pins.js               pinout, pin metadata, analog conversion helpers
    circuit.js            part definitions, wiring/templates/presets, connection + conflict helpers
    pic24hj32gp202.js     device integration, GPIO/PPS/CN/INT/IC, circuit application, wave capture, snapshots
    peripherals/          oscillator/system, timers, output compare, UART, SPI, I2C, ADC, EEPROM models
  examples/index.js       example metadata + raw C imports
src/main/
  main.js                 Electron main process, window, IPC, menus
  compiler.js             XC16 invocation and diagnostic parsing
  elf.js                  ELF32/pic30 loader and objdump line-map parser
  preload.cjs             minimal contextBridge API
scripts/
  fetch-xc16.sh           reproducible staging of the XC16 subset
  make-icon.swift         app icon generator
tests/                    Node test suite
docs/screenshot.png       app screenshot
```

## Licences and third-party components

- **Original code** in this repository (emulator integration, peripheral models, IDE, UI) is MIT-licensed. See [`licenses/`](licenses).
- **silinx-pic24** by Pedro Maló (MIT) is the basis for `src/renderer/emulator/{cpu,decode,exec-*,operands,interrupts}.js`. Its licence is reproduced in [`licenses/silinx-pic24-LICENSE.txt`](licenses/silinx-pic24-LICENSE.txt).
- **IBM Plex Sans / IBM Plex Mono** (SIL Open Font License 1.1) are bundled via `@fontsource` packages.
- **MPLAB XC16 v2.10** is freeware from Microchip Technology Inc., not open source. It is not included in this repository (`.gitignore` excludes `vendor/xc16`). The `fetch-xc16.sh` script downloads the official installer directly from Microchip and stages the files needed to compile for the PIC24HJ32GP202; by using it you accept Microchip's XC16 licence. **Do not redistribute `vendor/xc16` or a built app bundle that contains it** — build the app for your own use, or direct others to run the fetch script themselves. The app's built bundle on this machine contains XC16 under `Contents/Resources/xc16` for local use.
- **Microchip, PIC, MPLAB, XC16** are trademarks of Microchip Technology Inc. This project is an independent educational simulator and is not affiliated with or endorsed by Microchip.
