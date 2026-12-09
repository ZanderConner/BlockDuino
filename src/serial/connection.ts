// Keeps the board's serial port open for the monitor, and lets the flasher
// borrow it. Reconnects when the same board is plugged back in.

export type ConnectionStatus = 'disconnected' | 'connected' | 'lost' | 'busy';

export function createSerialConnection(handlers: {
  onData: (bytes: Uint8Array) => void;
  onStatus: (status: ConnectionStatus) => void;
}) {
  let port: SerialPort | undefined;
  let baud = 9600;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let loop: Promise<void> | undefined;
  let open = false;
  /** Set while we close the port on purpose, so the read loop's end is not "lost". */
  let closing = false;

  async function start() {
    if (!port) return;
    try {
      await port.open({ baudRate: baud, bufferSize: 8192 });
    } catch {
      handlers.onStatus('busy');
      return;
    }
    open = true;
    handlers.onStatus('connected');
    const r = port.readable!.getReader();
    reader = r;
    loop = (async () => {
      try {
        for (;;) {
          const { value, done } = await r.read();
          if (done) break;
          if (value) handlers.onData(value);
        }
      } catch {
        /* device lost */
      } finally {
        r.releaseLock();
        if (!closing) {
          open = false;
          handlers.onStatus('lost');
        }
      }
    })();
  }

  async function stop() {
    if (!port || !open) return;
    closing = true;
    try {
      await reader?.cancel().catch(() => {});
      await loop?.catch(() => {});
      await port.close().catch(() => {});
    } finally {
      open = false;
      closing = false;
      reader = undefined;
    }
  }

  return {
    get baud() {
      return baud;
    },
    get port() {
      return port;
    },
    get isOpen() {
      return open;
    },

    /** Start monitoring `p` at `rate` (closes any other monitored port). */
    async attach(p: SerialPort, rate: number) {
      if (port && port !== p) await stop();
      if (port === p && open) await stop();
      port = p;
      baud = rate;
      await start();
    },

    /** Close the port, e.g. before flashing. The port is remembered. */
    async release() {
      await stop();
      handlers.onStatus('disconnected');
    },

    /** Forget the port entirely. */
    async detach() {
      await stop();
      port = undefined;
      handlers.onStatus('disconnected');
    },

    async setBaud(rate: number) {
      baud = rate;
      if (port && open) {
        await stop();
        await start();
      }
    },

    async send(text: string) {
      if (!port?.writable || !open) return;
      const w = port.writable.getWriter();
      try {
        await w.write(new TextEncoder().encode(text + '\n'));
      } finally {
        w.releaseLock();
      }
    },

    /** Called on navigator.serial "connect": reopen if it is our board coming back. */
    async reconnected(p: SerialPort) {
      if (p !== port || open) return;
      await start();
    },
  };
}

export type SerialConnection = ReturnType<typeof createSerialConnection>;
