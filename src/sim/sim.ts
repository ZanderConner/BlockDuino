// startSim(hex, circuit) from ARCHITECTURE.md. The CPU runs in a worker; the
// main thread only renders what it reports.

import type { PinReport, SimReply, SimRequest } from './cpu.worker';
import { solve, type PartView, type PinInput } from './solve';

/** The wiring on the Simulator tab. Kept in memory only (ADR-0007). */
export type Circuit = {
  version: 1;
  parts: { id: string; type: string; x: number; y: number; props: object }[];
  wires: { from: string; to: string; color: string }[];
};

export const emptyCircuit = (): Circuit => ({ version: 1, parts: [], wires: [] });

export interface SimHandle {
  stop(): void;
  reset(): void;
  onSerial(cb: (bytes: Uint8Array) => void): void;
  /** A part's student input: button 0/1, knob 0-1023, light 0-100 %, distance in cm. */
  setInput(partId: string, value: number): void;
  /** The circuit changed while running (a wire added, a part moved). */
  setCircuit(circuit: Circuit): void;
  /** What every part shows right now (LED brightness, servo angle, …). */
  onParts(cb: (views: Map<string, PartView>) => void): void;
  /** Simulated speed relative to a real Uno (1 = real time). */
  speed(): number;
  // Beyond the architecture's minimum:
  onPins(cb: (pins: PinReport[]) => void): void;
  onError(cb: (message: string) => void): void;
  setPinInput(pin: number, high: boolean | null): void;
  setAnalog(channel: number, volts: number): void;
  sendSerial(bytes: Uint8Array): void;
  readonly millis: number;
}

export interface SimWorkerLike {
  postMessage(m: SimRequest): void;
  addEventListener(type: 'message', cb: (e: { data: SimReply }) => void): void;
  terminate(): void;
}

export function startSimWith(makeWorker: () => SimWorkerLike, hex: string, circuit: Circuit): SimHandle {
  const w = makeWorker();
  const serialCbs: ((b: Uint8Array) => void)[] = [];
  const pinCbs: ((p: PinReport[]) => void)[] = [];
  const errorCbs: ((m: string) => void)[] = [];
  const partCbs: ((v: Map<string, PartView>) => void)[] = [];
  let speed = 1;
  let millis = 0;
  let current = circuit;
  const partInputs = new Map<string, number>();
  /** After reset every pin is an input and floats. */
  let pins: PinReport[] = Array.from({ length: 20 }, (_, pin) => ({ pin, high: false, duty: 0, freq: 0, mode: 'input' as const }));
  const sentInputs = new Map<number, string>();
  let sentSensors = '[]';

  /** Re-solve the circuit and send the worker only what changed. */
  function update() {
    const sol = solve(current, partInputs, pins);
    for (let pin = 0; pin < 20; pin++) {
      const input: PinInput = sol.inputs.get(pin) ?? { digital: null };
      const key = JSON.stringify(input);
      if ((sentInputs.get(pin) ?? JSON.stringify({ digital: null })) === key) continue;
      sentInputs.set(pin, key);
      if (input.volts !== undefined && pin >= 14) w.postMessage({ type: 'analog', channel: pin - 14, volts: input.volts });
      w.postMessage({ type: 'input', pin, high: input.digital });
    }
    const sensors = JSON.stringify(sol.ultrasonic.map(({ trig, echo, cm }) => ({ trig, echo, cm })));
    if (sensors !== sentSensors) {
      sentSensors = sensors;
      w.postMessage({ type: 'ultrasonic', sensors: JSON.parse(sensors) });
    }
    partCbs.forEach((cb) => cb(sol.parts));
  }

  w.addEventListener('message', ({ data }) => {
    if (data.type === 'error') {
      errorCbs.forEach((cb) => cb(data.message));
      return;
    }
    speed = data.speed;
    millis = data.millis;
    if (data.serial.length) {
      const bytes = new Uint8Array(data.serial);
      serialCbs.forEach((cb) => cb(bytes));
    }
    pins = data.pins;
    pinCbs.forEach((cb) => cb(data.pins));
    update();
  });
  w.postMessage({ type: 'start', hex });
  update();

  return {
    stop() {
      w.postMessage({ type: 'stop' });
      w.terminate();
    },
    reset: () => {
      // The worker re-applies the inputs it was last sent after a reset.
      w.postMessage({ type: 'reset' });
    },
    onSerial: (cb) => void serialCbs.push(cb),
    onPins: (cb) => void pinCbs.push(cb),
    onError: (cb) => void errorCbs.push(cb),
    onParts: (cb) => void partCbs.push(cb),
    setInput(partId, value) {
      partInputs.set(partId, value);
      update();
    },
    setCircuit(c) {
      current = c;
      update();
    },
    setPinInput: (pin, high) => w.postMessage({ type: 'input', pin, high }),
    setAnalog: (channel, volts) => w.postMessage({ type: 'analog', channel, volts }),
    sendSerial: (bytes) => w.postMessage({ type: 'serial', bytes }),
    speed: () => speed,
    get millis() {
      return millis;
    },
  };
}

export function startSim(hex: string, circuit: Circuit): SimHandle {
  return startSimWith(
    () => new Worker(new URL('./cpu.worker.ts', import.meta.url), { type: 'module' }) as unknown as SimWorkerLike,
    hex,
    circuit,
  );
}
