import { useEffect, useRef } from 'react';
import { Activity } from 'lucide-react';

export const SCOPE_SIGNALS = ['OC1', 'OC2', 'U1TX', 'SCK1OUT', 'SDO1', 'SCL1', 'SDA1', 'RB0', 'RB1', 'RB6', 'RB7', 'RB8', 'RB9', 'RB13'];
export const SIGNAL_COLORS = {
  OC1: '#d6a13f', OC2: '#6ba8cf', U1TX: '#6fb58a', SCK1OUT: '#c9a45a', SDO1: '#8aa7c4',
  SCL1: '#5faebc', SDA1: '#c97b77', RB0: '#c98d6c', RB1: '#c9b06a', RB6: '#a48cc0',
  RB7: '#7fae86', RB8: '#8d9aa4', RB9: '#7ba4bd', RB13: '#c56f63',
};
const WINDOWS = [5, 20, 50, 100];

export default function Scope({ deviceRef, signals, onSignalsChange, windowMs, onWindowMs, sampleMode }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);

  useEffect(() => {
    let raf = 0, lastDraw = 0, alive = true;
    const draw = (ts) => {
      if (!alive) return;
      raf = requestAnimationFrame(draw);
      if (ts - lastDraw < 30) return;
      lastDraw = ts;
      const canvas = canvasRef.current, wrap = wrapRef.current, dev = deviceRef.current;
      if (!canvas || !wrap || !dev) return;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(240, wrap.clientWidth), h = Math.max(120, wrap.clientHeight);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#0a0d0f';
      ctx.fillRect(0, 0, w, h);

      const plotL = 66, plotR = w - 12, plotT = 10, plotB = h - 22;
      const plotW = Math.max(20, plotR - plotL), plotH = Math.max(20, plotB - plotT);
      // grid
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(160,175,186,0.09)';
      for (let i = 0; i <= 8; i++) {
        const x = plotL + (plotW * i) / 8;
        ctx.beginPath(); ctx.moveTo(x, plotT); ctx.lineTo(x, plotB); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(160,175,186,0.22)';
      ctx.beginPath(); ctx.moveTo(plotL, plotT); ctx.lineTo(plotL, plotB); ctx.lineTo(plotR, plotB); ctx.stroke();

      const now = dev.cpu.cycles, fcy = dev.fcy;
      const winCycles = (windowMs / 1000) * fcy;
      const start = now - winCycles;
      const active = signals.filter((s) => SCOPE_SIGNALS.includes(s));
      const n = active.length;
      if (!n) {
        ctx.fillStyle = '#6f7d88';
        ctx.font = '11px "IBM Plex Mono", Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('SELECT ONE OR MORE SIGNALS', w / 2, h / 2);
        return;
      }
      const selected = new Set(active);
      const windows = Object.fromEntries(active.map((s) => [s, []]));
      const startLevels = {};
      const events = dev.waveEvents;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (!selected.has(ev.key)) continue;
        if (ev.cycle < start) startLevels[ev.key] = ev.level;
        else if (ev.cycle <= now) windows[ev.key].push(ev);
      }
      const laneH = plotH / n;
      for (let i = 0; i < n; i++) {
        const sig = active[i];
        const color = SIGNAL_COLORS[sig] || '#38bdf8';
        const center = plotT + laneH * (i + 0.5);
        const amp = Math.min(12, Math.max(5, laneH * 0.28));
        const high = center - amp, low = center + amp;
        // lane guide
        ctx.strokeStyle = 'rgba(160,175,186,0.12)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(plotL, center); ctx.lineTo(plotR, center); ctx.stroke();
        ctx.setLineDash([]);
        // label
        ctx.textAlign = 'left';
        ctx.font = '600 10.5px "IBM Plex Mono", Menlo, monospace';
        ctx.fillStyle = color;
        ctx.fillText(sig, 10, center + 4);
        ctx.font = '9px "IBM Plex Mono", Menlo, monospace';
        ctx.fillStyle = 'rgba(143,160,174,0.8)';
        const cur = dev.getWaveLevel(sig) ? '1' : '0';
        ctx.fillText(cur, 10, center + 15);

        const evs = windows[sig];
        let level;
        if (evs.length) {
          if (sig in startLevels) level = startLevels[sig];
          else level = SampleFallback(dev, sig, evs);
        } else {
          level = startLevels[sig] ?? dev.getWaveLevel(sig);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(plotL, plotT, plotW, plotH);
        ctx.clip();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'miter';
        ctx.beginPath();
        let y = level ? high : low;
        ctx.moveTo(plotL, y);
        for (let k = 0; k < evs.length; k++) {
          const ev = evs[k];
          const x = plotL + ((ev.cycle - start) / winCycles) * plotW;
          ctx.lineTo(x, y);
          y = ev.level ? high : low;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(plotR, y);
        ctx.stroke();
        ctx.restore();
      }

      // time axis
      ctx.fillStyle = '#6f7d88';
      ctx.font = '9.5px "IBM Plex Mono", Menlo, monospace';
      ctx.textAlign = 'left'; ctx.fillText(`-${windowMs} ms`, plotL, h - 6);
      ctx.textAlign = 'center'; ctx.fillText(`-${windowMs / 2} ms`, plotL + plotW / 2, h - 6);
      ctx.textAlign = 'right'; ctx.fillText('NOW', plotR, h - 6);
      if (sampleMode) {
        ctx.fillStyle = '#8d9aa4';
        ctx.textAlign = 'right';
        ctx.font = '600 9px "IBM Plex Mono", Menlo, monospace';
        ctx.fillText('● LIVE', w - 16, 16);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [deviceRef, signals, windowMs, sampleMode]);

  const toggle = (sig) => {
    if (signals.includes(sig)) onSignalsChange(signals.filter((s) => s !== sig));
    else if (signals.length < 6) onSignalsChange([...signals, sig]);
  };

  return (
    <div className="scope-panel">
      <div className="scope-toolbar">
        <div className="scope-chips">
          {SCOPE_SIGNALS.map((sig) => {
            const active = signals.includes(sig);
            const color = SIGNAL_COLORS[sig] || '#38bdf8';
            return (
              <button
                key={sig}
                type="button"
                className={`scope-chip ${active ? 'active' : ''}`}
                style={{ '--sig': color }}
                onClick={() => toggle(sig)}
                title={active ? `Hide ${sig}` : `Show ${sig} (up to 6 signals)`}
              >
                <span className="scope-dot" />{sig}
              </button>
            );
          })}
        </div>
        <div className="scope-window">
          <Activity size={13} />
          {WINDOWS.map((w) => (
            <button key={w} type="button" className={windowMs === w ? 'active' : ''} onClick={() => onWindowMs(w)}>{w} ms</button>
          ))}
        </div>
      </div>
      <div className="scope-canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} className="scope-canvas" />
      </div>
    </div>
  );
}

// Best guess for the level at the left edge of the window when no older event is in the buffer:
// the opposite of the first transition in the window.
function SampleFallback(dev, sig, evs) {
  return evs.length ? 1 - evs[0].level : dev.getWaveLevel(sig);
}
