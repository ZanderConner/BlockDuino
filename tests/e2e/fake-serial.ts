// A fake `navigator.serial` with an Uno behind it, for Playwright. Passed to
// page.addInitScript, so it must be fully self-contained (no imports).

export type FakeSerialOptions = {
  /** Baud rate the fake bootloader listens at (Uno R3: 115200). */
  baud?: number;
  /** USB IDs reported by the port. */
  vendorId?: number;
  productId?: number;
  /** false = auto-reset does not work (student must press reset). */
  autoReset?: boolean;
  /** Unplug after this many pages have been written. */
  unplugAfterPages?: number;
  /** Lines the "sketch" prints, in a loop, once it is running. */
  sketchLines?: string[];
  /** Baud rate the sketch's Serial.begin uses. */
  sketchBaud?: number;
  /** A sketch is already on the board when the page opens. */
  sketchRunning?: boolean;
};

export function installFakeSerial(opts: FakeSerialOptions) {
  const baud = opts.baud ?? 115200;
  const state = {
    flash: new Array<number>(32768).fill(0xff),
    events: [] as string[],
    requestFilters: null as unknown,
    pagesWritten: 0,
    unplugAfterPages: opts.unplugAfterPages,
    bootloader: false,
    running: opts.sketchRunning ?? false,
  };

  class FakePort extends EventTarget {
    readable: ReadableStream<Uint8Array> | null = null;
    writable: WritableStream<Uint8Array> | null = null;
    private ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    private openBaud = 0;
    private dtr = true;
    private cmd: number[] = [];
    private addr = 0;
    private lost = false;
    private timer: ReturnType<typeof setInterval> | undefined;
    private line = 0;
    private typed = '';

    getInfo() {
      return { usbVendorId: opts.vendorId ?? 0x2341, usbProductId: opts.productId ?? 0x0043 };
    }

    async open(o: { baudRate: number }) {
      if (this.readable) throw new DOMException('The port is already open.', 'InvalidStateError');
      if (this.lost) throw new DOMException('Failed to open serial port.', 'NetworkError');
      this.openBaud = o.baudRate;
      state.events.push(`open ${o.baudRate}`);
      this.readable = new ReadableStream<Uint8Array>({ start: (c) => void (this.ctrl = c) });
      this.writable = new WritableStream<Uint8Array>({
        write: (chunk) => {
          if (this.lost) throw new DOMException('The device has been lost.', 'NetworkError');
          for (const b of chunk) (state.bootloader ? this.feed(b) : this.sketchInput(b));
        },
      });
      this.startSketchOutput();
    }

    /** The running sketch prints its lines while the port is open at its baud rate. */
    private startSketchOutput() {
      clearInterval(this.timer);
      const lines = opts.sketchLines ?? [];
      if (!lines.length) return;
      this.timer = setInterval(() => {
        if (!this.readable || state.bootloader || !state.running || this.openBaud !== (opts.sketchBaud ?? 9600)) return;
        try {
          this.ctrl?.enqueue(new TextEncoder().encode(lines[this.line++ % lines.length] + '\r\n'));
        } catch {
          clearInterval(this.timer);
        }
      }, 100);
    }

    /** The sketch echoes each line it receives. */
    private sketchInput(b: number) {
      if (b === 10) {
        if (state.running && this.openBaud === (opts.sketchBaud ?? 9600)) {
          this.ctrl?.enqueue(new TextEncoder().encode(`got: ${this.typed}\r\n`));
        }
        this.typed = '';
      } else this.typed += String.fromCharCode(b);
    }

    async setSignals(s: { dataTerminalReady?: boolean }) {
      if (s.dataTerminalReady === true && !this.dtr && opts.autoReset !== false) {
        state.bootloader = true;
        state.events.push('reset');
      }
      if (s.dataTerminalReady !== undefined) this.dtr = s.dataTerminalReady;
    }

    async close() {
      clearInterval(this.timer);
      state.events.push('close');
      try {
        this.ctrl?.close();
      } catch {
        /* already errored */
      }
      this.readable = null;
      this.writable = null;
      state.bootloader = false;
    }

    unplug() {
      clearInterval(this.timer);
      this.lost = true;
      this.ctrl?.error(new DOMException('The device has been lost.', 'NetworkError'));
      state.events.push('unplugged');
    }

    replug() {
      this.lost = false;
      this.readable = null;
      this.writable = null;
      state.events.push('replugged');
      // Chrome fires "connect" at the port and it bubbles to navigator.serial.
      const e = new Event('connect');
      Object.defineProperty(e, 'target', { value: this });
      serial.dispatchEvent(e);
    }

    private reply(...bytes: number[]) {
      if (state.bootloader && this.openBaud === baud) this.ctrl?.enqueue(new Uint8Array(bytes));
    }

    private feed(b: number) {
      const c = this.cmd;
      c.push(b);
      const op = c[0]!;
      const fixed: Record<number, number> = { 0x30: 2, 0x50: 2, 0x51: 2, 0x55: 4, 0x74: 5 };
      const len = op === 0x64 ? (c.length >= 3 ? 5 + ((c[1]! << 8) | c[2]!) : Infinity) : fixed[op];
      if (len === undefined) return void (this.cmd = []);
      if (c.length < len) return;
      this.cmd = [];
      if (op === 0x30 || op === 0x50) this.reply(0x14, 0x10);
      else if (op === 0x51) {
        this.reply(0x14, 0x10);
        state.bootloader = false;
        state.running = true;
        state.events.push('started');
      } else if (op === 0x55) {
        this.addr = (c[1]! | (c[2]! << 8)) * 2;
        this.reply(0x14, 0x10);
      } else if (op === 0x64) {
        if (!state.bootloader) return;
        c.slice(4, len - 1).forEach((v, i) => (state.flash[this.addr + i] = v));
        state.pagesWritten++;
        this.reply(0x14, 0x10);
        if (state.unplugAfterPages !== undefined && state.pagesWritten >= state.unplugAfterPages) {
          state.unplugAfterPages = undefined;
          this.unplug(); // the cable comes out right after this page
        }
      } else if (op === 0x74) {
        const size = (c[1]! << 8) | c[2]!;
        this.reply(0x14, ...state.flash.slice(this.addr, this.addr + size), 0x10);
      }
    }
  }

  let granted: FakePort[] = [];
  const serial = Object.assign(new EventTarget(), {
    getPorts: async () => granted,
    requestPort: async (o: { filters: unknown }) => {
      state.requestFilters = o.filters;
      state.events.push('picker');
      granted = [port];
      return port;
    },
  });
  const port = new FakePort();
  Object.defineProperty(navigator, 'serial', { configurable: true, value: serial });
  Object.assign(window, {
    __fakeSerial: {
      state,
      unplug: () => port.unplug(),
      replug: () => port.replug(),
      pressReset: () => {
        state.bootloader = true;
        state.events.push('reset button');
      },
    },
  });
}
