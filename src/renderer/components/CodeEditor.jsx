import { useEffect, useRef } from 'react';
import { EditorState, StateEffect, StateField, RangeSetBuilder } from '@codemirror/state';
import { EditorView, Decoration, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { setDiagnostics } from '@codemirror/lint';

// Muted technical palette (amber preprocessor/control, grey-blue types, olive strings, rust numbers).
const industrialHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.modifier, t.operatorKeyword], color: '#d6a13f' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#64727d', fontStyle: 'italic' },
  { tag: [t.string, t.special(t.string), t.character], color: '#9db27d' },
  { tag: [t.number, t.integer, t.float], color: '#c98d6c' },
  { tag: [t.typeName, t.standard(t.typeName)], color: '#7faec7' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: '#d7d1ae' },
  { tag: [t.variableName, t.propertyName, t.attributeName], color: '#d4dce2' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: '#8f9ca6' },
  { tag: [t.meta, t.processingInstruction], color: '#b69a6a' },
  { tag: [t.bool, t.null, t.atom], color: '#c98d6c' },
  { tag: [t.invalid], color: '#d66a5c' },
]);

const setMarksEffect = StateEffect.define();

const marksField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarksEffect)) continue;
      const { breakpoints = [], pcLine = null, problemLines = [] } = e.value;
      const classes = new Map();
      for (const l of problemLines) classes.set(l, (classes.get(l) || '') + ' cm-problem');
      if (pcLine) classes.set(pcLine, (classes.get(pcLine) || '') + ' cm-pc');
      for (const l of breakpoints) classes.set(l, (classes.get(l) || '') + ' cm-bp');
      const lines = [...classes.keys()].filter((l) => l >= 1 && l <= tr.state.doc.lines).sort((a, b) => a - b);
      const builder = new RangeSetBuilder();
      for (const l of lines) {
        const line = tr.state.doc.line(l);
        builder.add(line.from, line.from, Decoration.line({ class: classes.get(l).trim() }));
      }
      deco = builder.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const picTheme = EditorView.theme(
  {
    '&': { backgroundColor: 'transparent', color: '#d4dce2', height: '100%', fontSize: '12.5px' },
    '.cm-scroller': {
      fontFamily: '"IBM Plex Mono", "SF Mono", Menlo, Monaco, Consolas, monospace',
      lineHeight: '1.62',
      overflow: 'auto',
    },
    '.cm-content': { padding: '10px 0 44px', caretColor: '#d6a13f' },
    '.cm-gutters': { backgroundColor: '#0d1114', borderRight: '1px solid #222a30', color: '#5c6973' },
    '.cm-lineNumbers .cm-gutterElement': { cursor: 'pointer', padding: '0 10px 0 12px', minWidth: '40px' },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.028)' },
    '.cm-activeLineGutter': { backgroundColor: '#14191d', color: '#c3ccd3' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: '#2a3d48 !important' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#d6a13f', borderLeftWidth: '2px' },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: '#263036', outline: '1px solid #4d5b65' },
    '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', color: '#5c6973' },
    '.cm-tooltip': { backgroundColor: '#171d21', border: '1px solid #3a454d', color: '#d9e0e5', borderRadius: '3px' },
    '.cm-line.cm-bp': {
      backgroundColor: 'rgba(198, 94, 82, 0.12)',
      boxShadow: 'inset 3px 0 0 #c65e52',
    },
    '.cm-line.cm-pc': {
      backgroundColor: 'rgba(214, 161, 63, 0.10)',
      boxShadow: 'inset 3px 0 0 #d6a13f',
    },
    '.cm-line.cm-pc.cm-bp': {
      backgroundColor: 'rgba(198, 94, 82, 0.14)',
      boxShadow: 'inset 3px 0 0 #c65e52, inset 6px 0 0 #d6a13f',
    },
    '.cm-line.cm-problem': { textDecoration: 'underline wavy rgba(214, 106, 92, 0.7)', textUnderlineOffset: '4px' },
    '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #d66a5c', textUnderlineOffset: '4px' },
    '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy #d6a13f', textUnderlineOffset: '4px' },
    '.cm-diagnostic': { fontFamily: '"IBM Plex Sans", sans-serif', fontSize: '12px', padding: '6px 10px' },
    '.cm-diagnostic-error': { borderLeft: '3px solid #d66a5c' },
    '.cm-diagnostic-warning': { borderLeft: '3px solid #d6a13f' },
    '.cm-searchMatch': { backgroundColor: 'rgba(214, 161, 63, 0.2)' },
    '.cm-panels': { backgroundColor: '#151a1e', color: '#d9e0e5' },
    '.cm-textfield': { backgroundColor: '#0d1114', border: '1px solid #3a454d', color: '#d9e0e5' },
    '.cm-button': { backgroundImage: 'none', backgroundColor: '#1d2429', border: '1px solid #3a454d', color: '#d9e0e5' },
  },
  { dark: true },
);

export default function CodeEditor({
  value, onChange, onCursor, onToggleBreakpoint, breakpoints, pcLine, problems, jump,
}) {
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const callbacks = useRef({});
  callbacks.current = { onChange, onCursor, onToggleBreakpoint };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const state = EditorState.create({
      doc: value,
      extensions: [
        marksField,
        basicSetup,
        cpp(),
        syntaxHighlighting(industrialHighlight),
        picTheme,
        keymap.of([
          {
            key: 'F9',
            run(view) {
              const line = view.state.doc.lineAt(view.state.selection.main.head).number;
              callbacks.current.onToggleBreakpoint?.(line);
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) callbacks.current.onChange?.(update.state.doc.toString());
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const line = update.state.doc.lineAt(head);
            callbacks.current.onCursor?.({ line: line.number, col: head - line.from + 1 });
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    callbacks.current.onCursor?.({ line: line.number, col: head - line.from + 1 });

    // Capture-phase listener: CodeMirror's gutter handles mousedown itself, so listen before it.
    const onGutterMouseDown = (event) => {
      const el = event.target?.closest?.('.cm-lineNumbers .cm-gutterElement');
      if (!el) return;
      const ln = parseInt(el.textContent || '', 10);
      if (!Number.isFinite(ln) || ln < 1) return;
      event.preventDefault();
      event.stopPropagation();
      callbacks.current.onToggleBreakpoint?.(ln);
    };
    host.addEventListener('mousedown', onGutterMouseDown, true);
    return () => {
      host.removeEventListener('mousedown', onGutterMouseDown, true);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External document replacement (loading an example or opening a file).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
  }, [value]);

  // Breakpoint / program-counter / problem line decorations.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const bp = breakpoints ? [...breakpoints] : [];
    const problemLines = (problems || []).filter((p) => p.line > 0).map((p) => p.line);
    view.dispatch({
      effects: setMarksEffect.of({ breakpoints: bp, pcLine: pcLine || null, problemLines }),
    });
  }, [breakpoints, pcLine, problems]);

  // Compiler diagnostics.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc;
    if (!problems || !problems.length) { setDiagnostics(view.state, []); return; }
    const diags = problems
      .filter((p) => p.line > 0 && (p.severity === 'error' || p.severity === 'warning'))
      .slice(0, 60)
      .map((p) => {
        const ln = Math.min(Math.max(1, p.line), doc.lines);
        const line = doc.line(ln);
        const col = Math.max(0, (p.col || 1) - 1);
        const from = Math.min(line.to, line.from + col);
        const to = Math.min(line.to, Math.max(from, from + Math.max(1, p.col ? 1 : line.length - col)));
        return { from, to: Math.max(from, to), severity: p.severity, message: p.message };
      });
    setDiagnostics(view.state, diags);
  }, [problems]);

  // Jump to a line (clicking a problem or a build error).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jump || !jump.line) return;
    const doc = view.state.doc;
    const ln = Math.min(Math.max(1, jump.line), doc.lines);
    const line = doc.line(ln);
    const pos = Math.min(line.to, line.from + Math.max(0, (jump.col || 1) - 1));
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    view.focus();
  }, [jump]);

  return <div ref={hostRef} className="code-editor" />;
}
