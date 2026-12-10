/// <reference lib="webworker" />
// Simulator worker: runs UnoMachine in time slices so the page stays smooth,
// and reports pin levels, PWM duty and serial output about 30 times a second.

import { CPU_HZ, UnoMachine } from './uno';

export type SimRequest =
  | { type: 'start'; hex: string }
  | { type: 'stop' }
  | { type: 'reset' }
  | { type: 'input'; pin: number; high: boolean | null }
  | { type: 'analog'; channel: number; volts: number }
  | { type: 'serial'; bytes: Uint8Array }
  | { type: 'ultrasonic'; sensors: { trig: number; echo: number; cm: number }[] };

export type PinReport = { pin: number; high: boolean; duty: number; freq: number; mode: 'output' | 'input' | 'input-pullup' };
export type SimReply =
  | { type: 'frame'; pins: PinReport[]; serial: number[]; millis: number; speed: number }
  | { type: 'error'; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const SLICE_MS = 10;
const REPORT_MS = 33;
const MAX_CYCLES_PER_SLICE = CPU_HZ / 20; // never block the worker for long if we fall behind

let uno: UnoMachine | undefined;
let hex = '';
let running = false;
let serialOut: number[] = [];
let lastReport = 0;
let realStart = 0;
let simStart = 0;
let speed = 1;
let lastSample = { real: 0, sim: 0 };
let inputs = new Map<number, boolean | null>();
let analog = new Map<number, number>();
let sensors: { trig: number; echo: number; cm: number }[] = [];

function boot() {
  uno = new UnoMachine(hex);
  uno.onSerial((b) => serialOut.push(b));
  for (const [pin, high] of inputs) uno.setInput(pin, high);
  for (const [ch, v] of analog) uno.setAnalog(ch, v);
  applySensors();
  realStart = performance.now();
  simStart = 0;
  speed = 1;
  lastSample = { real: realStart, sim: 0 };
}

function applySensors() {
  uno?.setUltrasonic(sensors.map((s) => ({ trig: s.trig, echo: s.echo, cm: () => s.cm })));
}

function report(force = false) {
  if (!uno) return;
  const now = performance.now();
  if (!force && now - lastReport < REPORT_MS) return;
  lastReport = now;
  const pins: PinReport[] = [];
  const window = (CPU_HZ / 1000) * 20; // 20 ms: smooth enough for LED brightness
  for (let pin = 0; pin < 20; pin++) {
    pins.push({ pin, high: uno.isHigh(pin), duty: uno.duty(pin, window), freq: uno.frequency(pin, window), mode: uno.pinMode(pin) });
  }
  // Smoothed speed over recent reports (not since start, which lags).
  const dReal = now - lastSample.real;
  if (dReal >= 250) {
    const instant = (uno.millis - lastSample.sim) / dReal;
    speed = speed * 0.6 + instant * 0.4;
    lastSample = { real: now, sim: uno.millis };
  }
  scope.postMessage({ type: 'frame', pins, serial: serialOut, millis: uno.millis, speed } satisfies SimReply);
  serialOut = [];
}

function slice() {
  if (!running || !uno) return;
  const t0 = performance.now();
  try {
    // Run as many cycles as real time has passed since we started (capped).
    const target = ((t0 - realStart) / 1000) * CPU_HZ;
    const behind = target - (uno.cpu.cycles - simStart * (CPU_HZ / 1000));
    uno.run(Math.max(0, Math.min(behind, MAX_CYCLES_PER_SLICE)));
    report();
  } catch (err) {
    running = false;
    scope.postMessage({ type: 'error', message: String((err as Error).message ?? err) } satisfies SimReply);
    return;
  }
  const spent = performance.now() - t0;
  setTimeout(slice, Math.max(0, SLICE_MS - spent));
}

scope.addEventListener('message', (e: MessageEvent<SimRequest>) => {
  const m = e.data;
  switch (m.type) {
    case 'start':
      hex = m.hex;
      inputs = new Map();
      analog = new Map();
      sensors = [];
      boot();
      running = true;
      slice();
      break;
    case 'reset':
      if (!hex) return;
      boot();
      report(true);
      break;
    case 'stop':
      running = false;
      break;
    case 'input':
      inputs.set(m.pin, m.high);
      uno?.setInput(m.pin, m.high);
      break;
    case 'analog':
      analog.set(m.channel, m.volts);
      uno?.setAnalog(m.channel, m.volts);
      break;
    case 'serial':
      uno?.serialInput(m.bytes);
      break;
    case 'ultrasonic': {
      // Same wiring: just update distances (keeps an echo in flight intact).
      const same = m.sensors.length === sensors.length && m.sensors.every((s, i) => s.trig === sensors[i]!.trig && s.echo === sensors[i]!.echo);
      if (same) m.sensors.forEach((s, i) => (sensors[i]!.cm = s.cm));
      else {
        sensors = m.sensors.map((s) => ({ ...s }));
        applySensors();
      }
      break;
    }
  }
});
