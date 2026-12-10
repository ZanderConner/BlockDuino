import { describe, expect, it } from 'vitest';
import type { SimReply, SimRequest } from '../../src/sim/cpu.worker';
import { emptyCircuit, startSimWith } from '../../src/sim/sim';

class FakeWorker {
  sent: SimRequest[] = [];
  terminated = false;
  private l: ((e: { data: SimReply }) => void)[] = [];
  postMessage(m: SimRequest) {
    this.sent.push(m);
  }
  addEventListener(_t: 'message', cb: (e: { data: SimReply }) => void) {
    this.l.push(cb);
  }
  terminate() {
    this.terminated = true;
  }
  reply(m: SimReply) {
    for (const cb of this.l) cb({ data: m });
  }
}

const frame = (over: Partial<Extract<SimReply, { type: 'frame' }>> = {}): SimReply => ({
  type: 'frame',
  pins: Array.from({ length: 20 }, (_, pin) => ({ pin, high: false, duty: 0, freq: 0, mode: 'input' as const })),
  serial: [],
  millis: 0,
  speed: 1,
  ...over,
});

describe('startSim', () => {
  it('starts the worker with the compiled .hex', () => {
    const w = new FakeWorker();
    startSimWith(() => w, ':00000001FF', emptyCircuit());
    expect(w.sent[0]).toEqual({ type: 'start', hex: ':00000001FF' });
  });

  it('passes simulated serial output to onSerial and pin frames to onPins', () => {
    const w = new FakeWorker();
    const sim = startSimWith(() => w, ':00000001FF', emptyCircuit());
    const got: number[][] = [];
    const pins: boolean[] = [];
    sim.onSerial((b) => got.push([...b]));
    sim.onPins((p) => pins.push(p[13]!.high));
    w.reply(frame({ serial: [104, 105], speed: 0.8 }));
    const lit = frame();
    if (lit.type === 'frame') lit.pins[13] = { pin: 13, high: true, duty: 1, freq: 0, mode: 'output' };
    w.reply(lit);
    expect(got).toEqual([[104, 105]]);
    expect(pins).toEqual([false, true]);
    expect(sim.speed()).toBe(1);
  });

  it('reports how fast it runs compared to a real Uno', () => {
    const w = new FakeWorker();
    const sim = startSimWith(() => w, ':00000001FF', emptyCircuit());
    w.reply(frame({ speed: 0.62 }));
    expect(sim.speed()).toBe(0.62);
  });

  it('reset, stop and input go to the worker; stop ends it', () => {
    const w = new FakeWorker();
    const sim = startSimWith(() => w, ':00000001FF', emptyCircuit());
    sim.reset();
    sim.setPinInput(2, false);
    sim.sendSerial(new Uint8Array([65]));
    sim.stop();
    expect(w.sent.map((m) => m.type)).toEqual(['start', 'reset', 'input', 'serial', 'stop']);
    expect(w.terminated).toBe(true);
  });

  it('pressing a wired button drives its pin; releasing lets it float', () => {
    const w = new FakeWorker();
    const circuit = {
      version: 1 as const,
      parts: [{ id: 'b1', type: 'pushbutton', x: 0, y: 0, props: {} }],
      wires: [{ from: 'b1:1.l', to: 'uno:2', color: 'green' }, { from: 'b1:2.l', to: 'uno:GND.1', color: 'black' }],
    };
    const sim = startSimWith(() => w, ':00000001FF', circuit);
    const inputs = () => w.sent.filter((m) => m.type === 'input' && m.pin === 2);
    expect(inputs()).toEqual([]); // released: floats, like every pin after reset
    sim.setInput('b1', 1);
    expect(inputs().at(-1)).toEqual({ type: 'input', pin: 2, high: false });
    sim.setInput('b1', 0);
    expect(inputs().at(-1)).toEqual({ type: 'input', pin: 2, high: null });
    const before = w.sent.length;
    w.reply(frame()); // nothing changed: no new messages
    expect(w.sent.length).toBe(before);
  });

  it('turns pin frames into part views (an LED on pin 13)', () => {
    const w = new FakeWorker();
    const circuit = {
      version: 1 as const,
      parts: [{ id: 'led1', type: 'led', x: 0, y: 0, props: {} }],
      wires: [{ from: 'led1:A', to: 'uno:13', color: 'red' }, { from: 'led1:C', to: 'uno:GND.1', color: 'black' }],
    };
    const sim = startSimWith(() => w, ':00000001FF', circuit);
    const seen: number[] = [];
    sim.onParts((views) => {
      const v = views.get('led1');
      if (v?.kind === 'led') seen.push(v.brightness);
    });
    const lit = frame();
    if (lit.type === 'frame') lit.pins[13] = { pin: 13, high: true, duty: 1, freq: 0, mode: 'output' };
    w.reply(lit);
    expect(seen).toEqual([1]);
  });
});
