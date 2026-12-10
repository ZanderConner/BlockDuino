import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { astToCpp } from '../../src/ast/astToCpp';
import type { Program } from '../../src/ast/types';
import { emptyProgram } from '../../src/ast/types';
import { createSync, type BlocksView, type TextView } from '../../src/editor/sync';

const blink: Program = {
  ...emptyProgram(),
  loop: [{ kind: 'expr', expr: { kind: 'call', callee: 'delay', args: [{ kind: 'num', text: '1000' }] } }],
};

function fakes() {
  let blocksCb = () => {};
  let textCb = () => {};
  const blocks = {
    program: emptyProgram(),
    sets: 0,
    getProgram() { return this.program; },
    setProgram(p: Program) { this.program = p; this.sets++; },
    onChange(cb: () => void) { blocksCb = cb; },
    userEdits(p: Program) { this.program = p; blocksCb(); },
  };
  const text = {
    value: '',
    readOnly: false,
    getText() { return this.value; },
    // Like Monaco, a programmatic setValue also fires the change listener.
    setText(s: string) { this.value = s; textCb(); },
    onChange(cb: () => void) { textCb = cb; },
    setReadOnly(r: boolean) { this.readOnly = r; },
    userTypes(s: string) { this.value = s; textCb(); },
  };
  return { blocks: blocks as typeof blocks & BlocksView, text: text as typeof text & TextView };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('sync controller', () => {
  it('regenerates the text at once when blocks change', () => {
    const { blocks, text } = fakes();
    const sync = createSync({ blocks, text, onBanner: () => {} });
    blocks.userEdits(blink);
    expect(text.value).toBe(astToCpp(blink));
    expect(sync.program()).toEqual(blink);
  });

  it('re-parses text 500 ms after typing stops, then rebuilds the blocks', () => {
    const { blocks, text } = fakes();
    const parse = vi.fn(() => ({ program: blink, unsupported: [] }));
    createSync({ blocks, text, parse, onBanner: () => {} });
    text.userTypes('void loop() { delay(1000); }');
    vi.advanceTimersByTime(300);
    text.userTypes('void loop() { delay(1000);  }');
    vi.advanceTimersByTime(499);
    expect(parse).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(blocks.program).toEqual(blink);
  });

  it('does not re-parse text it wrote itself', () => {
    const { blocks, text } = fakes();
    const parse = vi.fn(() => ({ program: blink, unsupported: [] }));
    createSync({ blocks, text, parse, onBanner: () => {} });
    blocks.userEdits(blink);
    vi.advanceTimersByTime(1000);
    expect(parse).not.toHaveBeenCalled();
  });

  it('keeps the blocks and shows a banner when the text cannot be parsed', () => {
    const { blocks, text } = fakes();
    const banners: (string | null)[] = [];
    const parse = () => { throw new Error('missing }'); };
    createSync({ blocks, text, parse, onBanner: (m: string | null) => banners.push(m) });
    blocks.userEdits(blink);
    const setsBefore = blocks.sets;
    text.userTypes('void loop() {');
    vi.advanceTimersByTime(500);
    expect(blocks.sets).toBe(setsBefore);
    expect(banners.at(-1)).toMatch(/missing \}/);
  });

  it('makes the text read-only when there is no C++ parser yet', () => {
    const { blocks, text } = fakes();
    createSync({ blocks, text, onBanner: () => {} });
    expect(text.readOnly).toBe(true);
  });

  it('a blocks edit right after typing C++ never throws the typed C++ away', () => {
    const { blocks, text } = fakes();
    const typed = { ...emptyProgram(), setup: [{ kind: 'raw' as const, text: '// mine' }] };
    const parse = vi.fn(() => ({ program: typed, unsupported: [] }));
    createSync({ blocks, text, parse, onBanner: () => {} });
    text.userTypes('void setup() {\n  // mine\n}\n');
    vi.advanceTimersByTime(200); // still within the 500 ms pause
    blocks.userEdits(blink); // an edit to the old, not-yet-updated blocks
    expect(parse).toHaveBeenCalledTimes(1);
    expect(text.value).toBe('void setup() {\n  // mine\n}\n');
    expect(blocks.program).toEqual(typed);
    vi.advanceTimersByTime(1000);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('a blocks edit while the C++ has a mistake is undone, and the C++ is kept', () => {
    const { blocks, text } = fakes();
    const banners: (string | null)[] = [];
    const parse = () => {
      throw new Error('Line 2: a ";" is missing.');
    };
    createSync({ blocks, text, parse, onBanner: (m: string | null) => banners.push(m) });
    const before = blocks.program;
    text.userTypes('void setup() {\n  delay(1)\n}\n');
    vi.advanceTimersByTime(500);
    blocks.userEdits(blink);
    expect(text.value).toBe('void setup() {\n  delay(1)\n}\n');
    expect(blocks.program).toEqual(before);
    expect(banners.at(-1)).toMatch(/Fix the mistake in the C\+\+ first.*Line 2/);
  });

  it('makes the text editable once the parser has loaded', () => {
    const { blocks, text } = fakes();
    const sync = createSync({ blocks, text, onBanner: () => {} });
    const parse = vi.fn(() => ({ program: blink, unsupported: [] }));
    sync.setParser(parse);
    expect(text.readOnly).toBe(false);
    text.userTypes('void loop() { delay(1000); }');
    vi.advanceTimersByTime(500);
    expect(blocks.program).toEqual(blink);
  });

  it('reports what the parser could not turn into blocks', () => {
    const { blocks, text } = fakes();
    const seen: [number, number][][] = [];
    const sync = createSync({ blocks, text, onBanner: () => {}, onUnsupported: (r) => seen.push(r) });
    sync.setParser(() => ({ program: blink, unsupported: [[3, 9]] }));
    text.userTypes('x');
    vi.advanceTimersByTime(500);
    expect(seen.at(-1)).toEqual([[3, 9]]);
    blocks.userEdits(blink); // text rewritten from blocks: no grey ranges any more
    expect(seen.at(-1)).toEqual([]);
  });
});
