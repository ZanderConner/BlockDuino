// An Arduino Uno on avr8js: the same .hex the real board runs, on an emulated
// ATmega328P at 16 MHz. Pins use Arduino numbers (0-13, A0-A5 = 14-19).
// No DOM: runs in the simulator worker and in node tests.

import {
  AVRADC, AVRIOPort, AVRTimer, AVRUSART, CPU, PinState, adcConfig, avrInstruction, portBConfig, portCConfig,
  portDConfig, timer0Config, timer1Config, timer2Config, usart0Config,
} from 'avr8js';
import { parseIntelHex } from '../flash/intel-hex';

export const CPU_HZ = 16_000_000;
const FLASH_WORDS = 0x8000 / 2;

export type PinMode = 'output' | 'input' | 'input-pullup';

/** Arduino pin number -> [port, bit]. */
function locate(pin: number): ['B' | 'C' | 'D', number] {
  if (pin >= 0 && pin <= 7) return ['D', pin];
  if (pin >= 8 && pin <= 13) return ['B', pin - 8];
  if (pin >= 14 && pin <= 19) return ['C', pin - 14];
  throw new Error(`No pin ${pin} on the Uno`);
}

type Edge = { at: number; high: boolean };

export class UnoMachine {
  readonly cpu: CPU;
  private readonly ports: Record<'B' | 'C' | 'D', AVRIOPort>;
  private readonly usart: AVRUSART;
  private readonly adc: AVRADC;
  private readonly timers: AVRTimer[];
  private readonly last = new Map<number, boolean>();
  /** Pins something outside drives (a button, a sensor); others float. */
  private readonly driven = new Map<number, boolean>();
  private readonly edges = new Map<number, Edge[]>();
  private pinListeners: ((pin: number, high: boolean) => void)[] = [];
  private rxQueue: number[] = [];
  /** Keep this many cycles of edge history (for PWM duty). */
  private historyCycles = CPU_HZ / 4;

  constructor(hex: string) {
    const img = parseIntelHex(hex);
    const prog = new Uint16Array(FLASH_WORDS);
    new Uint8Array(prog.buffer).set(img.data.subarray(0, FLASH_WORDS * 2));
    this.cpu = new CPU(prog);
    this.timers = [timer0Config, timer1Config, timer2Config].map((c) => new AVRTimer(this.cpu, c));
    this.ports = {
      B: new AVRIOPort(this.cpu, portBConfig),
      C: new AVRIOPort(this.cpu, portCConfig),
      D: new AVRIOPort(this.cpu, portDConfig),
    };
    this.usart = new AVRUSART(this.cpu, usart0Config, CPU_HZ);
    this.adc = new AVRADC(this.cpu, adcConfig);

    const firstPin = { D: 0, B: 8, C: 14 } as const;
    const count = { D: 8, B: 6, C: 6 } as const;
    for (const name of ['B', 'C', 'D'] as const) {
      this.ports[name].addListener(() => {
        for (let bit = 0; bit < count[name]; bit++) this.check(firstPin[name] + bit);
      });
    }
  }

  /** Simulated time since reset, in milliseconds. */
  get millis(): number {
    return this.cpu.cycles / (CPU_HZ / 1000);
  }

  /** Execute `cycles` CPU cycles. */
  run(cycles: number): void {
    const cpu = this.cpu;
    const end = cpu.cycles + cycles;
    let nextRx = cpu.cycles;
    while (cpu.cycles < end) {
      avrInstruction(cpu);
      cpu.tick();
      if (this.rxQueue.length && cpu.cycles >= nextRx) {
        // One byte at a time, as fast as the sketch's USART accepts them.
        if (this.usart.writeByte(this.rxQueue[0]!)) this.rxQueue.shift();
        nextRx = cpu.cycles + 1000;
      }
    }
  }

  isHigh(pin: number): boolean {
    const [port, bit] = locate(pin);
    return this.ports[port].pinState(bit) === PinState.High;
  }

  pinMode(pin: number): PinMode {
    const [port, bit] = locate(pin);
    const s = this.ports[port].pinState(bit);
    return s === PinState.Input ? 'input' : s === PinState.InputPullUp ? 'input-pullup' : 'output';
  }

  /**
   * Drive an input pin from outside (a button, a sensor), or pass null to
   * leave it unconnected: then it reads HIGH with INPUT_PULLUP, as on a real Uno.
   */
  setInput(pin: number, high: boolean | null): void {
    const [port, bit] = locate(pin);
    if (high === null) this.driven.delete(pin);
    else this.driven.set(pin, high);
    this.ports[port].setPin(bit, high ?? this.ports[port].pinState(bit) === PinState.InputPullUp);
  }

  /** Voltage (0-5 V) on analog input `channel` (A0 = 0). */
  setAnalog(channel: number, volts: number): void {
    this.adc.channelValues[channel] = Math.max(0, Math.min(5, volts));
  }

  onPinChange(cb: (pin: number, high: boolean) => void): void {
    this.pinListeners.push(cb);
  }

  onSerial(cb: (byte: number) => void): void {
    this.usart.onByteTransmit = cb;
  }

  serialInput(bytes: Uint8Array): void {
    this.rxQueue.push(...bytes);
  }

  /** Fraction of the last `window` cycles that `pin` was high (PWM brightness). */
  duty(pin: number, window: number): number {
    const now = this.cpu.cycles;
    const from = now - window;
    const edges = this.edges.get(pin) ?? [];
    let level = this.isHigh(pin);
    let t = now;
    let highTime = 0;
    for (let i = edges.length - 1; i >= 0 && t > from; i--) {
      const e = edges[i]!;
      const start = Math.max(e.at, from);
      if (e.high) highTime += t - start;
      level = !e.high;
      t = start;
    }
    if (t > from && level) highTime += t - from; // level before the oldest edge
    return window > 0 ? highTime / window : 0;
  }

  private check(pin: number) {
    if (!this.driven.has(pin)) {
      // An unconnected pin follows its internal pull-up resistor.
      const [port, bit] = locate(pin);
      const pullUp = this.ports[port].pinState(bit) === PinState.InputPullUp;
      this.ports[port].setPin(bit, pullUp);
    }
    const high = this.isHigh(pin);
    if (this.last.get(pin) === high) return;
    this.last.set(pin, high);
    let list = this.edges.get(pin);
    if (!list) this.edges.set(pin, (list = []));
    list.push({ at: this.cpu.cycles, high });
    const cutoff = this.cpu.cycles - this.historyCycles;
    while (list.length > 2 && list[1]!.at < cutoff) list.shift();
    for (const l of this.pinListeners) l(pin, high);
  }
}
