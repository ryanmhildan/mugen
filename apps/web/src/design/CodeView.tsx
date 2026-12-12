import { useEffect, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { HighlightStyle, LanguageDescription, bracketMatching, foldGutter, syntaxHighlighting } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";

// A code view (CodeMirror 6) in Mugen's tokens: read-only, or an editor while
// `editable`. Its module is loaded only when a panel needs it, so the chat
// doesn't carry the editor.

const theme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--text)",
    backgroundColor: "transparent",
    fontSize: "var(--text-sm)",
  },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.55" },
  ".cm-content": { caretColor: "var(--text)", padding: "var(--space-2) 0" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--text-faint)",
    border: "none",
  },
  ".cm-activeLine": { backgroundColor: "var(--surface-hover)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text-secondary)" },
  "&.cm-focused": { outline: "none" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--code-selection) !important",
  },
  ".cm-selectionMatch": { backgroundColor: "var(--code-selection)" },
  ".cm-searchMatch": { backgroundColor: "var(--accent-soft)", outline: "1px solid var(--border-strong)" },
  ".cm-panels": { backgroundColor: "var(--bg-panel)", color: "var(--text)", borderColor: "var(--border)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--surface-hover)", border: "none", color: "var(--text-muted)" },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword], color: "var(--code-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: "var(--code-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--code-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--code-function)" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: "var(--code-type)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--code-property)" },
  { tag: [t.heading], color: "var(--code-keyword)", fontWeight: "600" },
  { tag: [t.link, t.url], color: "var(--code-function)", textDecoration: "underline" },
  { tag: [t.invalid, t.deleted], color: "var(--code-invalid)" },
]);

/** The language for a file name, from CodeMirror's list; loaded on demand. */
export function languageFor(path: string): LanguageDescription | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return LanguageDescription.matchFilename(languages, name);
}

export function CodeView(props: {
  path: string;
  /** The text to start from; a new one starts the view over (edits and undo history are dropped). */
  text: string;
  wrap?: boolean;
  /** A line to bring into view and mark, from 1. */
  line?: number;
  /** Changes to bring the same line into view again. */
  reveal?: number;
  /** Whether the text can be changed. Edits survive turning this and `wrap` on and off. */
  editable?: boolean;
  /** The whole text after each change, lines joined with \n. */
  onEdit?: (doc: string) => void;
  /** Ctrl+S (Cmd+S on a Mac) while editing. */
  onSave?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  const wrapping = useRef(new Compartment());
  const editing = useRef(new Compartment());
  const handlers = useRef({ onEdit: props.onEdit, onSave: props.onSave });
  handlers.current = { onEdit: props.onEdit, onSave: props.onSave };
  const editable = props.editable === true;

  useEffect(() => {
    if (!host.current) return;
    const lang = language.current;
    const state = EditorState.create({
      doc: props.text,
      extensions: [
        lineNumbers(),
        foldGutter(),
        highlightSpecialChars(),
        drawSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlightSelectionMatches(),
        bracketMatching(),
        syntaxHighlighting(highlight),
        history(),
        EditorState.tabSize.of(2),
        editing.current.of(editMode(editable)),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) handlers.current.onEdit?.(u.state.doc.toString());
        }),
        theme,
        lang.of([]),
        wrapping.current.of(props.wrap ? EditorView.lineWrapping : []),
      ],
    });
    const v = new EditorView({ state, parent: host.current });
    view.current = v;
    let cancelled = false;
    void languageFor(props.path)
      ?.load()
      .then((support) => {
        if (!cancelled) v.dispatch({ effects: lang.reconfigure(support) });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      v.destroy();
      view.current = null;
    };
  }, [props.path, props.text]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    view.current?.dispatch({ effects: wrapping.current.reconfigure(props.wrap ? EditorView.lineWrapping : []) });
  }, [props.wrap]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: editing.current.reconfigure(editMode(editable)) });
    if (editable) v.focus();
  }, [editable]);

  // After the view above is (re)built, so it runs on a fresh view too.
  useEffect(() => {
    const v = view.current;
    if (!v || !props.line) return;
    const line = v.state.doc.line(Math.min(Math.max(1, props.line), v.state.doc.lines));
    v.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
  }, [props.line, props.reveal, props.path, props.text]);

  return <div className="ui-code" ref={host} data-editing={editable || undefined} />;

  function editMode(on: boolean) {
    if (!on) return [EditorState.readOnly.of(true), EditorView.editable.of(false)];
    const save = () => {
      handlers.current.onSave?.();
      return true;
    };
    // Tab indents; Escape then Tab still moves the focus out (CodeMirror's own rule).
    return [keymap.of([{ key: "Mod-s", run: save, preventDefault: true }, indentWithTab])];
  }
}
