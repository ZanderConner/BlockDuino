// Pure helpers for the serial monitor and plotter.

import type { Expr, Program, Stmt } from '../ast/types';

/** Turns a stream of bytes into text lines (handles \n, \r\n, \r and split UTF-8). */
export class LineBuffer {
  private decoder = new TextDecoder();
  private afterCR = false;
  partial = '';

  constructor(private maxLine = 1000) {}

  push(bytes: Uint8Array): string[] {
    const lines: string[] = [];
    for (const ch of this.decoder.decode(bytes, { stream: true })) {
      if (ch === '\n' && this.afterCR) {
        this.afterCR = false;
        continue; // second half of \r\n
      }
      this.afterCR = ch === '\r';
      if (ch === '\n' || ch === '\r') {
        lines.push(this.partial);
        this.partial = '';
      } else {
        this.partial += ch;
        if (this.partial.length >= this.maxLine) {
          lines.push(this.partial);
          this.partial = '';
        }
      }
    }
    return lines;
  }
}

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

/**
 * One line in the Arduino Serial Plotter format: numbers separated by spaces,
 * tabs or commas, each optionally labelled ("temp:21.5"). Null if the line is
 * not plottable (ordinary text).
 */
export function parsePlotLine(line: string): [label: string, value: number][] | null {
  const tokens = line.replace(/:\s+/g, ':').split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) return null;
  const out: [string, number][] = [];
  for (const [i, t] of tokens.entries()) {
    const colon = t.lastIndexOf(':');
    const label = colon > 0 ? t.slice(0, colon) : `value ${i + 1}`;
    const num = colon > 0 ? t.slice(colon + 1) : t;
    if (!NUMBER.test(num)) return null;
    out.push([label, Number(num)]);
  }
  return out;
}

/** The last `max` points of each plotted series, aligned by sample. */
export class PlotSeries {
  readonly series = new Map<string, number[]>();
  private samples = 0;

  constructor(private max = 300) {}

  add(values: [string, number][]): void {
    const seen = new Set<string>();
    for (const [label, v] of values) {
      seen.add(label);
      let s = this.series.get(label);
      if (!s) {
        s = Array<number>(Math.min(this.samples, this.max)).fill(NaN);
        this.series.set(label, s);
      }
      s.push(v);
    }
    for (const [label, s] of this.series) if (!seen.has(label)) s.push(NaN);
    this.samples++;
    for (const s of this.series.values()) if (s.length > this.max) s.splice(0, s.length - this.max);
  }

  clear(): void {
    this.series.clear();
    this.samples = 0;
  }

  /** [min, max] over every visible point; [0, 1] when empty. */
  range(): [number, number] {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of this.series.values()) {
      for (const v of s) {
        if (Number.isNaN(v)) continue;
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    return lo === Infinity ? [0, 1] : [lo, hi];
  }
}

/** The baud rate the sketch talks at: its Serial.begin(...) argument, else 9600. */
export function sketchBaud(p: Program): number {
  const fromExpr = (e: Expr | undefined): number | undefined =>
    e?.kind === 'num' ? parseInt(e.text, 10) || undefined : undefined;
  const walk = (stmts: Stmt[]): number | undefined => {
    for (const s of stmts) {
      if (s.kind === 'expr' && s.expr.kind === 'call' && s.expr.callee === 'Serial.begin') {
        const baud = fromExpr(s.expr.args[0]);
        if (baud) return baud;
      }
      const inner =
        s.kind === 'if' ? walk([...s.then, ...(s.else ?? [])]) : s.kind === 'while' || s.kind === 'for' ? walk(s.body) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  return walk(p.setup) ?? walk(p.loop) ?? p.functions.map((f) => walk(f.body)).find(Boolean) ?? 9600;
}
