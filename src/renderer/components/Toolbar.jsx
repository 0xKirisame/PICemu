import {
  Cpu, Hammer, Play, Pause, StepForward, RotateCcw, Gauge, PanelLeft, PanelLeftClose,
  FolderOpen, Save, LoaderCircle, CircleCheck, CircleAlert, PencilLine,
} from 'lucide-react';

function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '0.00 s';
  if (sec < 60) return `${sec.toFixed(2)} s`;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export default function Toolbar({
  projectName, onProjectName, onBuild, onToggleRun, onStep, onReset, onOpen, onSave,
  running, compiling, speed, onSpeed, snapshot, stale, buildStatus, sidebarOpen, onToggleSidebar,
}) {
  const statusPill = compiling
    ? { cls: 'warn', icon: <LoaderCircle size={11} className="spin" />, text: 'Building' }
    : stale
      ? { cls: 'muted', icon: <PencilLine size={11} />, text: 'Modified' }
      : buildStatus === 'error'
        ? { cls: 'bad', icon: <CircleAlert size={11} />, text: 'Build failed' }
        : buildStatus === 'ok'
          ? { cls: 'good', icon: <CircleCheck size={11} />, text: 'Built' }
          : { cls: 'muted', icon: <PencilLine size={11} />, text: 'Not built' };

  return (
    <header className="toolbar">
      <div className="brand">
        <div className="brand-mark"><Cpu size={17} strokeWidth={2} /></div>
        <div className="brand-text">
          <div className="brand-name">PIC24 Lab</div>
          <div className="brand-sub">PIC24HJ32GP202 / XC16</div>
        </div>
      </div>

      <button className="icon-btn no-drag" title={sidebarOpen ? 'Hide example labs' : 'Show example labs'} onClick={onToggleSidebar}>
        {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
      </button>

      <div className="project-box no-drag">
        <span className="project-tag">main.c</span>
        <input
          className="project-name"
          value={projectName}
          onChange={(e) => onProjectName(e.target.value)}
          spellCheck={false}
          aria-label="Project name"
        />
        <span className={`build-pill ${statusPill.cls}`}>{statusPill.icon}{statusPill.text}</span>
      </div>

      <div className="toolbar-spacer" />

      <div className="run-cluster no-drag">
        <button className="btn btn-ghost" onClick={onOpen} title="Open a C file (⌘O)">
          <FolderOpen size={15} />
        </button>
        <button className="btn btn-ghost" onClick={onSave} title="Save main.c (⌘S)">
          <Save size={15} />
        </button>
        <span className="toolbar-divider" />
        <button className="btn btn-build" onClick={onBuild} disabled={compiling} title="Build (⌘B)">
          {compiling ? <LoaderCircle size={14} className="spin" /> : <Hammer size={14} />}
          <span>Build</span>
        </button>
        <button className={`btn btn-run ${running ? 'is-running' : ''}`} onClick={onToggleRun} disabled={compiling} title={running ? 'Pause (F5)' : 'Run (F5)'}>
          {running ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          <span>{running ? 'Pause' : 'Run'}</span>
        </button>
        <button className="btn btn-ghost" onClick={onStep} disabled={compiling} title="Step instruction (F10)">
          <StepForward size={15} />
        </button>
        <button className="btn btn-ghost" onClick={onReset} title="Reset target (⌘⇧R)">
          <RotateCcw size={14} />
        </button>
      </div>

      <div className="speed-box no-drag" title="Simulation speed relative to real time">
        <Gauge size={14} />
        <select value={speed} onChange={(e) => onSpeed(e.target.value === 'max' ? 'max' : Number(e.target.value))}>
          <option value={0.25}>0.25×</option>
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
          <option value={4}>4×</option>
          <option value="max">Max</option>
        </select>
      </div>

      <div className="run-readout" title="Simulated instruction rate and elapsed device time">
        <span className={`run-led ${running ? 'on' : ''}`} />
        <span className="readout-mips">{(snapshot?.mips ?? 0).toFixed(2)} <em>MIPS</em></span>
        <span className="readout-sep" />
        <span className="readout-time">{fmtTime(snapshot?.seconds ?? 0)}</span>
      </div>
    </header>
  );
}
