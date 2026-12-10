import { describe, expect, it } from 'vitest';
import type { PinReport } from '../../src/sim/cpu.worker';
import type { Circuit } from '../../src/sim/sim';
import { solve } from '../../src/sim/solve';

type Wire = [string, string];
function circuit(parts: [id: string, type: string, props?: object][], wires: Wire[]): Circuit {
  return {
    version: 1,
    parts: parts.map(([id, type, props]) => ({ id, type, x: 0, y: 0, props: props ?? {} })),
    wires: wires.map(([from, to]) => ({ from, to, color: 'green' })),
  };
}

/** Pin frame: every pin an input, except the ones given. */
function pins(over: Record<number, Partial<PinReport>> = {}): PinReport[] {
  return Array.from({ length: 20 }, (_, pin) => ({ pin, high: false, duty: 0, freq: 0, mode: 'input' as const, ...over[pin] }));
}
const out = (high: boolean, duty = high ? 1 : 0, freq = 0): Partial<PinReport> => ({ mode: 'output', high, duty, freq });

describe('solve: outputs to parts', () => {
  const ledOn13 = circuit([['led1', 'led'], ['r1', 'resistor']], [['led1:A', 'uno:13'], ['led1:C', 'r1:1'], ['r1:2', 'uno:GND.1']]);

  it('lights an LED (through its resistor) when its pin is HIGH', () => {
    expect(solve(ledOn13, new Map(), pins({ 13: out(true) })).parts.get('led1')).toEqual({ kind: 'led', brightness: 1 });
    expect(solve(ledOn13, new Map(), pins({ 13: out(false) })).parts.get('led1')).toEqual({ kind: 'led', brightness: 0 });
  });

  it('dims an LED with PWM', () => {
    const view = solve(ledOn13, new Map(), pins({ 9: out(true, 0.25) }));
    expect(view.parts.get('led1')).toEqual({ kind: 'led', brightness: 0 }); // wrong pin
    const on9 = circuit([['led1', 'led']], [['led1:A', 'uno:9'], ['led1:C', 'uno:GND.2']]);
    expect(solve(on9, new Map(), pins({ 9: out(true, 0.25) })).parts.get('led1')).toEqual({ kind: 'led', brightness: 0.25 });
  });

  it('keeps a backwards LED dark', () => {
    const backwards = circuit([['led1', 'led']], [['led1:C', 'uno:13'], ['led1:A', 'uno:GND.1']]);
    expect(solve(backwards, new Map(), pins({ 13: out(true) })).parts.get('led1')).toEqual({ kind: 'led', brightness: 0 });
  });

  it('lights an LED wired from 5V to a pin when the pin is LOW', () => {
    const sink = circuit([['led1', 'led']], [['led1:A', 'uno:5V'], ['led1:C', 'uno:7']]);
    expect(solve(sink, new Map(), pins({ 7: out(false) })).parts.get('led1')).toEqual({ kind: 'led', brightness: 1 });
  });

  it('mixes an RGB LED from three PWM pins', () => {
    const c = circuit([['rgb', 'rgb-led']], [['rgb:R', 'uno:9'], ['rgb:G', 'uno:10'], ['rgb:B', 'uno:11'], ['rgb:COM', 'uno:GND.1']]);
    const v = solve(c, new Map(), pins({ 9: out(true, 1), 10: out(true, 0.5), 11: out(false, 0) }));
    expect(v.parts.get('rgb')).toEqual({ kind: 'rgb', r: 1, g: 0.5, b: 0 });
  });

  it('turns a servo to the angle its pulse width means', () => {
    const c = circuit([['s1', 'servo']], [['s1:PWM', 'uno:9'], ['s1:V+', 'uno:5V'], ['s1:GND', 'uno:GND.1']]);
    const pulse = (us: number) => pins({ 9: { mode: 'output', high: false, duty: us / 20000, freq: 50 } });
    expect(solve(c, new Map(), pulse(544)).parts.get('s1')).toEqual({ kind: 'servo', angle: 0 });
    expect(solve(c, new Map(), pulse(1472)).parts.get('s1')).toEqual({ kind: 'servo', angle: 90 });
    expect(solve(c, new Map(), pulse(2400)).parts.get('s1')).toEqual({ kind: 'servo', angle: 180 });
  });

  it('plays a buzzer at the tone() frequency', () => {
    const c = circuit([['bz', 'buzzer']], [['bz:2', 'uno:8'], ['bz:1', 'uno:GND.1']]);
    expect(solve(c, new Map(), pins({ 8: out(true, 0.5, 440) })).parts.get('bz')).toEqual({ kind: 'buzzer', freq: 440 });
    expect(solve(c, new Map(), pins({ 8: out(false) })).parts.get('bz')).toEqual({ kind: 'buzzer', freq: 0 });
  });

  it('lights 7-segment segments wired to HIGH pins (common cathode)', () => {
    const segs = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const c = circuit([['d', '7segment']], [...segs.map((s, i) => [`d:${s}`, `uno:${i + 2}`] as Wire), ['d:COM', 'uno:GND.1']]);
    // digit 1 = segments B and C
    const v = solve(c, new Map(), pins({ 2: out(false), 3: out(true), 4: out(true), 5: out(false), 6: out(false), 7: out(false), 8: out(false) }));
    expect(v.parts.get('d')).toEqual({ kind: '7segment', segments: [0, 1, 1, 0, 0, 0, 0, 0] });
  });
});

describe('solve: parts to inputs', () => {
  it('a button from a pin to GND reads LOW when pressed and floats when released', () => {
    const c = circuit([['b1', 'pushbutton']], [['b1:1.l', 'uno:2'], ['b1:2.r', 'uno:GND.1']]);
    expect(solve(c, new Map([['b1', 0]]), pins()).inputs.get(2)).toEqual({ digital: null });
    expect(solve(c, new Map([['b1', 1]]), pins()).inputs.get(2)).toEqual({ digital: false });
  });

  it('a button to 5V with a pull-down resistor reads LOW released, HIGH pressed', () => {
    const c = circuit(
      [['b1', 'pushbutton'], ['r1', 'resistor', { value: 10000 }]],
      [['b1:1.l', 'uno:2'], ['b1:2.l', 'uno:5V'], ['r1:1', 'uno:2'], ['r1:2', 'uno:GND.1']],
    );
    expect(solve(c, new Map([['b1', 0]]), pins()).inputs.get(2)).toEqual({ digital: false });
    expect(solve(c, new Map([['b1', 1]]), pins()).inputs.get(2)).toEqual({ digital: true });
  });

  it('a potentiometer gives a voltage on an analog pin', () => {
    const c = circuit([['p', 'potentiometer']], [['p:SIG', 'uno:A0'], ['p:VCC', 'uno:5V'], ['p:GND', 'uno:GND.3']]);
    const v = solve(c, new Map([['p', 1023]]), pins()).inputs.get(14)!;
    expect(v.volts).toBeCloseTo(5);
    expect(solve(c, new Map([['p', 0]]), pins()).inputs.get(14)!.volts).toBeCloseTo(0);
    expect(solve(c, new Map([['p', 512]]), pins()).inputs.get(14)!.volts).toBeCloseTo(2.5, 1);
  });

  it('the light sensor module: more light, lower AO voltage; DO goes LOW when bright', () => {
    const c = circuit([['ls', 'photoresistor']], [['ls:AO', 'uno:A1'], ['ls:DO', 'uno:7'], ['ls:VCC', 'uno:5V'], ['ls:GND', 'uno:GND.1']]);
    const dark = solve(c, new Map([['ls', 0]]), pins());
    const bright = solve(c, new Map([['ls', 100]]), pins());
    expect(dark.inputs.get(15)!.volts!).toBeGreaterThan(4);
    expect(bright.inputs.get(15)!.volts!).toBeLessThan(1);
    expect(dark.inputs.get(7)).toEqual({ digital: true });
    expect(bright.inputs.get(7)).toEqual({ digital: false });
  });

  it('never drives a pin the sketch uses as an output', () => {
    const c = circuit([['b1', 'pushbutton']], [['b1:1.l', 'uno:2'], ['b1:2.l', 'uno:GND.1']]);
    expect(solve(c, new Map([['b1', 1]]), pins({ 2: out(true) })).inputs.has(2)).toBe(false);
  });

  it('finds the distance sensor TRIG and ECHO pins for the CPU worker', () => {
    const c = circuit([['us', 'ultrasonic']], [['us:TRIG', 'uno:9'], ['us:ECHO', 'uno:10'], ['us:VCC', 'uno:5V'], ['us:GND', 'uno:GND.1']]);
    expect(solve(c, new Map([['us', 42]]), pins()).ultrasonic).toEqual([{ id: 'us', trig: 9, echo: 10, cm: 42 }]);
  });
});
