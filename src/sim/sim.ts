// startSim(hex, circuit) from ARCHITECTURE.md. The CPU runs in a worker; the
// main thread only renders what it reports.

import type { PinReport, SimReply, SimRequest } from './cpu.worker';

/** Saved with the project (ARCHITECTURE.md). Parts and wiring arrive in step 7b. */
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
  /** A part's student input (button pressed, knob turned). Needs wiring (step 7b). */
  setInput(partId: string, value: number): void;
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
  let speed = 1;
  let millis = 0;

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
    pinCbs.forEach((cb) => cb(data.pins));
  });
  w.postMessage({ type: 'start', hex });

  return {
    stop() {
      w.postMessage({ type: 'stop' });
      w.terminate();
    },
    reset: () => w.postMessage({ type: 'reset' }),
    onSerial: (cb) => void serialCbs.push(cb),
    onPins: (cb) => void pinCbs.push(cb),
    onError: (cb) => void errorCbs.push(cb),
    setInput(partId) {
      void circuit;
      void partId; // resolved through circuit wires in step 7b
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
