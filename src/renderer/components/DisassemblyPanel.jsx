import { useEffect, useMemo, useRef, useState } from 'react';
import { Binary, Crosshair } from 'lucide-react';

const hexAddr = (v) => '0x' + v.toString(16).toUpperCase().padStart(6, '0');

export default function DisassemblyPanel({ build, snapshot, onJumpToLine }) {
  const [follow, setFollow] = useState(true);
  const rowRefs = useRef(new Map());
  const scrollRef = useRef(null);
  const pc = snapshot.pc;

  const items = useMemo(() => {
    if (!build?.instructions) return [];
    const out = [];
    for (const ins of build.instructions) {
      const label = build.labels?.[ins.addr];
      if (label && !/^\.?L\d/.test(label) && !label.startsWith('.')) out.push({ type: 'label', addr: ins.addr, label });
      out.push({ type: 'ins', ...ins });
    }
    return out;
  }, [build]);

  useEffect(() => {
    if (!follow) return;
    const el = rowRefs.current.get(pc) || scrollRef.current?.querySelector('.dis-row.pc');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'auto' });
  }, [pc, follow, build]);

  if (!build?.instructions?.length) {
    return (
      <div className="empty-panel">
        <Binary size={22} />
        <div className="empty-title">NO PROGRAM</div>
        <div>Build to disassemble main.elf.</div>
      </div>
    );
  }

  return (
    <div className="disasm-panel">
      <div className="disasm-head">
        <div className="disasm-now">
          <span className="pc-dot" />
          <span>PC</span><b>{hexAddr(pc)}</b>
          {build.addrToLine?.[pc] ? <button type="button" className="link-btn" onClick={() => onJumpToLine(build.addrToLine[pc].line)}>main.c:{build.addrToLine[pc].line}</button> : <em>startup / library code</em>}
        </div>
        <label className="follow-toggle">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          <Crosshair size={12} /> Follow PC
        </label>
      </div>
      <div className="disasm-scroll" ref={scrollRef}>
        {items.map((it, idx) => {
          if (it.type === 'label') {
            return <div className="dis-label" key={`l-${it.addr}-${idx}`}><span>{it.label}</span></div>;
          }
          const isPc = it.addr === pc;
          const srcLine = build.addrToLine?.[it.addr]?.line;
          return (
            <div
              key={`${it.addr}-${idx}`}
              ref={isPc ? (el) => { if (el) rowRefs.current.set(pc, el); } : undefined}
              className={`dis-row ${isPc ? 'pc' : ''}`}
            >
              <span className="dis-pcmark">{isPc ? '▶' : ''}</span>
              <span className="dis-addr">{hexAddr(it.addr)}</span>
              <span className="dis-bytes">{it.bytes.join(' ')}</span>
              <span className="dis-text">{it.text.replace(/\s+/g, ' ')}</span>
              {srcLine ? <button type="button" className="dis-line" onClick={() => onJumpToLine(srcLine)}>:{srcLine}</button> : <span className="dis-line" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
