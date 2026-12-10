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
  /** Ranges of the text that became grey raw C++ blocks (empty after the text is regenerated). */
  onUnsupported?: (ranges: Range[]) => void;
  debounceMs?: number;
};

export type Sync = {
  program(): Program;
  /** Replace the whole program (the starter on load, a test fixture). */
  load(p: Program): void;
  /** The C++ parser has loaded: the text view becomes editable. */
  setParser(parse: CppParser): void;
};

export function createSync(opts: SyncOptions): Sync {
  const { blocks, text, onBanner, onProgram, onUnsupported, debounceMs = 500 } = opts;
  let parse = opts.parse;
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
    onUnsupported?.([]);
  };

  const update = (p: Program) => {
    current = p;
    onProgram?.(p);
  };

  /** The C++ has edits the blocks do not show yet (parse pending, or it had a mistake). */
  let textAhead = false;
  let mistake = '';

  /** Turn the C++ into blocks now. Returns false if it has a mistake. */
  const parseText = (): boolean => {
    clearTimeout(timer);
    let p: Program;
    try {
      const result = parse!(text.getText());
      p = result.program;
      onUnsupported?.(result.unsupported);
    } catch (err) {
      mistake = (err as Error).message;
      onBanner(`The blocks did not change, because the C++ has a mistake: ${mistake}`);
      return false;
    }
    textAhead = false;
    onBanner(null);
    update(p);
    blocks.setProgram(p);
    return true;
  };

  blocks.onChange(() => {
    if (textAhead) {
      // The student's latest work is the C++: never overwrite it from out-of-date blocks.
      if (!parseText()) {
        blocks.setProgram(current);
        onBanner(`Fix the mistake in the C++ first, then you can change the blocks. ${mistake}`);
      }
      return;
    }
    clearTimeout(timer);
    const p = blocks.getProgram();
    update(p);
    writeText(p);
    onBanner(null);
  });

  text.setReadOnly(!parse);
  text.onChange(() => {
    if (writingText || !parse) return;
    textAhead = true;
    clearTimeout(timer);
    timer = setTimeout(parseText, debounceMs);
  });

  writeText(current);

  return {
    program: () => current,
    load(p) {
      clearTimeout(timer);
      textAhead = false;
      blocks.setProgram(p);
      update(blocks.getProgram());
      writeText(current);
    },
    setParser(p) {
      parse = p;
      text.setReadOnly(false);
    },
  };
}
