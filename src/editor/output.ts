// The strip under the C++ view: compiler loading bar, results and errors.

import { FLASH_BUDGET, RAM_BYTES } from '../compile/toolchain';
import type { CompileResult } from '../compile/types';

const n = (x: number) => x.toLocaleString('en-US');
const pct = (a: number, b: number) => Math.round((a / b) * 100);

export type OutputAction = { label: string; primary?: boolean; onClick: () => void };

export function createOutput(els: {
  progress: HTMLElement;
  bar: HTMLElement;
  text: HTMLElement;
  errors: HTMLElement;
  onJump: (line: number, col: number) => void;
}) {
  // The loading bar owns the strip only until anything else is shown.
  let loading = true;
  const say = (message: string, tone: 'ok' | 'bad' | '' = '', fromLoader = false) => {
    if (!fromLoader) loading = false;
    els.text.textContent = message;
    els.text.className = `output-text ${tone}`;
  };

  const details = (title: string, text: string) => {
    const d = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = title;
    const pre = document.createElement('pre');
    pre.textContent = text;
    d.append(summary, pre);
    const li = document.createElement('li');
    li.className = 'output-log';
    li.append(d);
    els.errors.append(li);
  };

  const actions = (list: OutputAction[]) => {
    if (!list.length) return;
    const li = document.createElement('li');
    li.className = 'output-actions';
    for (const a of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = a.label;
      if (a.primary) b.className = 'primary';
      b.addEventListener('click', a.onClick);
      li.append(b);
    }
    els.errors.append(li);
  };

  return {
    progress(loaded: number, total: number) {
      if (!loading) return;
      els.progress.hidden = false;
      els.bar.style.width = `${pct(loaded, total)}%`;
      say(`Getting the compiler ready… ${pct(loaded, total)}%`, '', true);
    },
    /** Hand the strip back to the loading bar (e.g. Verify pressed before it finished). */
    waitForCompiler() {
      loading = true;
      els.errors.replaceChildren();
      els.progress.hidden = false;
      say('Getting the compiler ready…', '', true);
    },
    ready() {
      if (!loading) return;
      els.progress.hidden = true;
      say('', '', true);
    },
    message(text: string, tone: 'ok' | 'bad' | '' = '', buttons: OutputAction[] = [], log = '') {
      els.progress.hidden = true;
      els.errors.replaceChildren();
      say(text, tone);
      actions(buttons);
      if (log.trim()) details('Details for your teacher', log);
    },
    /** Write/verify progress while flashing the board. */
    flashing(phase: 'write' | 'verify', percent: number) {
      els.progress.hidden = false;
      els.errors.replaceChildren();
      // Writing is the first half of the bar, checking the second.
      els.bar.style.width = `${phase === 'write' ? percent / 2 : 50 + percent / 2}%`;
      say(phase === 'write' ? `Sending your program to the board… ${percent}%` : `Checking the board… ${percent}%`);
    },
    result(r: CompileResult, okButtons: OutputAction[] = []) {
      els.progress.hidden = true;
      els.errors.replaceChildren();
      if (r.ok) {
        if (r.flashBytes > FLASH_BUDGET) {
          say(`This program is too big for the Uno: ${n(r.flashBytes)} bytes, and the most that fits is ${n(FLASH_BUDGET)}.`, 'bad');
        } else {
          say(
            `Done! Your program uses ${n(r.flashBytes)} of ${n(FLASH_BUDGET)} bytes (${pct(r.flashBytes, FLASH_BUDGET)}%) ` +
              `and ${n(r.ramBytes)} of ${n(RAM_BYTES)} bytes of memory.`,
            'ok',
          );
          actions(okButtons);
        }
        return;
      }
      // Errors with no line (the compiler could not download, took too long…)
      // are not mistakes in the program: say just what happened.
      if (r.errors.every((e) => e.line <= 0) && r.errors.length === 1) {
        say(r.errors[0]!.message, 'bad');
        if (r.log.trim()) details('Details for your teacher', r.log);
        return;
      }
      say(r.errors.length === 1 ? 'There is a problem in the program:' : `There are ${r.errors.length} problems in the program:`, 'bad');
      for (const e of r.errors) {
        const li = document.createElement('li');
        if (e.line > 0) {
          const jump = document.createElement('button');
          jump.type = 'button';
          jump.textContent = `Line ${e.line}`;
          jump.addEventListener('click', () => els.onJump(e.line, e.col));
          li.append(jump);
        }
        li.append(e.message);
        els.errors.append(li);
      }
      if (r.log.trim()) details('Details for your teacher', r.log);
    },
  };
}
