import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EXAMPLES } from './examples/index.js';
import { PIC24HJ32GP202 } from './emulator/pic24hj32gp202.js';
import { getPreset, normalizeCircuit, createPart, SINGLETON_TYPES } from './emulator/circuit.js';
import { webCompile, isWebDemo } from './web-compiler.js';
import Toolbar from './components/Toolbar.jsx';
import Sidebar from './components/Sidebar.jsx';
import CodeEditor from './components/CodeEditor.jsx';
import ConsolePanel from './components/ConsolePanel.jsx';
import Bench from './components/Bench.jsx';
import Instruments from './components/Instruments.jsx';

const STORAGE_KEY = 'pic24lab.project.v3';
const LEGACY_STORAGE_KEY = 'pic24lab.project.v2';

function loadInitialProject() {
  const first = EXAMPLES[0];
  let p = null;
  for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) { p = JSON.parse(raw); if (p) break; }
    } catch { /* ignore corrupt storage */ }
  }
  if (p && typeof p.code === 'string' && p.code.trim().length > 8) {
    const ex = EXAMPLES.find((e) => e.id === p.exampleId);
    const circuit = normalizeCircuit(p.circuit) || getPreset(ex?.circuitPreset || 'blinky');
    return {
      projectName: typeof p.projectName === 'string' && p.projectName ? p.projectName : 'main',
      code: p.code, exampleId: p.exampleId ?? null,
      optLevel: ['0', '1', '2', 's'].includes(String(p.optLevel)) ? String(p.optLevel) : '1',
      circuit,
    };
  }
  return {
    projectName: first.title, code: first.code, exampleId: first.id, optLevel: '1',
    circuit: getPreset(first.circuitPreset || 'blinky'),
  };
}

function preferredEepromChip(circuit) {
  const hasI2c = circuit.parts.some((p) => p.type === 'i2c_eeprom');
  const hasSpi = circuit.parts.some((p) => p.type === 'spi_eeprom');
  if (hasI2c) return 'i2c';
  if (hasSpi) return 'spi';
  return 'i2c';
}

function buildSuccessOutput(info, duration, optLevel, web = false) {
  const lines = [];
  if (info.log) lines.push(info.log.trim());
  if (!web) {
    lines.push(`XC16 v2.10 · -mcpu=24HJ32GP202 -O${optLevel} -g`);
    lines.push(`-mcpu=24HJ32GP202 -O${optLevel} -g`);
  }
  lines.push(`BUILD OK · ${duration} ms`);
  lines.push(`FLASH ${((info.loadedWords * 3) / 1024).toFixed(1)} KB / 33 KB (${info.loadedWords} instruction words)`);
  const warnings = info.problems.filter((p) => p.severity === 'warning').length;
  if (warnings) lines.push(`${warnings} warning${warnings === 1 ? '' : 's'} — see the Problems tab`);
  return lines.join('\n');
}

function openProjectInBrowser() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.c,.h,text/plain';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) { resolve({ ok: false, canceled: true }); return; }
      resolve({ ok: true, name: file.name, path: file.name, code: await file.text() });
    };
    input.click();
  });
}

function downloadTextFile(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.endsWith('.c') ? name : `${name}.c`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  const [circuit, setCircuit] = useState(initial.circuit);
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
  const [eepromChip, setEepromChip] = useState(() => (
    initial.exampleId === 'spi-logger' ? 'spi' : preferredEepromChip(initial.circuit)
  ));
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const deviceRef = useRef(null);
  if (!deviceRef.current) {
    const dev = new PIC24HJ32GP202();
    dev.setCircuit(initial.circuit);
    deviceRef.current = dev;
  }
  const [snapshot, setSnapshot] = useState(() => deviceRef.current.snapshot());

  const projectRef = useRef(project);
  projectRef.current = project;
  const codeRef = useRef(project.code);
  codeRef.current = project.code;
  const optRef = useRef(project.optLevel);
  optRef.current = project.optLevel;
  const circuitRef = useRef(circuit);
  circuitRef.current = circuit;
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

  const setRun = useCallback((s) => { runStateRef.current = s; setRunState(s); }, []);

  // Replace the circuit, apply it to the emulator immediately, and refresh the snapshot.
  const setCircuitNow = useCallback((nextOrUpdater, { markCustom = false } = {}) => {
    const prev = circuitRef.current;
    const raw = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
    const next = markCustom ? { ...raw, presetId: 'custom' } : raw;
    circuitRef.current = next;
    const dev = deviceRef.current;
    dev.setCircuit(next);
    setCircuit(next);
    setSnapshot(dev.snapshot());
  }, []);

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
    const hasUart = circuitRef.current.parts.some((p) => p.type === 'uart');
    if (hasUart) {
      const tx = dev.uart.takeTx();
      if (tx) setTerminalText((prev) => (prev + tx).slice(-80000));
    } else {
      dev.uart.clearTx();
    }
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
      res = window.pic24?.compile
        ? await window.pic24.compile({ code, optLevel })
        : await webCompile({ code, optLevel });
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
    setBuild(info);
    setProblems(info.problems);
    staleRef.current = false;
    setStale(false);
    recomputeBpAddrs(breakpointsRef.current, info);
    if (clearTerminal) setTerminalText('');
    setDeviceLog([]);
    setOutput(buildSuccessOutput(info, duration, optLevel, isWebDemo()));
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

  // Persist project + circuit locally (momentary button presses are not stored as held).
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const savedCircuit = {
          ...circuit,
          parts: circuit.parts.map((p) => (p.type === 'button' ? { ...p, asserted: false } : p.type === 'keypad' ? { ...p, pressed: null } : p)),
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          projectName: project.projectName, code: project.code, exampleId: project.exampleId,
          optLevel: project.optLevel, circuit: savedCircuit,
        }));
      } catch { /* storage may be full or disabled */ }
    }, 400);
    return () => clearTimeout(id);
  }, [project, circuit]);

  // Keep the EEPROM instrument pointed at a fitted chip.
  useEffect(() => {
    const hasI2c = circuit.parts.some((p) => p.type === 'i2c_eeprom');
    const hasSpi = circuit.parts.some((p) => p.type === 'spi_eeprom');
    if (eepromChip === 'i2c' && !hasI2c && hasSpi) setEepromChip('spi');
    else if (eepromChip === 'spi' && !hasSpi && hasI2c) setEepromChip('i2c');
  }, [circuit, eepromChip]);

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
    const preset = getPreset(ex.circuitPreset || ex.id);
    setCircuitNow(preset);
    const newProject = { ...projectRef.current, projectName: ex.title, code: ex.code, exampleId: ex.id };
    codeRef.current = ex.code;
    projectRef.current = newProject;
    setProject(newProject);
    const emptyBp = new Set();
    breakpointsRef.current = emptyBp;
    setBreakpoints(emptyBp);
    setScopeSignals(ex.scopeSignals || ['OC1', 'OC2']);
    setScopeWindow(20);
    setEepromChip(ex.id === 'spi-logger' ? 'spi' : preferredEepromChip(preset));
    setActiveInstrument(ex.instrument || 'serial');
    setJump({ line: 1, col: 1, nonce: performance.now() });
    setCursor({ line: 1, col: 1 });
    await compileAndLoad({ code: ex.code, autoRun: true, clearTerminal: true });
  }, [compileAndLoad, setCircuitNow, setRun]);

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

  // ---- circuit editing actions (live; no recompilation needed) ----
  const handleAddPart = useCallback((type) => {
    const prev = circuitRef.current;
    const singleton = SINGLETON_TYPES.has(type);
    if (singleton && prev.parts.some((p) => p.type === type)) return; // one of each display/keypad/bridge/memory is supported
    const part = createPart(type, prev);
    if (!part) return;
    setCircuitNow({ presetId: 'custom', parts: [...prev.parts, part] });
  }, [setCircuitNow]);

  const handleRemovePart = useCallback((id) => {
    const prev = circuitRef.current;
    setCircuitNow({ presetId: 'custom', parts: prev.parts.filter((p) => p.id !== id) });
  }, [setCircuitNow]);

  // Wiring / polarity / address changes modify the circuit definition (preset becomes "Custom").
  const handleConfigurePart = useCallback((id, patch) => {
    setCircuitNow((prev) => ({
      presetId: 'custom',
      parts: prev.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }, [setCircuitNow]);

  // Button presses, switch toggles and analog slider moves are live interactions (preset stays intact).
  const handleInteractPart = useCallback((id, patch) => {
    setCircuitNow((prev) => ({
      presetId: prev.presetId,
      parts: prev.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }, [setCircuitNow]);

  const handleLoadPreset = useCallback((presetId) => {
    if (presetId === 'custom') return;
    const preset = getPreset(presetId);
    setCircuitNow(preset);
    setEepromChip(preferredEepromChip(preset));
  }, [setCircuitNow]);

  const handleOpenInstrument = useCallback((tab, chip) => {
    setActiveInstrument(tab);
    if (chip) setEepromChip(chip);
  }, []);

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
    // Release momentary pushbuttons and keypad keys; slide switches keep their physical position.
    const cur = circuitRef.current;
    if (cur.parts.some((p) => (p.type === 'button' && p.asserted) || (p.type === 'keypad' && p.pressed !== null && p.pressed !== undefined))) {
      const next = {
        ...cur,
        parts: cur.parts.map((p) => {
          if (p.type === 'button' && p.asserted) return { ...p, asserted: false };
          if (p.type === 'keypad' && p.pressed !== null && p.pressed !== undefined) return { ...p, pressed: null };
          return p;
        }),
      };
      setCircuitNow(next);
    }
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
    updateSnapshot();
    updateUi();
    if (!wasRunning) setRun('paused');
  }, [setCircuitNow, setRun, updateSnapshot, updateUi]);

  const handleSend = useCallback((text) => {
    const dev = deviceRef.current;
    if (!circuitRef.current.parts.some((p) => p.type === 'uart')) return;
    dev.uart.receiveString(text);
    if (runStateRef.current !== 'running') setSnapshot(dev.snapshot());
  }, []);

  const handleClearTerminal = useCallback(() => {
    setTerminalText('');
    deviceRef.current.uart.clearTx();
  }, []);

  const handleOpen = useCallback(async () => {
    if (compileLockRef.current) return;
    const res = window.pic24?.openProject ? await window.pic24.openProject() : await openProjectInBrowser();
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
    await compileAndLoad({ code: res.code, autoRun: true, clearTerminal: true });
  }, [compileAndLoad, setRun]);

  const handleSave = useCallback(async () => {
    const name = projectRef.current.projectName || 'main';
    if (!window.pic24?.saveProject) {
      const file = `${name.replace(/[^\w .-]+/g, '_').trim() || 'main'}.c`;
      downloadTextFile(file, codeRef.current);
      appendOutput(`Downloaded ${file}`);
      return;
    }
    const res = await window.pic24.saveProject({ name, code: codeRef.current });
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
              {isWebDemo() && <span className="example-pill" title="Built-in C-subset compiler: compiles edited C to PIC24 machine code in your browser. Native XC16 is used by the desktop app.">Web demo · built-in C compiler</span>}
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
              <div className="example-wiring" title="Wiring assumed by this example (loaded into the workbench when you pick it)">{example.wiring}</div>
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
            circuit={circuit}
            onAddPart={handleAddPart}
            onRemovePart={handleRemovePart}
            onConfigurePart={handleConfigurePart}
            onInteractPart={handleInteractPart}
            onLoadPreset={handleLoadPreset}
            onOpenInstrument={handleOpenInstrument}
          />
          <Instruments
            active={activeInstrument}
            onActive={setActiveInstrument}
            deviceRef={deviceRef}
            snapshot={snapshot}
            circuit={circuit}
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
