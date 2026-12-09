import { describe, expect, it } from 'vitest';
import { emptyProgram, type Program } from '../../src/ast/types';
import { LineBuffer, parsePlotLine, PlotSeries, sketchBaud } from '../../src/serial/parse';

const enc = (s: string) => new TextEncoder().encode(s);

describe('LineBuffer', () => {
  it('splits a byte stream into lines on \\n, \\r\\n and \\r', () => {
    const lb = new LineBuffer();
    expect(lb.push(enc('Hel'))).toEqual([]);
    expect(lb.push(enc('lo\r\nWorld\nA\rB'))).toEqual(['Hello', 'World', 'A']);
    expect(lb.partial).toBe('B');
    expect(lb.push(enc('\n'))).toEqual(['B']);
  });

  it('does not split a \\r\\n that arrives in two chunks into two lines', () => {
    const lb = new LineBuffer();
    expect(lb.push(enc('x\r'))).toEqual(['x']);
    expect(lb.push(enc('\ny\n'))).toEqual(['y']);
  });

  it('decodes UTF-8 split across chunks', () => {
    const lb = new LineBuffer();
    const bytes = enc('é\n');
    expect(lb.push(bytes.subarray(0, 1))).toEqual([]);
    expect(lb.push(bytes.subarray(1))).toEqual(['é']);
  });

  it('breaks very long lines so the monitor never stalls', () => {
    const lb = new LineBuffer(10);
    expect(lb.push(enc('0123456789abc'))).toEqual(['0123456789']);
    expect(lb.partial).toBe('abc');
  });
});

describe('parsePlotLine (Arduino Serial Plotter format)', () => {
  it('reads plain numbers as value 1, value 2, …', () => {
    expect(parsePlotLine('12 3.5,-4\t7')).toEqual([['value 1', 12], ['value 2', 3.5], ['value 3', -4], ['value 4', 7]]);
  });

  it('reads label:value pairs', () => {
    expect(parsePlotLine('temp:21.5 light:300')).toEqual([['temp', 21.5], ['light', 300]]);
    expect(parsePlotLine('temp: 21.5, light: 300')).toEqual([['temp', 21.5], ['light', 300]]);
  });

  it('ignores lines that are not numbers', () => {
    expect(parsePlotLine('Hello world')).toBeNull();
    expect(parsePlotLine('')).toBeNull();
    expect(parsePlotLine('Button pressed 3 times')).toBeNull();
  });
});

describe('PlotSeries', () => {
  it('keeps the last N points per series', () => {
    const s = new PlotSeries(3);
    for (let i = 1; i <= 5; i++) s.add([['a', i]]);
    expect(s.series.get('a')).toEqual([3, 4, 5]);
  });

  it('pads series that start later so all line up', () => {
    const s = new PlotSeries(10);
    s.add([['a', 1]]);
    s.add([['a', 2], ['b', 9]]);
    expect(s.series.get('b')).toEqual([NaN, 9]);
    expect(s.range()).toEqual([1, 9]);
  });
});

describe('sketchBaud', () => {
  const withBegin = (arg: string): Program => ({
    ...emptyProgram(),
    setup: [{ kind: 'expr', expr: { kind: 'call', callee: 'Serial.begin', args: [{ kind: 'num', text: arg }] } }],
  });

  it('uses the rate from Serial.begin in the program', () => {
    expect(sketchBaud(withBegin('115200'))).toBe(115200);
    expect(sketchBaud(withBegin('9600'))).toBe(9600);
  });

  it('falls back to 9600, the usual Arduino rate', () => {
    expect(sketchBaud(emptyProgram())).toBe(9600);
    expect(sketchBaud(withBegin('9600L'))).toBe(9600);
  });
});
