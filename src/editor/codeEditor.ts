// Only the core editor and the C++ grammar: no TypeScript/JSON/CSS language
// services, which keeps the download small for school Wi-Fi.
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/languages/definitions/cpp/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import type { TextView } from './sync';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

export type CodeEditor = TextView & {
  editor: monaco.editor.IStandaloneCodeEditor;
  /** Red squiggles for compile errors (line 0 = not tied to a line). */
  setErrors(errors: { line: number; col: number; message: string }[]): void;
  reveal(line: number, col: number): void;
  /** Grey out text that became raw C++ blocks (character offsets). */
  setUnsupported(ranges: [number, number][]): void;
};

export function createCodeEditor(el: HTMLElement): CodeEditor {
  const editor = monaco.editor.create(el, {
    value: '',
    language: 'cpp',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 15,
    lineNumbersMinChars: 3,
    scrollBeyondLastLine: false,
    tabSize: 2,
    insertSpaces: true,
    wordWrap: 'off',
    renderWhitespace: 'none',
    // Default 'editable' hides error squiggles while the view is read-only.
    renderValidationDecorations: 'on',
    readOnlyMessage: { value: 'The C++ reader is still loading. You can type here in a moment.' },
  });
  const grey = editor.createDecorationsCollection();

  return {
    editor,
    getText: () => editor.getValue(),
    setText(s) {
      const model = editor.getModel();
      if (!model) return;
      // Keep the scroll position: pushEditOperations would also keep undo history,
      // but undoing a regenerated file would only fight the blocks.
      const scroll = editor.getScrollTop();
      // New code: old compile errors no longer point at the right lines.
      monaco.editor.setModelMarkers(model, 'compile', []);
      model.setValue(s);
      editor.setScrollTop(scroll);
    },
    onChange(cb) {
      editor.onDidChangeModelContent(() => cb());
    },
    setReadOnly(readOnly) {
      editor.updateOptions({ readOnly });
    },
    setErrors(errors) {
      const model = editor.getModel();
      if (!model) return;
      monaco.editor.setModelMarkers(
        model,
        'compile',
        errors
          .filter((e) => e.line > 0 && e.line <= model.getLineCount())
          .map((e) => ({
            severity: monaco.MarkerSeverity.Error,
            message: e.message,
            startLineNumber: e.line,
            startColumn: Math.max(1, e.col),
            endLineNumber: e.line,
            endColumn: model.getLineMaxColumn(e.line),
          })),
      );
    },
    setUnsupported(ranges) {
      const model = editor.getModel();
      if (!model) return;
      grey.set(
        ranges.map(([start, end]) => {
          const a = model.getPositionAt(start);
          const b = model.getPositionAt(end);
          return {
            range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column),
            options: {
              inlineClassName: 'cpp-raw',
              hoverMessage: { value: 'There is no block for this, so it shows as a grey block. It still runs.' },
            },
          };
        }),
      );
    },
    reveal(line, col) {
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: Math.max(1, col) });
      editor.focus();
    },
  };
}
