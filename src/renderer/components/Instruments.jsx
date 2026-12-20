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
  active, onActive, deviceRef, snapshot, terminalText, onSend, onClearTerminal, quickCommands,
  scopeSignals, setScopeSignals, scopeWindow, setScopeWindow, eepromChip, setEepromChip,
  build, onJumpToLine,
}) {
  const s = snapshot;
  let info = '';
  if (active === 'serial') info = `${Math.round(s.uart.baud).toLocaleString()} 8N1 · TX ${s.uart.txCount} · RX ${s.uart.rxCount}`;
  if (active === 'scope') info = `ROLLING · ${scopeWindow} ms`;
  if (active === 'eeprom') info = eepromChip === 'i2c' ? '24LC256 · 32 KB · I²C' : '25LC256 · 32 KB · SPI';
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
          <SerialTerminal text={terminalText} onSend={onSend} onClear={onClearTerminal} quickCommands={quickCommands} />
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
          <EepromPanel deviceRef={deviceRef} chip={eepromChip} onChipChange={setEepromChip} />
        )}
        {active === 'registers' && <RegistersPanel snapshot={snapshot} />}
        {active === 'disasm' && <DisassemblyPanel build={build} snapshot={snapshot} onJumpToLine={onJumpToLine} />}
      </div>
    </section>
  );
}
