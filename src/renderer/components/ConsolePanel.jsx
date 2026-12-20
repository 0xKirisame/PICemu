import { useEffect, useRef } from 'react';
import { CircleAlert, TriangleAlert, Info, CircleCheck, TerminalSquare } from 'lucide-react';

export default function ConsolePanel({ tab, onTab, output, outputRev, problems, deviceLog, fcy, onProblemClick, buildInfo, compiling }) {
  const outRef = useRef(null);
  useEffect(() => {
    if (tab === 'output' && outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight;
  }, [tab, outputRev]);

  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.filter((p) => p.severity === 'warning').length;

  return (
    <div className="console-panel">
      <div className="console-tabs">
        <button type="button" className={tab === 'output' ? 'active' : ''} onClick={() => onTab('output')}>Output</button>
        <button type="button" className={tab === 'problems' ? 'active' : ''} onClick={() => onTab('problems')}>
          Problems {problems.length > 0 && <span className={`tab-count ${errors ? 'bad' : 'warn'}`}>{problems.length}</span>}
        </button>
        <button type="button" className={tab === 'device' ? 'active' : ''} onClick={() => onTab('device')}>
          Device log {deviceLog.length > 0 && <span className="tab-count muted">{deviceLog.length}</span>}
        </button>
        <div className="console-tabs-spacer" />
        {compiling ? <span className="console-meta"><span className="spinner-dot" />compiling…</span>
          : buildInfo?.duration != null ? <span className="console-meta">XC16 · {buildInfo.duration} ms</span> : null}
      </div>
      <div className="console-body" ref={outRef}>
        {tab === 'output' && (
          <div className="console-output">
            {buildInfo?.ok && (
              <div className="build-summary">
                <span className="summary-ok"><CircleCheck size={12} /> BUILD OK</span>
                <span>{buildInfo.opt} · {buildInfo.instructions} instructions · {((buildInfo.words * 3) / 1024).toFixed(1)} KB flash</span>
                {warnings > 0 && <span className="summary-warn"><TriangleAlert size={12} /> {warnings} warning{warnings === 1 ? '' : 's'}</span>}
              </div>
            )}
            {output ? <pre className="console-pre">{output}</pre> : (
              <div className="console-hint"><TerminalSquare size={12} /> Press <b>Build</b> or <b>Run</b> (F5) to compile with XC16.</div>
            )}
          </div>
        )}
        {tab === 'problems' && (
          <div className="problems-list">
            {problems.length === 0 ? (
              <div className="console-hint ok"><CircleCheck size={12} /> No diagnostics.</div>
            ) : problems.map((p, i) => (
              <button type="button" className={`problem-row sev-${p.severity}`} key={i} onClick={() => onProblemClick(p)}>
                {p.severity === 'error' ? <CircleAlert size={13} /> : p.severity === 'warning' ? <TriangleAlert size={13} /> : <Info size={13} />}
                <span className="problem-loc">{p.file || 'linker'}{p.line ? `:${p.line}${p.col ? `:${p.col}` : ''}` : ''}</span>
                <span className="problem-msg">{p.message}</span>
              </button>
            ))}
          </div>
        )}
        {tab === 'device' && (
          <div className="device-log">
            {deviceLog.length === 0 ? (
              <div className="console-hint"><Info size={12} /> No device events. Traps, stack errors and PPS-lock warnings appear here.</div>
            ) : deviceLog.map((e, i) => (
              <div className={`device-row lvl-${e.level || 'info'}`} key={i}>
                <span className="device-time">{(e.cycle / (fcy || 1)).toFixed(4)}s</span>
                <span className="device-lvl">{e.level || 'info'}</span>
                <span>{e.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
