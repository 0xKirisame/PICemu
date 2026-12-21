const h4 = (v) => '0x' + ((v ?? 0) >>> 0).toString(16).toUpperCase().padStart(4, '0');
const h2 = (v) => '0x' + ((v ?? 0) & 0xff).toString(16).toUpperCase().padStart(2, '0');
const PRESCALE = ['1:1', '1:8', '1:64', '1:256'];
const PPS_OUT = { 0: 'GPIO', 3: 'U1TX', 4: 'U1RTS', 7: 'SDO1', 8: 'SCK1OUT', 9: 'SS1OUT', 18: 'OC1', 19: 'OC2' };
const SRC_NAMES = { 0: 'FRC', 1: 'FRC + PLL', 2: 'Primary OSC', 3: 'Primary + PLL', 4: 'Secondary OSC', 5: 'LPRC', 6: 'FRC / 16', 7: 'FRC postscaler' };

function Row({ label, children, mono = true }) {
  return (
    <div className="reg-row">
      <span className="reg-label">{label}</span>
      <span className={`reg-value ${mono ? 'mono' : ''}`}>{children}</span>
    </div>
  );
}

export default function RegistersPanel({ snapshot }) {
  const s = snapshot;
  const t1on = (s.timers.t1.con & 0x8000) !== 0;
  const t2on = (s.timers.t2.con & 0x8000) !== 0;
  const t3on = (s.timers.t3.con & 0x8000) !== 0;
  const activeAnalog = s.analog.map((v, i) => ({ i, v })).filter((x) => x.v > 0.0005);
  const activeOutputs = Object.entries(s.pins).filter(([k, v]) => k.startsWith('RB') && v.pps).map(([k, v]) => `RP${k.slice(2)}→${PPS_OUT[v.pps] || v.pps}`);
  const inputs = [];
  if (s.pps.u1rx < 16) inputs.push(`U1RX←RP${s.pps.u1rx}`);
  if (s.pps.sdi1 < 16) inputs.push(`SDI1←RP${s.pps.sdi1}`);
  if (s.pps.int1 < 16) inputs.push(`INT1←RP${s.pps.int1}`);
  if (s.pps.int2 < 16) inputs.push(`INT2←RP${s.pps.int2}`);
  if (s.pps.sck1 < 16) inputs.push(`SCK1←RP${s.pps.sck1}`);

  return (
    <div className="reg-panel">
      <div className="reg-grid">
        <section className="reg-card">
          <h4>CPU Core</h4>
          <div className="reg-hero">
            <div><span>PC</span><b>0x{s.pc.toString(16).toUpperCase().padStart(6, '0')}</b></div>
            <div><span>SR</span><b>{h4(s.sr)}</b></div>
            <div><span>IPL</span><b>{s.ipl}</b></div>
            <div><span>Cycles</span><b>{s.cycles.toLocaleString()}</b></div>
          </div>
          <div className="flag-row">
            {['C', 'Z', 'OV', 'N', 'DC', 'RA', 'IPL3', 'PSV'].map((f) => (
              <span key={f} className={`flag-chip ${s.flags[f] ? 'on' : ''}`}>{f}</span>
            ))}
          </div>
          <div className="wgrid">
            {s.w.map((v, i) => (
              <div className={`wcell ${i === 0 ? 'wreg' : ''} ${i === 15 ? 'sp' : ''}`} key={i}>
                <span>{i === 0 ? 'W0·WREG' : i === 15 ? 'W15·SP' : `W${i}`}</span>
                <b>{h4(v)}</b>
              </div>
            ))}
          </div>
          <div className="reg-mini-grid">
            <Row label="SPLIM">{h4(s.splim)}</Row>
            <Row label="RCOUNT">{h4(s.rcount)}</Row>
            <Row label="DISICNT">{h4(s.disicnt)}</Row>
            <Row label="TBLPAG">{h2(s.tblpag)}</Row>
            <Row label="PSVPAG">{h2(s.psvpag)}</Row>
            <Row label="CORCON">{h4(s.cm)}</Row>
          </div>
        </section>

        <section className="reg-card">
          <h4>Clock & Reset</h4>
          <Row label="Fosc">{(s.osc.fosc / 1e6).toFixed(3)} MHz</Row>
          <Row label="Fcy">{(s.fcy / 1e6).toFixed(3)} MIPS</Row>
          <Row label="Clock source">{SRC_NAMES[s.osc.source] || '—'}</Row>
          <Row label="OSCCON">{h4(s.osccon)} <em className={s.osc.iolock ? 'tag-warn' : 'tag-ok'}>{s.osc.iolock ? 'PPS locked' : 'PPS unlocked'}</em></Row>
          <Row label="CLKDIV / PLLFBD">{h4(s.clkdiv)} / {h4(s.pllfbd)}</Row>
          <Row label="RCON">{h4(s.rcon)} <em>{s.resetCause}</em></Row>
          <h4 className="mt">Interrupt Controller</h4>
          <Row label="INTCON1">{h4(s.intcon1)}</Row>
          <Row label="INTCON2">{h4(s.intcon2)} <em>{s.intcon2 & 0x8000 ? 'ALTIVT' : 'IVT'}{s.intcon2 & 0x4000 ? ' · DISI' : ''}</em></Row>
          <Row label="INTTREG">{h4(s.inttreg)} <em>ILR {s.inttreg >> 8} · VEC {s.inttreg & 0x7f}</em></Row>
          <Row label="IFS0 / IEC0">{h4(s.intFlags?.ifs0)} / {h4(s.intFlags?.iec0)}</Row>
          <Row label="IFS1 / IEC1">{h4(s.intFlags?.ifs1)} / {h4(s.intFlags?.iec1)}</Row>
          <Row label="IFS4 / IEC4">{h4(s.intFlags?.ifs4)} / {h4(s.intFlags?.iec4)}</Row>
        </section>

        <section className="reg-card">
          <h4>Timers</h4>
          {[
            ['TMR1 / PR1', s.timers.t1, t1on],
            ['TMR2 / PR2', s.timers.t2, t2on],
            ['TMR3 / PR3', s.timers.t3, t3on],
          ].map(([name, t, on]) => (
            <div className="timer-row" key={name}>
              <div className="timer-head">
                <b>{name}</b>
                <span className={`on-pill ${on ? 'on' : ''}`}>{on ? 'ON' : 'off'}</span>
                <em>{PRESCALE[(t.con >> 4) & 3]}</em>
              </div>
              <div className="timer-vals"><span>TMR <b>{h4(t.tmr)}</b></span><span>PR <b>{h4(t.pr)}</b></span><span>CON <b>{h4(t.con)}</b></span></div>
            </div>
          ))}
          {s.timers.t32 ? <div className="reg-note">T32 = 1 · Timer2/3 joined as a 32-bit timer</div> : null}

          <h4 className="mt">Output Compare (PWM)</h4>
          {s.oc.map((oc) => (
            <div className="oc-row" key={oc.channel}>
              <span className={`on-pill ${oc.enabled ? 'on' : ''}`}>OC{oc.channel}</span>
              <span>{oc.enabled ? oc.modeName : 'Disabled'}</span>
              <b>{oc.enabled && oc.pwm ? `${(oc.duty * 100).toFixed(1)}%` : ''}</b>
              <em>{oc.enabled ? `R ${h4(oc.ocr)} · RS ${h4(oc.ocrs)} · PR ${h4(oc.pr)} · ${oc.timer}` : ''}</em>
            </div>
          ))}
        </section>

        <section className="reg-card">
          <h4>UART1</h4>
          <Row label="Status">
            <span className={`on-pill ${s.uart.uarten ? 'on' : ''}`}>{s.uart.uarten ? 'ON' : 'off'}</span>
            <em>{s.uart.utxen ? 'TX enabled' : 'TX off'} · BRGH {s.uart.brgh ? 1 : 0} · BRG {s.uart.brg}</em>
          </Row>
          <Row label="Baud">{Math.round(s.uart.baud).toLocaleString()} baud</Row>
          <Row label="TX / RX">{s.uart.txCount} / {s.uart.rxCount} bytes <em>{s.uart.txBusy ? 'shifting' : 'idle'}{s.uart.oerr ? ' · OERR' : ''}</em></Row>
          <Row label="U1STA">{h4(s.uart.sta)} <em>UTXBF {s.uart.utxbf ? 1 : 0} · TRMT {s.uart.trmt ? 1 : 0} · URXDA {s.uart.urxda ? 1 : 0}</em></Row>

          <h4 className="mt">SPI1</h4>
          <Row label="Status">
            <span className={`on-pill ${s.spi.enabled ? 'on' : ''}`}>{s.spi.enabled ? 'ON' : 'off'}</span>
            <em>{s.spi.master ? 'master' : 'idle'} · {s.spi.mode16 ? '16-bit' : '8-bit'} · {s.spi.cyclesPerBit} cyc/bit</em>
          </Row>
          <Row label="Transfers">{s.spi.transfers} <em>last TX {h2(s.spi.lastTx)} → RX {h2(s.spi.lastRx)} · {s.spi.csLow ? 'CS low' : 'CS high'}</em></Row>
          <Row label="SPI1STAT">{h4(s.spi.stat)} <em>{s.spi.busy ? 'busy' : 'ready'}</em></Row>

          <h4 className="mt">I2C1</h4>
          <Row label="Status">
            <span className={`on-pill ${s.i2c.enabled ? 'on' : ''}`}>{s.i2c.enabled ? 'ON' : 'off'}</span>
            <em>{s.i2c.sclPin} / {s.i2c.sdaPin} · {Math.round(s.i2c.baud / 1000)} kHz</em>
          </Row>
          <Row label="Bus">{s.i2c.phase} <em>start {s.i2c.starts} · stop {s.i2c.stops} · TX {s.i2c.txCount} · RX {s.i2c.rxCount}</em></Row>
          <Row label="I2C1STAT">{h4(s.i2c.stat)} <em>{s.i2c.lastAck ? 'NACK' : 'ACK'} · last TX {h2(s.i2c.lastTx)} · RX {h2(s.i2c.lastRx)}</em></Row>
        </section>

        <section className="reg-card">
          <h4>ADC1</h4>
          <Row label="Status">
            <span className={`on-pill ${s.adc.on ? 'on' : ''}`}>{s.adc.on ? 'ON' : 'off'}</span>
            <em>{s.adc.twelveBit ? '12-bit' : '10-bit'} · CH0 = AN{s.adc.channel} · {s.adc.result} LSB</em>
          </Row>
          <Row label="AD1CON1">{h4(s.adc.con1)} <em>DONE {s.adc.done ? 1 : 0} · SAMP {s.adc.samp ? 1 : 0} · ASAM {s.adc.asam ? 1 : 0} · SSRC {s.adc.ssrc}</em></Row>
          <Row label="AD1PCFGL">{h4(s.adc.pcfg)} <em>0 = analog, 1 = digital</em></Row>
          <Row label="Conversions">{s.adc.conversions} <em>{s.adc.converting ? 'converting' : 'idle'}</em></Row>
          <Row label="Analog inputs">{activeAnalog.length ? activeAnalog.map(({ i, v }) => `AN${i} ${v.toFixed(2)}V`).join(' · ') : 'none fitted'}</Row>

          <h4 className="mt">Peripheral Pin Select</h4>
          <div className="pps-chips">
            {activeOutputs.length ? activeOutputs.map((t) => <span key={t} className="pps-chip out">{t}</span>) : <span className="pps-none">No RPOR outputs mapped</span>}
            {inputs.map((t) => <span key={t} className="pps-chip in">{t}</span>)}
          </div>
          <div className="reg-note">I²C pins: {s.i2cPins.length ? s.i2cPins.join(' / ') : 'module disabled'} · EEPROMs: I²C R{s.eeprom.i2c.reads}/W{s.eeprom.i2c.writes} · SPI R{s.eeprom.spi.reads}/W{s.eeprom.spi.writes}</div>
        </section>
      </div>
    </div>
  );
}
