import { Zap, SlidersHorizontal, Clock, Activity, Radio, Lightbulb, Cpu } from 'lucide-react';
import { CATEGORIES } from '../examples/index.js';

const CATEGORY_ICON = {
  'Startup': Zap,
  'GPIO / Interrupts': SlidersHorizontal,
  'Timers / PWM': Clock,
  'Analog / PWM': Activity,
  'Serial / Memory': Radio,
};

const STEPS = [
  ['amber', '1 · Add parts', 'Use the ADD PART palette on the workbench.'],
  ['blue', '2 · Wire pins', 'Each part card selects its PIC24 pin and polarity.'],
  ['green', '3 · Run live', 'Rewiring applies immediately; code stays as written.'],
];

export default function Sidebar({ examples, activeId, onSelect }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-scroll">
        <div className="side-heading">
          <span>Programs</span>
          <span className="side-count">{String(examples.length).padStart(2, '0')}</span>
        </div>
        {CATEGORIES.map((category) => {
          const Icon = CATEGORY_ICON[category] || Lightbulb;
          const items = examples.filter((e) => e.category === category);
          return (
            <div className="side-group" key={category}>
              <div className="side-category">
                <Icon size={11} />
                <span>{category}</span>
              </div>
              {items.map((ex) => {
                const num = String(examples.indexOf(ex) + 1).padStart(2, '0');
                return (
                  <button
                    key={ex.id}
                    className={`example-item ${activeId === ex.id ? 'active' : ''}`}
                    onClick={() => onSelect(ex)}
                    title={ex.summary}
                  >
                    <span className="example-index">{num}</span>
                    <span className="example-text">
                      <span className="example-title">{ex.title}</span>
                      <span className="example-summary">{ex.summary}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}

        <div className="side-heading side-heading-bench">
          <span>Circuit Workbench</span>
          <Cpu size={11} />
        </div>
        <div className="wiring-card">
          {STEPS.map(([tone, name, text]) => (
            <div className="wiring-row" key={name}>
              <span className={`wire-dot wire-${tone}`} />
              <span><b>{name}</b><em>{text}</em></span>
            </div>
          ))}
        </div>
        <div className="side-tip">
          <span>Selecting a program loads its example circuit. Loading a circuit template replaces the parts but keeps your code. <kbd>F9</kbd> breakpoint · <kbd>F5</kbd> run · <kbd>F10</kbd> step.</span>
        </div>
      </div>
      <div className="sidebar-foot">
        <span className="hw-led" /> PIC24HJ32GP202 · 32K FLASH · 2K RAM
      </div>
    </aside>
  );
}
