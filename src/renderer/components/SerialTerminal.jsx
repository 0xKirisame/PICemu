import { useEffect, useRef, useState } from 'react';
import { Send, Trash2, Terminal } from 'lucide-react';

export default function SerialTerminal({ text, onSend, onClear, quickCommands = [], connected = true }) {
  const [input, setInput] = useState('');
  const [ending, setEnding] = useState('\r');
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  const display = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [display]);

  const submit = (value) => {
    if (!value) return;
    onSend(value + ending);
    setInput('');
    inputRef.current?.focus();
  };

  if (!connected) {
    return (
      <div className="serial-panel serial-disconnected">
        <div className="empty-panel">
          <Terminal size={20} />
          <div className="empty-title">UART BRIDGE NOT FITTED</div>
          <div>Add a UART bridge from the ADD PART palette in the workbench to attach this monitor to UART1.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="serial-panel">
      <div className="serial-screen-wrap">
        <div className="serial-screen" ref={scrollRef} onClick={() => inputRef.current?.focus()}>
          {display ? <pre className="serial-text">{display}</pre> : (
            <div className="serial-empty">
              <div className="serial-empty-title">UART1 MONITOR</div>
              <div>No output. Bytes written to <code>U1TXREG</code> appear here; bytes sent below are delivered to <code>U1RX</code>.</div>
            </div>
          )}
        </div>
        <button className="serial-clear" onClick={onClear} title="Clear terminal output">
          <Trash2 size={14} />
        </button>
      </div>
      {quickCommands.length > 0 && (
        <div className="serial-quick">
          <span>Presets:</span>
          {quickCommands.map((cmd) => (
            <button key={cmd} type="button" onClick={() => submit(cmd)}>{cmd}</button>
          ))}
        </div>
      )}
      <form className="serial-input-row" onSubmit={(e) => { e.preventDefault(); submit(input); }}>
        <span className="serial-prompt">U1RX ›</span>
        <input
          ref={inputRef}
          className="serial-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Bytes to U1RX…"
          spellCheck={false}
          autoComplete="off"
        />
        <select className="serial-ending" value={ending} onChange={(e) => setEnding(e.target.value)} title="Line ending appended to each send">
          <option value={'\r'}>CR</option>
          <option value={'\r\n'}>CRLF</option>
          <option value="">none</option>
        </select>
        <button type="submit" className="serial-send"><Send size={13} />Send</button>
      </form>
    </div>
  );
}
