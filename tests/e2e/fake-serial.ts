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
          for (const b of chunk) this.feed(b);
        },
      });
    }

    async setSignals(s: { dataTerminalReady?: boolean }) {
      if (s.dataTerminalReady === true && !this.dtr && opts.autoReset !== false) {
        state.bootloader = true;
        state.events.push('reset');
      }
      if (s.dataTerminalReady !== undefined) this.dtr = s.dataTerminalReady;
    }

    async close() {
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
      this.lost = true;
      this.ctrl?.error(new DOMException('The device has been lost.', 'NetworkError'));
      state.events.push('unplugged');
    }

    replug() {
      this.lost = false;
      this.readable = null;
      this.writable = null;
      state.events.push('replugged');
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

  const port = new FakePort();
  let granted: FakePort[] = [];
  Object.defineProperty(navigator, 'serial', {
    configurable: true,
    value: {
      getPorts: async () => granted,
      requestPort: async (o: { filters: unknown }) => {
        state.requestFilters = o.filters;
        state.events.push('picker');
        granted = [port];
        return port;
      },
      addEventListener() {},
      removeEventListener() {},
    },
  });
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
