import { useEffect, useMemo, useState } from 'react';
import { Trash2, HardDrive, RefreshCw } from 'lucide-react';

const SIZE = 32768;
const ROWS = 12;
const hex2 = (v) => v.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (v) => v.toString(16).toUpperCase().padStart(4, '0');

export default function EepromPanel({ deviceRef, chip, onChipChange, present = { i2c: true, spi: true }, info = {} }) {
  const [view, setView] = useState(null);
  const i2c = chip === 'i2c';
  const available = !!present[chip];

  const refresh = () => {
    const dev = deviceRef.current;
    if (!dev || !available) return;
    const e = chip === 'spi' ? dev.eepromSPI : dev.eepromI2C;
    setView({
      chip,
      mem: e.mem.slice(),
      changed: new Set(e.changed),
      reads: e.reads,
      writes: e.writes,
      last: e.lastAddress,
      pointer: e.pointer ?? null,
      wel: e.wel ?? null,
    });
  };

  useEffect(() => {
    if (!available) { setView(null); return undefined; }
    refresh();
    const id = setInterval(refresh, 180);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chip, available]);

  const rows = useMemo(() => {
    if (!view) return [];
    const mem = view.mem, changed = view.changed, last = view.last;
    let start = Math.floor((last >> 4) * 16) - 80;
    start = Math.max(0, Math.min(SIZE - ROWS * 16, start));
    start = Math.floor(start / 16) * 16;
    const out = [];
    for (let r = 0; r < ROWS; r++) {
      const addr = start + r * 16;
      const cells = [];
      let ascii = '';
      for (let c = 0; c < 16; c++) {
        const a = addr + c, b = mem[a];
        cells.push({ addr: a, b, changed: changed.has(a), last: a === last });
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '·';
      }
      out.push({ addr, cells, ascii });
    }
    return out;
  }, [view]);

  const clearMem = () => {
    if (!available) return;
    const dev = deviceRef.current, e = chip === 'spi' ? dev.eepromSPI : dev.eepromI2C;
    e.clear();
    refresh();
  };

  const i2cAddr = `0x${(info.i2cAddr ?? 0x50).toString(16).toUpperCase()}`;
  const top = (
    <div className="eeprom-top">
      <div className="eeprom-select">
        <button type="button" className={`${i2c ? 'active' : ''} ${present.i2c ? '' : 'missing'}`} onClick={() => onChipChange('i2c')}>
          <span className="bus-tag bus-i2c">I²C</span>
          <span className="eeprom-name">24LC256</span>
          <em>{present.i2c ? `${i2cAddr} · ${info.sclPin || '—'}/${info.sdaPin || '—'}` : 'not fitted'}</em>
        </button>
        <button type="button" className={`${!i2c ? 'active' : ''} ${present.spi ? '' : 'missing'}`} onClick={() => onChipChange('spi')}>
          <span className="bus-tag bus-spi">SPI</span>
          <span className="eeprom-name">25LC256</span>
          <em>{present.spi ? `/CS = ${info.spiCsPin || '—'}` : 'not fitted'}</em>
        </button>
      </div>
      <div className="eeprom-stats">
        {available && view && (
          <>
            <span className="stat-chip"><HardDrive size={11} />32 KB</span>
            <span className="stat-chip">R <b>{view.reads}</b></span>
            <span className="stat-chip">W <b>{view.writes}</b></span>
            <span className="stat-chip">last <b>0x{hex4(view.last)}</b></span>
            {i2c ? <span className="stat-chip">ptr <b>0x{hex4(view.pointer ?? 0)}</b></span>
              : <span className="stat-chip">WEL <b>{view.wel ? '1' : '0'}</b></span>}
          </>
        )}
        <button type="button" className="stat-btn" onClick={refresh} disabled={!available} title="Refresh view"><RefreshCw size={11} />Refresh</button>
        <button type="button" className="stat-btn danger" onClick={clearMem} disabled={!available} title="Erase this EEPROM to 0xFF"><Trash2 size={11} />Erase</button>
      </div>
    </div>
  );

  if (!available) {
    const other = !i2c && present.i2c ? 'i2c' : i2c && present.spi ? 'spi' : null;
    const otherName = other === 'i2c' ? '24LC256 · I²C' : other === 'spi' ? '25LC256 · SPI' : '';
    return (
      <div className="eeprom-panel">
        {top}
        <div className="empty-panel">
          <HardDrive size={22} />
          <div className="empty-title">{i2c ? 'NO I²C EEPROM FITTED' : 'NO SPI EEPROM FITTED'}</div>
          <div>
            {i2c
              ? 'Add an I²C EEPROM 24LC256 from the ADD PART palette in the workbench and choose its slave address.'
              : 'Add an SPI EEPROM 25LC256 from the ADD PART palette in the workbench and wire its /CS pin.'}
          </div>
          {other && (
            <button type="button" className="part-link-btn" onClick={() => onChipChange(other)}>
              Show {otherName}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="eeprom-panel">
      {top}
      <div className="eeprom-hint">
        {i2c
          ? `NON-VOLATILE · survives Reset. 24LC256 at ${i2cAddr} on ${info.sclPin || '—'}/${info.sdaPin || '—'}.`
          : `NON-VOLATILE · survives Reset. 25LC256, /CS = ${info.spiCsPin || '—'}.`}
      </div>
      <div className="eeprom-scroll">
        <table className="hex-table">
          <thead>
            <tr>
              <th className="hex-addr">Addr</th>
              {Array.from({ length: 16 }, (_, i) => <th key={i}>{i.toString(16).toUpperCase()}</th>)}
              <th className="hex-ascii">ASCII</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.addr}>
                <td className="hex-addr">0x{hex4(row.addr)}</td>
                {row.cells.map((c) => (
                  <td key={c.addr} className={`hex-cell ${c.changed ? 'changed' : ''} ${c.last ? 'last' : ''} ${c.b === 0xff ? 'erased' : ''}`}>{hex2(c.b)}</td>
                ))}
                <td className="hex-ascii">{row.ascii}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
