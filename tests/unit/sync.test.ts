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
});
