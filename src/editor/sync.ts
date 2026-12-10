// Sync controller: blocks and text only ever meet through the AST.
//   blocks edit -> blocksToAst -> astToCpp -> text   (at once)
//   text edit   -> cppToAst -> astToBlocks -> blocks (500 ms after typing stops)

import { astToCpp } from '../ast/astToCpp';
import type { Program, Range } from '../ast/types';

export interface BlocksView {
  getProgram(): Program;
  /** Must not fire this view's own change listener. */
  setProgram(p: Program): void;
  onChange(cb: () => void): void;
}

export interface TextView {
  getText(): string;
  setText(s: string): void;
  onChange(cb: () => void): void;
  setReadOnly(readOnly: boolean): void;
}

export type CppParser = (src: string) => { program: Program; unsupported: Range[] };

export type SyncOptions = {
  blocks: BlocksView;
  text: TextView;
  /** cppToAst. Until it exists (build step 8), the text view is read-only. */
  parse?: CppParser;
  /** Show a message above the editors, or clear it with null. */
  onBanner: (message: string | null) => void;
  /** Called whenever the shared AST changes. */
  onProgram?: (p: Program) => void;
  debounceMs?: number;
};

export type Sync = {
  program(): Program;
  /** Replace the whole program (the starter on load, a test fixture). */
  load(p: Program): void;
};

export function createSync(opts: SyncOptions): Sync {
  const { blocks, text, parse, onBanner, onProgram, debounceMs = 500 } = opts;
  let current: Program = blocks.getProgram();
  let writingText = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const writeText = (p: Program) => {
    const src = astToCpp(p);
    if (src === text.getText()) return;
    writingText = true;
    try {
      text.setText(src);
    } finally {
      writingText = false;
    }
  };

  const update = (p: Program) => {
    current = p;
    onProgram?.(p);
  };

  blocks.onChange(() => {
    clearTimeout(timer);
    const p = blocks.getProgram();
    update(p);
    writeText(p);
    onBanner(null);
  });

  text.setReadOnly(!parse);
  text.onChange(() => {
    if (writingText || !parse) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      let p: Program;
      try {
        p = parse(text.getText()).program;
      } catch (err) {
        onBanner(`The blocks did not change, because the C++ has a mistake: ${(err as Error).message}`);
        return;
      }
      onBanner(null);
      update(p);
      blocks.setProgram(p);
    }, debounceMs);
  });

  writeText(current);

  return {
    program: () => current,
    load(p) {
      clearTimeout(timer);
      blocks.setProgram(p);
      update(blocks.getProgram());
      writeText(current);
    },
  };
}
