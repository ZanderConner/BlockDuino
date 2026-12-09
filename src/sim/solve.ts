// The circuit solver: a simple netlist (no SPICE). Each net is either driven
// (by an Uno output pin, GND, 5V, or a sensor's output) or floating. A
// resistor passes a driven level to the net on its other side as a weak drive,
// which is enough for LEDs with series resistors and pull-up/down buttons.

import type { PinReport } from './cpu.worker';
import { canonicalUnoPin, PARTS, unoPinNumber, type PartType } from './parts/catalog';
import type { Circuit } from './sim';

export type PartView =
  | { kind: 'led'; brightness: number }
  | { kind: 'rgb'; r: number; g: number; b: number }
  | { kind: 'servo'; angle: number | null }
  | { kind: 'buzzer'; freq: number }
  | { kind: '7segment'; segments: number[] }
  | { kind: 'none' };

/** What the circuit does to an Uno input pin. */
export type PinInput = { digital: boolean | null; volts?: number };

export type Solution = {
  /** Input for every Uno pin (0-19) that the sketch is not using as an output. */
  inputs: Map<number, PinInput>;
  parts: Map<string, PartView>;
  /** Distance sensors, simulated cycle-accurately in the CPU worker. */
  ultrasonic: { id: string; trig: number; echo: number; cm: number }[];
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Node id "part:pin" with pins that are joined inside a part folded together.
 * wokwi convention: same name before a dot (button 1.l/1.r, 7-segment COM.1/COM.2).
 */
export function nodeId(ref: string): string {
  const [part, pin = ''] = ref.split(/:(.*)/s);
  if (part === 'uno') return `uno:${canonicalUnoPin(pin)}`;
  return `${part}:${pin.replace(/\.[^.]*$/, '')}`;
}

export class Netlist {
  private parent = new Map<string, string>();
  readonly resistors: { a: string; b: string; ohms: number; id: string }[] = [];

  constructor(readonly circuit: Circuit, pressed: (partId: string) => boolean) {
    for (const w of circuit.wires) this.union(w.from, w.to);
    for (const p of circuit.parts) {
      if (p.type === 'pushbutton' && pressed(p.id)) this.union(`${p.id}:1`, `${p.id}:2`);
    }
    for (const p of circuit.parts) {
      if (p.type !== 'resistor') continue;
      const ohms = Number((p.props as { value?: number }).value ?? 220);
      this.resistors.push({ id: p.id, a: this.find(`${p.id}:1`), b: this.find(`${p.id}:2`), ohms });
    }
  }

  find(ref: string): string {
    const id = nodeId(ref);
    let root = id;
    while (this.parent.has(root) && this.parent.get(root) !== root) root = this.parent.get(root)!;
    if (!this.parent.has(id)) this.parent.set(id, id);
    // path compression
    let cur = id;
    while (this.parent.get(cur) !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }

  /** All node ids in the same net as `id`. */
  members(id: string): string[] {
    const root = this.find(id);
    return [...this.parent.keys()].filter((k) => this.find(k) === root);
  }
}

/** Light sensor module: AO voltage for a light level 0-100 % (brighter = lower, like the real module). */
export function lightSensorVolts(lightPct: number, vcc = 5): number {
  const lux = Math.pow(10, (clamp01(lightPct / 100) * 4)); // 1 .. 10,000 lux
  const ldr = 50_000 * Math.pow(lux / 10, -0.7); // ~50 kΩ at 10 lux
  return (vcc * ldr) / (ldr + 10_000);
}

export function solve(circuit: Circuit, inputs: Map<string, number>, pins: PinReport[]): Solution {
  const pressed = (id: string) => (inputs.get(id) ?? 0) >= 0.5;
  const net = new Netlist(circuit, pressed);
  const partById = new Map(circuit.parts.map((p) => [p.id, p]));
  const value = (id: string) => inputs.get(id) ?? PARTS[partById.get(id)!.type as PartType]?.input?.initial ?? 0;

  /**
   * Strong voltage on a net, from anything but `except` (an Uno pin number).
   * `avg` = time-averaged (PWM duty) for drawing; else the level right now.
   */
  function strong(n: string, avg: boolean, except?: number): number | undefined {
    for (const m of net.members(n)) {
      const [part, pin] = m.split(/:(.*)/s) as [string, string];
      if (part === 'uno') {
        if (pin === 'GND') return 0;
        if (pin === '5V') return 5;
        if (pin === '3.3V') return 3.3;
        const num = unoPinNumber(pin);
        if (num === undefined || num === except) continue;
        const r = pins[num];
        if (r?.mode === 'output') return avg ? 5 * r.duty : r.high ? 5 : 0;
        continue;
      }
      const p = partById.get(part);
      if (!p) continue;
      if (p.type === 'potentiometer' && pin === 'SIG') {
        const vcc = railOf(p.id, 'VCC', 5);
        const gnd = railOf(p.id, 'GND', 0);
        return gnd + ((vcc - gnd) * value(p.id)) / 1023;
      }
      if (p.type === 'photoresistor' && (pin === 'AO' || pin === 'DO')) {
        const ao = lightSensorVolts(value(p.id), railOf(p.id, 'VCC', 5));
        return pin === 'AO' ? ao : ao > 2.5 ? 5 : 0;
      }
    }
    return undefined;
  }

  /** A sensor's supply pin voltage, assuming the usual rail when it is not wired. */
  function railOf(partId: string, pin: string, fallback: number): number {
    const n = net.find(`${partId}:${pin}`);
    for (const m of net.members(n)) {
      if (m === 'uno:5V') return 5;
      if (m === 'uno:3.3V') return 3.3;
      if (m === 'uno:GND') return 0;
    }
    return fallback;
  }

  function voltage(n: string, avg: boolean, except?: number): number | undefined {
    const s = strong(n, avg, except);
    if (s !== undefined) return s;
    for (const r of net.resistors) {
      const root = net.find(n);
      const other = r.a === root ? r.b : r.b === root ? r.a : undefined;
      if (other === undefined) continue;
      const v = strong(other, avg, except);
      if (v !== undefined) return v; // weak: through the resistor
    }
    return undefined;
  }

  const V = (partId: string, pin: string) => voltage(net.find(`${partId}:${pin}`), true);
  const unoPinIn = (partId: string, pin: string): number | undefined => {
    for (const m of net.members(net.find(`${partId}:${pin}`))) {
      if (!m.startsWith('uno:')) continue;
      const num = unoPinNumber(m.slice(4));
      if (num !== undefined) return num;
    }
    return undefined;
  };

  // ── parts ───────────────────────────────────────────────────
  const parts = new Map<string, PartView>();
  const ultrasonic: Solution['ultrasonic'] = [];
  for (const p of circuit.parts) {
    const props = p.props as { common?: string };
    const anode = props.common === 'anode';
    switch (p.type as PartType) {
      case 'led': {
        const a = V(p.id, 'A');
        const c = V(p.id, 'C');
        parts.set(p.id, { kind: 'led', brightness: a === undefined || c === undefined ? 0 : round3(clamp01((a - c) / 5)) });
        break;
      }
      case 'rgb-led': {
        const com = V(p.id, 'COM');
        const ch = (pin: string) => {
          const v = V(p.id, pin);
          if (v === undefined || com === undefined) return 0;
          return round3(clamp01((anode ? com - v : v - com) / 5));
        };
        parts.set(p.id, { kind: 'rgb', r: ch('R'), g: ch('G'), b: ch('B') });
        break;
      }
      case 'servo': {
        const pin = unoPinIn(p.id, 'PWM');
        const r = pin === undefined ? undefined : pins[pin];
        let angle: number | null = null;
        if (r?.mode === 'output' && r.duty > 0 && r.duty < 0.2) {
          const us = r.duty * 20_000; // Servo library: one pulse every 20 ms
          angle = Math.round(Math.min(180, Math.max(0, ((us - 544) / (2400 - 544)) * 180)));
        }
        parts.set(p.id, { kind: 'servo', angle });
        break;
      }
      case 'buzzer': {
        let freq = 0;
        for (const [leg, other] of [['1', '2'], ['2', '1']] as const) {
          const pin = unoPinIn(p.id, leg);
          const r = pin === undefined ? undefined : pins[pin];
          if (r?.mode === 'output' && r.freq > 0 && V(p.id, other) !== undefined) freq = Math.max(freq, r.freq);
        }
        parts.set(p.id, { kind: 'buzzer', freq: Math.round(freq) });
        break;
      }
      case '7segment': {
        const com = V(p.id, 'COM');
        const segments = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'].map((s) => {
          const v = V(p.id, s);
          if (v === undefined || com === undefined) return 0;
          return (anode ? com - v : v - com) > 1.5 ? 1 : 0;
        });
        parts.set(p.id, { kind: '7segment', segments });
        break;
      }
      case 'ultrasonic': {
        const trig = unoPinIn(p.id, 'TRIG');
        const echo = unoPinIn(p.id, 'ECHO');
        if (trig !== undefined && echo !== undefined) ultrasonic.push({ id: p.id, trig, echo, cm: value(p.id) });
        parts.set(p.id, { kind: 'none' });
        break;
      }
      default:
        parts.set(p.id, { kind: 'none' });
    }
  }

  // ── Uno inputs ──────────────────────────────────────────────
  const echoPins = new Set(ultrasonic.map((u) => u.echo));
  const result = new Map<number, PinInput>();
  for (let pin = 0; pin < 20; pin++) {
    if (pins[pin]?.mode === 'output' || echoPins.has(pin)) continue;
    const n = net.find(`uno:${pin < 14 ? pin : `A${pin - 14}`}`);
    const v = voltage(n, false, pin);
    if (v === undefined) {
      result.set(pin, { digital: null });
      continue;
    }
    const analogSource = net.members(n).some((m) => /:(SIG|AO)$/.test(m));
    result.set(pin, analogSource ? { digital: v > 2.5, volts: v } : { digital: v > 2.5 });
  }

  return { inputs: result, parts, ultrasonic };
}
