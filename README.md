# PIC24 Lab

A native macOS IDE and virtual electronics bench for the **Microchip PIC24HJ32GP202** (28-pin SPDIP, PIC24H core, 32 KB flash, 2 KB RAM). Write real C, compile it with Microchip's XC16 toolchain, load the ELF into an emulated device, and interact with a visual target board, UART terminal, logic scope, serial EEPROMs, and register file.

![PIC24 Lab](docs/screenshot.png)

## Open the app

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

### Virtual target board

- **PIC24HJ32GP202**: 28-pin SPDIP with live pin labels (PPS function, analog channel, LED/key name), logic-level markers, and source-level highlighting in the editor.
- **LEDs D0–D7** on `RB0–RB7` (active high; PWM-driven pins show dimming).
- **Keys S1–S4** on `RB8–RB11` (active low, click-and-hold). They can drive `INT1`/`INT2` (PPS inputs) and Change Notification.
- **Analog sources**: potentiometer on `AN0/RA0` (0–3.3 V), TC1047A-style temperature sensor on `AN1/RA1` (−20…80 °C, 0.5 V + 10 mV/°C), light sensor on `AN12/RB12`.
- **UART1 bridge**: a terminal attached to the UART1 module; TX/RX framing is clocked at the baud rate from `U1BRG`/`BRGH`, and received bytes are queued at the frame rate. PPS output/input routing is modelled so `U1TX`/`U1RX` appear on the chip pins.
- **SPI 25LC256**: 32 KB SPI EEPROM with `/CS` wired to `RB12`; WREN/WRITE/READ/RDSR/WRSR, 64-byte page wrap, and non-volatile contents across Reset. View bytes in the EEPROM tab.
- **I²C 24LC256**: 32 KB I²C EEPROM at `0x50–0x57` with pointer write, sequential write, repeated-start read, ACK/NACK, and non-volatile contents. Pin mapping follows the XC16 `ALTI2C` configuration bit: `ALTI2C = ON` → `ASDA1/RB5` + `ASCL1/RB6`; `ALTI2C = OFF` (or erased default) → `SDA1/RB9` + `SCL1/RB8`.
- **Instruments** panel: Serial monitor, Scope (rolling edge-capture logic analyzer with 5/20/50/100 ms windows and up to 6 signals), EEPROM hex viewer/eraser, Registers, Disassembly.

### Eight built-in example programs

| # | Program | Shows |
|---|---------|-------|
| 01 | Blinky + UART | LED chaser on RB0–RB7, 115200 baud UART print |
| 02 | INT1 + CN Pushbuttons | S1 on INT1 increments LED counter; S2 on CN21 resets |
| 03 | Timer1 4 Hz Interrupt | Timer1 period interrupt toggles D0 and prints on UART |
| 04 | Dual PWM 1 kHz | Timer2 drives OC1 (25 %) and ramping OC2; view in Scope |
| 05 | ADC → PWM Dimmer | AN0 pot → 10-bit ADC → PWM duty on OC1/OC2 |
| 06 | SPI Temperature Logger | AN1 → 25LC256 at 0x0100 → read-back verify |
| 07 | UART Command Console | RX interrupt, echo, `help`, `on`, `off`, `status` |
| 08 | I²C EEPROM Boot Logger | 24LC256 boot counter + signature; Reset increments |

Example source files live in [`examples/`](examples). Each has a header comment listing the bench wiring. The same wiring is shown in the app.

## Emulated PIC24HJ32GP202 features

References: **PIC24HJ32GP202/204 and PIC24HJ16GP304 Data Sheet DS70289J** and the **16-bit MCU and DSC Programmer's Reference Manual DS70000157**.

- CPU: PIC24H instruction set used by XC16 C code (ALU, multiply/divide, shifts/rotates, bit ops, branches/skips, calls, stack, `REPEAT`, table reads, PSV via `PSVPAG`, `DISI`, `PWRSAV`, `RESET`, `CLRWDT`), with cycle counts, RAW stalls, SPLIM stack checks, address-error and math traps.
- Memory: 11,264 × 24-bit flash words (0x000000–0x0057FE), 2 KB RAM (0x0800–0x0FFF), SFR area 0x0000–0x07FF, configuration space 0xF80000–0xF80016, device ID/rev at 0xFF0000.
- Interrupts: primary and alternate vector tables, 75 implemented vectors / 118 IRQ slots as wired on this device, priorities, nesting and `NSTDIS`, traps, `INT0/1/2` edge polarity, Change Notification, input capture modules IC1/2/7/8 (edge modes, capture buffers).
- Clock: FRC (7.37 MHz), FRCPLL, primary 8 MHz, primary PLL, SOSC, LPRC, `CLKDIV`/`PLLFBD` dividers, OSCCON unlock sequences and clock switching. Default erased configuration runs FRC postscaler at 3.685 MIPS; `FNOSC = FRCPLL` gives 23.03125 MIPS.
- GPIO & PPS: PORTA/PORTB, TRIS/LAT/ODC, CN pull-ups, PPS input registers RPINR0…21 and output registers RPOR0…7, `OSCCON.IOLOCK` write protection with the XC16 unlock sequence.
- Timers: Timer1, Timer2, Timer3, 1/8/64/256 prescalers, period match interrupts, 32-bit Timer2/3 mode (`T32`), PMD stop bits. Timer values are evaluated lazily so long-running high-frequency timers stay fast.
- Output Compare: OC1/OC2, compare/one-shot/toggle modes and edge-aligned PWM with buffered `OCxRS → OCxR` transfer, real clock-event edges for the Scope.
- UART1: TX/RX at `BRGH` baud rates, 2-deep TX path with `UTXBF`/`TRMT`, `UTXISEL` interrupts, RX queue and `URXDA`/`OERR`, loopback, error interrupt.
- SPI1 master: 8/16-bit, all primary/secondary prescalers, CKP/CKE, `SPITBF`/`SPIRBF`/`SPIROV`, SPI1/SPI1E interrupts, wired to the 25LC256 model with `SDO1`/`SCK1OUT` waveforms.
- I²C1 master: START, repeated START, STOP, transmit/receive, ACK/NACK, `TRSTAT`/`TBF`/`RBF`/`ACKSTAT`/`IWCOL`/`I2COV`, MI2C1 interrupt, wired to the 24LC256 model.
- ADC1: 10/12-bit, single channel (CH0SA), manual or auto-sample (`ASAM`, `SSRC`), result formats, `DONE`/`SAMP`, conversion-complete interrupt, PCFG digital/analog gating.
- System: RCON reset causes, watchdog timer from FWDT configuration or `SWDTEN`, PMD1/PMD2, `IDLE`/`SLEEP` wake on enabled interrupts.

### Known limitations

- Flash erase/write via `NVMCON` is not emulated (table writes stay in the write latches; PSV reads of flash work).
- SPI slave, I²C slave, framed SPI, and external timer clock/capture pins are not modelled; timers run from the internal `Fcy` clock only.
- ADC scan/multi-channel sampling, comparator/fault features, and center-aligned PWM details are simplified. DO/DSP accumulator instructions and JTAG are not emulated.
- The instruction core is adapted from [silinx-pic24](https://github.com/pmnmalo/Silinx) (MIT). See [licences](#licences-and-third-party-components).

## Bench wiring conventions

The virtual board has fixed peripherals plus PPS-driven pins:

| Bench peripheral | Connection |
|---|---|
| LEDs D0–D7 | RB0–RB7, active high |
| Keys S1–S4 | RB8–RB11, active low, 10 kΩ pull-ups |
| UART1 bridge | mapped by code with `RPORx` (U1TX) and `RPINR18` (U1RXR); examples use RP14/RP15 unless pins are in use |
| SPI 25LC256 | `/CS` = RB12; SCK/SDO/SDI via PPS |
| I²C 24LC256 | `ALTI2C = ON` → RB5/RB6; `ALTI2C = OFF` → RB8/RB9 |
| Analog | AN0 pot, AN1 temp, AN12 light |

## Build from source

Requirements: macOS 12+ (Apple Silicon), Node.js 20+, `npm`, and Xcode Command Line Tools (for the icon script if you regenerate it). Rosetta 2 is required on Apple Silicon to run XC16.

```sh
npm install
npm run fetch:xc16        # downloads the official Microchip XC16 2.10 installer and stages vendor/xc16
npm run build:renderer
npm test                  # compiles and runs all 8 examples headlessly + EEPROM protocol tests
npm run package           # creates release/mac-arm64/PIC24 Lab.app
open "release/mac-arm64/PIC24 Lab.app"
```

`npm start` runs the app from the repository without packaging. `npm run dev` starts Vite's dev server only.

If you have not staged XC16 yet, the app still opens but reports a clear compiler error; run `npm run fetch:xc16` first.

## Tests

`npm test` uses Node's built-in test runner. `tests/examples.test.mjs` builds each example with XC16, loads the ELF into the emulator, and checks UART output, interrupts, PWM duty, EEPROM contents and non-volatility across Reset. `tests/memories.test.mjs` unit-tests the 24LC256 and 25LC256 protocol models. The examples test skips cleanly if `vendor/xc16` is not present.

## Project layout

```
examples/                 eight C example programs
src/renderer/
  App.jsx                 application state, build/run loop, breakpoints, IPC use
  components/             Toolbar, Sidebar, CodeEditor, Bench, Instruments, Scope, EEPROM, Registers, Disassembly, Console
  emulator/
    cpu.js, exec-*.js     PIC24H CPU core (adapted from silinx-pic24)
    device.js             PIC24HJ32GP202 memory map, SFRs, vectors
    interrupts.js         interrupt/trap controller for this device
    pins.js               pinout, bench map, analog conversion helpers
    pic24hj32gp202.js     device integration, GPIO/PPS/CN/INT/IC, wave capture, snapshots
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
