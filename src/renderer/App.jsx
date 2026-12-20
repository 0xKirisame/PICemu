import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXAMPLES } from './examples/index.js';
import { PIC24HJ32GP202 } from './emulator/pic24hj32gp202.js';
import { tempToVolts, lightToVolts } from './emulator/pins.js';
import Toolbar from './components/Toolbar.jsx';
import Sidebar from './components/Sidebar.jsx';
import CodeEditor from './components/CodeEditor.jsx';
import ConsolePanel from './components/ConsolePanel.jsx';
import Bench from './components/Bench.jsx';
import Instruments from './components/Instruments.jsx';

const STORAGE_KEY = 'pic24lab.project.v2';

function loadInitialProject() {
  const first = EXAMPLES[0];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p.code === 'string' && p.code.trim().length > 8) {
        return {
          projectName: typeof p.projectName === 'string' && p.projectName ? p.projectName : 'main',
          code: p.code,
          exampleId: p.exampleId ?? null,
          optLevel: ['0', '1', '2', 's'].includes(String(p.optLevel)) ? String(p.optLevel) : '1',
          restored: true,
        };
      }
    }
  } catch { /* ignore corrupt storage */ }
  return { projectName: first.title, code: first.code, exampleId: first.id, optLevel: '1', restored: false };
}

function buildSuccessOutput(info, duration, optLevel) {
  const lines = [];
  if (info.log) lines.push(info.log.trim());
  lines.push(`XC16 v2.10 · -mcpu=24HJ32GP202 -O${optLevel} -g`);
  lines.push(`BUILD OK · ${duration} ms`);
  lines.push(`FLASH ${((info.loadedWords * 3) / 1024).toFixed(1)} KB / 33 KB (${info.loadedWords} instruction words)`);
  const warnings = info.problems.filter((p) => p.severity === 'warning').length;
  if (warnings) lines.push(`${warnings} warning${warnings === 1 ? '' : 's'} — see the Problems tab`);
  return lines.join('\n');
}

function buildFailureOutput(info) {
  const lines = [];
  if (info.log) lines.push(info.log.trim());
  lines.push('Build failed.');
  const errs = info.problems.filter((p) => p.severity === 'error').length;
  if (errs) lines.push(`${errs} error${errs === 1 ? '' : 's'} — open the Problems tab and click an error to jump to the line.`);
  return lines.join('\n');
}

export default function App() {
  const [initial] = useState(loadInitialProject);
  const [project, setProject] = useState({
    projectName: initial.projectName, code: initial.code, exampleId: initial.exampleId, optLevel: initial.optLevel,
  });
  const [breakpoints, setBreakpoints] = useState(() => new Set());
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [jump, setJump] = useState(null);
  const [build, setBuild] = useState(null);
  const [problems, setProblems] = useState([]);
  const [compiling, setCompiling] = useState(false);
  const [stale, setStale] = useState(false);
  const [runState, setRunState] = useState('paused');
  const [breakHit, setBreakHit] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [activeInstrument, setActiveInstrument] = useState(() => {
    const ex = EXAMPLES.find((e) => e.id === initial.exampleId);
    return ex?.instrument || 'serial';
  });
  const [terminalText, setTerminalText] = useState('');
  const [consoleTab, setConsoleTab] = useState('output');
  const [output, setOutput] = useState('');
  const [outputRev, setOutputRev] = useState(0);
  const [deviceLog, setDeviceLog] = useState([]);
  const [scopeSignals, setScopeSignals] = useState(() => {
    const ex = EXAMPLES.find((e) => e.id === initial.exampleId);
    return ex?.scopeSignals || ['OC1', 'OC2', 'U1TX'];
  });
  const [scopeWindow, setScopeWindow] = useState(20);
  const [eepromChip, setEepromChip] = useState(initial.exampleId === 'spi-logger' ? 'spi' : 'i2c');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [resetNonce, setResetNonce] = useState(0);
  const [analogUi, setAnalogUi] = useState({ pot: 1.65, temp: 25, light: 400 });

  const deviceRef = useRef(null);
  if (!deviceRef.current) deviceRef.current = new PIC24HJ32GP202();
  const [snapshot, setSnapshot] = useState(() => deviceRef.current.snapshot());

  const projectRef = useRef(project);
  projectRef.current = project;
  const codeRef = useRef(project.code);
  codeRef.current = project.code;
  const optRef = useRef(project.optLevel);
  optRef.current = project.optLevel;
  const breakpointsRef = useRef(breakpoints);
  breakpointsRef.current = breakpoints;
  const bpAddrsRef = useRef(new Set());
  const buildRef = useRef(null);
  const buildOkRef = useRef(false);
  const staleRef = useRef(false);
  const runStateRef = useRef(runState);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const compileLockRef = useRef(false);
  const compiledCodeRef = useRef(null);

  const setRun = useCallback((s) => { runStateRef.current = s; setRunState(s); }, []);

  const recomputeBpAddrs = useCallback((lines, info) => {
    const set = new Set();
    if (info?.lineToAddr) {
      for (const line of lines) {
        const addr = info.lineToAddr[line];
        if (addr !== undefined) set.add(addr);
      }
    }
    bpAddrsRef.current = set;
  }, []);

  useEffect(() => {
    recomputeBpAddrs(breakpoints, build);
  }, [breakpoints, build, recomputeBpAddrs]);

  const updateSnapshot = useCallback(() => {
    setSnapshot(deviceRef.current.snapshot());
  }, []);

  const updateUi = useCallback(() => {
    const dev = deviceRef.current;
    const tx = dev.uart.takeTx();
    if (tx) setTerminalText((prev) => (prev + tx).slice(-80000));
    const log = [
      ...dev.events.map((e) => ({ level: e.level, text: e.text, cycle: e.cycle })),
      ...dev.cpu.log.map((e) => ({ level: e.kind, text: e.text, cycle: e.cycle })),
    ];
    setDeviceLog(log.slice(-120));
  }, []);

  const appendOutput = useCallback((message) => {
    setOutput((prev) => (prev ? `${prev}\n${message}` : message));
    setOutputRev((r) => r + 1);
  }, []);

  const compileAndLoad = useCallback(async ({ code: overrideCode = null, autoRun = false, clearTerminal = true } = {}) => {
    if (compileLockRef.current) return false;
    compileLockRef.current = true;
    setCompiling(true);
    setRun('paused');
    const code = overrideCode ?? codeRef.current;
    const optLevel = optRef.current;
    let res;
    try {
      if (!window.pic24?.compile) throw new Error('Compiler IPC bridge is unavailable');
      res = await window.pic24.compile({ code, optLevel });
    } catch (err) {
      res = { ok: false, log: `Compiler error: ${err?.message || err}`, problems: [{ file: '', line: 0, col: 0, severity: 'error', message: String(err?.message || err) }] };
    }
    const duration = res.duration ?? 0;

    if (!res.ok) {
      const info = { ok: false, log: res.log || '', problems: res.problems || [], duration, opt: `-O${optLevel}` };
      setBuild(info);
      buildRef.current = info;
      buildOkRef.current = false;
      staleRef.current = false;
      setStale(false);
      setProblems(info.problems);
      setOutput(buildFailureOutput(info));
      setOutputRev((r) => r + 1);
      setConsoleTab(info.problems.length ? 'problems' : 'output');
      compileLockRef.current = false;
      setCompiling(false);
      return false;
    }

    const dev = deviceRef.current, cpu = dev.cpu, elf = res.elf;
    for (let i = 0; i < elf.words.length; i++) cpu.setProgWord(i * 2, elf.words[i]);
    cpu.configSpace = new Map([[0xff0000, 0x0f1d], [0xff0002, 0x3006]]);
    for (const [addr, word] of elf.config) cpu.configSpace.set(addr & 0xfffffe, word);
    cpu.cycles = 0;
    cpu.said.clear();
    dev.events = [];
    dev.eventsRev = 0;
    cpu.log.length = 0;
    dev.reset('power-on');
    dev.waveEvents = [];
    dev.wavesRev = 0;

    const info = {
      ok: true, log: res.log || '', problems: res.problems || [], duration, opt: `-O${optLevel}`,
      symbols: elf.symbols || [], instructions: elf.instructions || [], addrToLine: elf.addrToLine || {},
      lineToAddr: elf.lineToAddr || {}, labels: elf.labels || {}, loadedWords: elf.loadedWords || 0, config: elf.config || [],
    };
    buildRef.current = info;
    buildOkRef.current = true;
    compiledCodeRef.current = code.trim();
    setBuild(info);
    setProblems(info.problems);
    staleRef.current = false;
    setStale(false);
    recomputeBpAddrs(breakpointsRef.current, info);
    setTerminalText('');
    setDeviceLog([]);
    setOutput(buildSuccessOutput({ ...info, loadedWords: elf.loadedWords || 0 }, duration, optLevel));
    setOutputRev((r) => r + 1);
    setConsoleTab('output');
    setSnapshot(dev.snapshot());
    setBreakHit(null);
    compileLockRef.current = false;
    setCompiling(false);
    setRun(autoRun ? 'running' : 'paused');
    return true;
  }, [recomputeBpAddrs, setRun]);

  // Initial build + run (or restored project).
  useEffect(() => {
    compileAndLoad({ code: codeRef.current, autoRun: true, clearTerminal: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist project locally.
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          projectName: project.projectName, code: project.code, exampleId: project.exampleId, optLevel: project.optLevel,
        }));
      } catch { /* storage may be full or disabled */ }
    }, 400);
    return () => clearTimeout(id);
  }, [project]);

  // Real-time execution loop. Uses a timer rather than requestAnimationFrame so the target keeps
  // running in real time even when the window is occluded. backgroundThrottling is disabled in main.
  useEffect(() => {
    if (runState !== 'running') return undefined;
    let timer = 0, last = performance.now(), lastUi = 0, cancelled = false;
    const loop = () => {
      if (cancelled || runStateRef.current !== 'running') return;
      const now = performance.now();
      const dev = deviceRef.current;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const sp = speedRef.current;
      let budget = sp === 'max' ? 650000 : Math.floor(dev.fcy * dt * sp);
      budget = Math.max(1, Math.min(budget, 650000));
      const bp = bpAddrsRef.current;
      let hit = false;
      if (bp && bp.size) {
        let done = 0;
        while (done < budget) {
          if (!dev.cpu.sleeping && bp.has(dev.cpu.pc)) { hit = true; break; }
          done += dev.step();
        }
        dev.recheckPins();
      } else {
        dev.runCycles(budget);
      }
      if (hit) {
        runStateRef.current = 'paused';
        setRunState('paused');
        setBreakHit(dev.cpu.pc);
        updateSnapshot();
        updateUi();
        return;
      }
      if (now - lastUi > 90) {
        lastUi = now;
        updateSnapshot();
        updateUi();
      }
      timer = setTimeout(loop, 16);
    };
    timer = setTimeout(loop, 16);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [runState, updateSnapshot, updateUi]);

  const jumpTo = useCallback((line, col = 1) => {
    if (!line) return;
    setJump({ line, col, nonce: performance.now() });
  }, []);

  const handleSelectExample = useCallback(async (ex) => {
    if (compileLockRef.current) return;
    setRun('paused');
    const newProject = { ...projectRef.current, projectName: ex.title, code: ex.code, exampleId: ex.id };
    codeRef.current = ex.code;
    projectRef.current = newProject;
    setProject(newProject);
    const emptyBp = new Set();
    breakpointsRef.current = emptyBp;
    setBreakpoints(emptyBp);
    setScopeSignals(ex.scopeSignals || ['OC1', 'OC2']);
    setScopeWindow(20);
    setEepromChip(ex.id === 'spi-logger' ? 'spi' : 'i2c');
    setActiveInstrument(ex.instrument || 'serial');
    setJump({ line: 1, col: 1, nonce: performance.now() });
    setCursor({ line: 1, col: 1 });
    await compileAndLoad({ code: ex.code, autoRun: true, clearTerminal: true });
  }, [compileAndLoad, setRun]);

  const handleCodeChange = useCallback((newCode) => {
    if (newCode === codeRef.current) return;
    codeRef.current = newCode;
    setProject((p) => ({ ...p, code: newCode }));
    if (!staleRef.current) { staleRef.current = true; setStale(true); }
  }, []);

  const handleToggleBreakpoint = useCallback((line) => {
    setBreakpoints((prev) => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line); else next.add(line);
      breakpointsRef.current = next;
      recomputeBpAddrs(next, buildRef.current);
      return next;
    });
  }, [recomputeBpAddrs]);

  const handleBuild = useCallback(async () => {
    if (compileLockRef.current) return;
    await compileAndLoad({ code: codeRef.current, autoRun: false, clearTerminal: true });
  }, [compileAndLoad]);

  const handleToggleRun = useCallback(async () => {
    if (runStateRef.current === 'running') { setRun('paused'); return; }
    if (compileLockRef.current) return;
    if (!buildOkRef.current || staleRef.current || !buildRef.current?.ok) {
      await compileAndLoad({ code: codeRef.current, autoRun: true, clearTerminal: true });
      return;
    }
    const dev = deviceRef.current;
    if (bpAddrsRef.current.has(dev.cpu.pc)) { dev.step(); }
    dev.recheckPins();
    updateSnapshot();
    updateUi();
    setBreakHit(null);
    setRun('running');
  }, [compileAndLoad, setRun, updateSnapshot, updateUi]);

  const handleStep = useCallback(async () => {
    if (compileLockRef.current) return;
    setRun('paused');
    if (!buildOkRef.current || staleRef.current || !buildRef.current?.ok) {
      const ok = await compileAndLoad({ code: codeRef.current, autoRun: false, clearTerminal: true });
      if (!ok) return;
    }
    const dev = deviceRef.current;
    if (dev.cpu.sleeping) dev.cpu.wake();
    dev.step();
    dev.recheckPins();
    setBreakHit(null);
    updateSnapshot();
    updateUi();
  }, [compileAndLoad, setRun, updateSnapshot, updateUi]);

  const handleReset = useCallback(() => {
    if (compileLockRef.current) return;
    const dev = deviceRef.current;
    const wasRunning = runStateRef.current === 'running';
    dev.cpu.cycles = 0;
    dev.cpu.said.clear();
    dev.events = [];
    dev.eventsRev = 0;
    dev.cpu.log.length = 0;
    dev.reset('MCLR');
    dev.waveEvents = [];
    dev.uart.clearTx();
    setTerminalText('');
    setDeviceLog([]);
    setBreakHit(null);
    setResetNonce((n) => n + 1);
    updateSnapshot();
    updateUi();
    if (!wasRunning) setRun('paused');
  }, [setRun, updateSnapshot, updateUi]);

  const handleAnalogChange = useCallback((key, value) => {
    setAnalogUi((prev) => ({ ...prev, [key]: value }));
    const dev = deviceRef.current;
    if (key === 'pot') dev.setAnalog(0, value);
    else if (key === 'temp') dev.setAnalog(1, tempToVolts(value));
    else dev.setAnalog(12, lightToVolts(value));
    setSnapshot(dev.snapshot());
  }, []);

  const handleButton = useCallback((index, down) => {
    const dev = deviceRef.current;
    dev.setButton(index, down);
    if (runStateRef.current !== 'running') setSnapshot(dev.snapshot());
  }, []);

  const handleSend = useCallback((text) => {
    const dev = deviceRef.current;
    dev.uart.receiveString(text);
    if (runStateRef.current !== 'running') setSnapshot(dev.snapshot());
  }, []);

  const handleClearTerminal = useCallback(() => {
    setTerminalText('');
    deviceRef.current.uart.clearTx();
  }, []);

  const handleOpen = useCallback(async () => {
    if (compileLockRef.current) return;
    const res = await window.pic24?.openProject?.();
    if (!res?.ok) return;
    setRun('paused');
    const name = (res.name || 'main.c').replace(/\.c$/i, '');
    const newProject = { ...projectRef.current, projectName: name, code: res.code, exampleId: null };
    codeRef.current = res.code;
    projectRef.current = newProject;
    setProject(newProject);
    const emptyBp = new Set();
    breakpointsRef.current = emptyBp;
    setBreakpoints(emptyBp);
    setJump({ line: 1, col: 1, nonce: performance.now() });
    setActiveInstrument('serial');
    await compileAndLoad({ code: res.code, autoRun: true, clearTerminal: true });
  }, [compileAndLoad, setRun]);

  const handleSave = useCallback(async () => {
    const res = await window.pic24?.saveProject?.({ name: projectRef.current.projectName || 'main', code: codeRef.current });
    if (res?.ok) appendOutput(`Saved ${res.path}`);
  }, [appendOutput]);

  const handleOptChange = useCallback((value) => {
    optRef.current = value;
    setProject((p) => ({ ...p, optLevel: value }));
    if (!staleRef.current) { staleRef.current = true; setStale(true); }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'b') { e.preventDefault(); handleBuild(); }
      else if (mod && key === 's') { e.preventDefault(); handleSave(); }
      else if (mod && key === 'o') { e.preventDefault(); handleOpen(); }
      else if (mod && e.shiftKey && key === 'r') { e.preventDefault(); handleReset(); }
      else if (e.key === 'F5') { e.preventDefault(); handleToggleRun(); }
      else if (e.key === 'F10') { e.preventDefault(); handleStep(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleBuild, handleSave, handleOpen, handleReset, handleToggleRun, handleStep]);

  const pcLine = useMemo(() => {
    if (!build?.addrToLine) return null;
    return build.addrToLine[snapshot.pc]?.line ?? null;
  }, [build, snapshot.pc]);

  const quickCommands = useMemo(
    () => (project.exampleId === 'uart-console' ? ['help', 'status', 'on', 'off'] : []),
    [project.exampleId],
  );

  const buildStatus = compiling ? 'building' : build ? (build.ok ? 'ok' : 'error') : 'idle';
  const buildInfo = build ? {
    ok: build.ok, duration: build.duration, opt: build.opt, instructions: build.instructions?.length ?? 0,
    words: build.loadedWords ?? 0,
  } : null;
  const example = EXAMPLES.find((e) => e.id === project.exampleId) || null;

  return (
    <div className="app">
      <Toolbar
        projectName={project.projectName}
        onProjectName={(name) => setProject((p) => ({ ...p, projectName: name }))}
        onBuild={handleBuild}
        onToggleRun={handleToggleRun}
        onStep={handleStep}
        onReset={handleReset}
        onOpen={handleOpen}
        onSave={handleSave}
        running={runState === 'running'}
        compiling={compiling}
        speed={speed}
        onSpeed={setSpeed}
        snapshot={snapshot}
        stale={stale}
        buildStatus={buildStatus}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
      />

      <div className={`workspace ${sidebarOpen ? '' : 'sidebar-closed'}`}>
        {sidebarOpen && (
          <Sidebar examples={EXAMPLES} activeId={project.exampleId} onSelect={handleSelectExample} />
        )}

        <main className="editor-pane">
          <div className="editor-tabs">
            <div className="editor-tab active">
              <span className="c-file-icon">C</span>
              <span>main.c</span>
              {stale && <span className="dirty-dot" title="Source changed since last build" />}
            </div>
            <div className="editor-tabs-info">
              {example && <span className="example-pill">{example.category}</span>}
              {breakHit !== null && <span className="break-pill">Paused at 0x{breakHit.toString(16).toUpperCase().padStart(6, '0')}</span>}
            </div>
            <div className="editor-tabs-right">
              <label className="opt-box" title="XC16 optimization level">
                <span>Opt</span>
                <select value={project.optLevel} onChange={(e) => handleOptChange(e.target.value)}>
                  <option value="0">-O0 debug</option>
                  <option value="1">-O1</option>
                  <option value="2">-O2</option>
                  <option value="s">-Os</option>
                </select>
              </label>
            </div>
          </div>

          {example && (
            <div className="example-banner">
              <div className="example-banner-text">
                <b>{example.title}</b>
                <span>{example.summary}</span>
              </div>
              <div className="example-wiring" title="Bench wiring used by this example">{example.wiring}</div>
            </div>
          )}

          <div className="editor-host">
            <CodeEditor
              value={project.code}
              onChange={handleCodeChange}
              onCursor={setCursor}
              onToggleBreakpoint={handleToggleBreakpoint}
              breakpoints={breakpoints}
              pcLine={pcLine}
              problems={problems}
              jump={jump}
            />
          </div>

          <ConsolePanel
            tab={consoleTab}
            onTab={setConsoleTab}
            output={output}
            outputRev={outputRev}
            problems={problems}
            deviceLog={deviceLog}
            fcy={snapshot.fcy}
            onProblemClick={(p) => { if (p.line) jumpTo(p.line, p.col || 1); }}
            buildInfo={buildInfo}
            compiling={compiling}
          />
        </main>

        <section className="lab-pane">
          <Bench
            snapshot={snapshot}
            analogUi={analogUi}
            onAnalogChange={handleAnalogChange}
            onButton={handleButton}
            resetNonce={resetNonce}
          />
          <Instruments
            active={activeInstrument}
            onActive={setActiveInstrument}
            deviceRef={deviceRef}
            snapshot={snapshot}
            terminalText={terminalText}
            onSend={handleSend}
            onClearTerminal={handleClearTerminal}
            quickCommands={quickCommands}
            scopeSignals={scopeSignals}
            setScopeSignals={setScopeSignals}
            scopeWindow={scopeWindow}
            setScopeWindow={setScopeWindow}
            eepromChip={eepromChip}
            setEepromChip={setEepromChip}
            build={build?.ok ? build : null}
            onJumpToLine={(line) => jumpTo(line, 1)}
          />
        </section>
      </div>

      <footer className="statusbar">
        <div className="status-left">
          <span>Ln {cursor.line}, Col {cursor.col}</span>
          <span className="status-sep" />
          <span>Spaces: 4</span>
          <span className="status-sep" />
          <span>UTF-8</span>
          <span className="status-sep" />
          <span>C · XC16</span>
        </div>
        <div className="status-center">
          {runningLabel(buildStatus, stale, compiling, runState, snapshot.sleeping)}
        </div>
        <div className="status-right">
          <span>{project.projectName}</span>
          <span className="status-sep" />
          <span>PIC24HJ32GP202</span>
          <span className="status-sep" />
          <span>{snapshot.cycles.toLocaleString()} CYCLES</span>
        </div>
      </footer>
    </div>
  );
}

function runningLabel(buildStatus, stale, compiling, runState, sleeping) {
  if (compiling) return 'BUILDING · XC16';
  if (stale) return 'MODIFIED · BUILD OR RUN TO RECOMPILE';
  if (buildStatus === 'error') return 'BUILD FAILED · SEE PROBLEMS';
  if (runState === 'running') return sleeping ? `SLEEP (${sleeping}) · WAITING FOR INTERRUPT` : 'RUNNING · REAL TIME';
  return 'PAUSED · F5 RUN · F10 STEP';
}
