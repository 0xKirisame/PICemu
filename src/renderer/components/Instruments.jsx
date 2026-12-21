import { Terminal, Activity, HardDrive, Cpu, Binary } from 'lucide-react';
import SerialTerminal from './SerialTerminal.jsx';
import Scope from './Scope.jsx';
import EepromPanel from './EepromPanel.jsx';
import RegistersPanel from './RegistersPanel.jsx';
import DisassemblyPanel from './DisassemblyPanel.jsx';

const TABS = [
  { id: 'serial', label: 'Serial', icon: Terminal },
  { id: 'scope', label: 'Scope', icon: Activity },
  { id: 'eeprom', label: 'EEPROM', icon: HardDrive },
  { id: 'registers', label: 'Registers', icon: Cpu },
  { id: 'disasm', label: 'Disassembly', icon: Binary },
];

export default function Instruments({
  active, onActive, deviceRef, snapshot, circuit, terminalText, onSend, onClearTerminal, quickCommands,
  scopeSignals, setScopeSignals, scopeWindow, setScopeWindow, eepromChip, setEepromChip,
  build, onJumpToLine,
}) {
  const s = snapshot;
  const parts = circuit?.parts || [];
  const present = {
    uart: parts.some((p) => p.type === 'uart'),
    spi: parts.some((p) => p.type === 'spi_eeprom'),
    i2c: parts.some((p) => p.type === 'i2c_eeprom'),
  };
  let info = '';
  if (active === 'serial') info = present.uart ? `${Math.round(s.uart.baud).toLocaleString()} 8N1 · TX ${s.uart.txCount} · RX ${s.uart.rxCount}` : 'NO BRIDGE';
  if (active === 'scope') info = `ROLLING · ${scopeWindow} ms`;
  if (active === 'eeprom') {
    if (eepromChip === 'i2c') info = present.i2c ? `24LC256 @ 0x${(s.peripherals?.i2cAddress ?? 0x50).toString(16).toUpperCase()} · I²C` : 'I²C EEPROM NOT FITTED';
    else info = present.spi ? '25LC256 · 32 KB · SPI' : 'SPI EEPROM NOT FITTED';
  }
  if (active === 'registers') info = 'LIVE';
  if (active === 'disasm') info = build?.instructions ? `${build.instructions.length} INSNS` : 'NO PROGRAM';

  return (
    <section className="instrument-card">
      <div className="instrument-head">
        <div className="instrument-tabs">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className={`instrument-tab ${active === id ? 'active' : ''}`} onClick={() => onActive(id)}>
              <Icon size={14} /><span>{label}</span>
            </button>
          ))}
        </div>
        <div className="instrument-info">{info}</div>
      </div>
      <div className="instrument-body">
        {active === 'serial' && (
          <SerialTerminal text={terminalText} onSend={onSend} onClear={onClearTerminal} quickCommands={quickCommands} connected={present.uart} />
        )}
        {active === 'scope' && (
          <Scope
            deviceRef={deviceRef}
            signals={scopeSignals}
            onSignalsChange={setScopeSignals}
            windowMs={scopeWindow}
            onWindowMs={setScopeWindow}
            sampleMode
          />
        )}
        {active === 'eeprom' && (
          <EepromPanel
            deviceRef={deviceRef}
            chip={eepromChip}
            onChipChange={setEepromChip}
            present={{ i2c: present.i2c, spi: present.spi }}
            info={{
              i2cAddr: s.peripherals?.i2cAddress ?? 0x50,
              sclPin: s.i2c.sclPin, sdaPin: s.i2c.sdaPin,
              spiCsPin: s.peripherals?.spiCsPin || s.spi.csPin,
            }}
          />
        )}
        {active === 'registers' && <RegistersPanel snapshot={snapshot} />}
        {active === 'disasm' && <DisassemblyPanel build={build} snapshot={snapshot} onJumpToLine={onJumpToLine} />}
      </div>
    </section>
  );
}
