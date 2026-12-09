// The strip under the C++ view: compiler loading bar, results and errors.

import { FLASH_BUDGET, RAM_BYTES } from '../compile/toolchain';
import type { CompileResult } from '../compile/types';

const n = (x: number) => x.toLocaleString('en-US');
const pct = (a: number, b: number) => Math.round((a / b) * 100);

export function createOutput(els: {
  progress: HTMLElement;
  bar: HTMLElement;
  text: HTMLElement;
  errors: HTMLElement;
  onJump: (line: number, col: number) => void;
}) {
  const say = (message: string, tone: 'ok' | 'bad' | '' = '') => {
    els.text.textContent = message;
    els.text.className = `output-text ${tone}`;
  };

  return {
    progress(loaded: number, total: number) {
      els.progress.hidden = false;
      els.bar.style.width = `${pct(loaded, total)}%`;
      say(`Getting the compiler ready… ${pct(loaded, total)}%`);
    },
    ready() {
      els.progress.hidden = true;
      say('');
    },
    message(text: string, tone: 'ok' | 'bad' | '' = '') {
      els.progress.hidden = true;
      els.errors.replaceChildren();
      say(text, tone);
    },
    result(r: CompileResult) {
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
        }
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
      if (r.log.trim()) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Details for your teacher';
        const pre = document.createElement('pre');
        pre.textContent = r.log;
        details.append(summary, pre);
        const li = document.createElement('li');
        li.className = 'output-log';
        li.append(details);
        els.errors.append(li);
      }
    },
  };
}
