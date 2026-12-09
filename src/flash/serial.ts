// Web Serial transport for the flasher: a byte queue fed by the port's
// reader, with timed reads, and the DTR/RTS reset pulse.

import type { BoardLink } from './flash';
import { ReadTimeout } from './stk500v1';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function openSerialLink(port: SerialPort, baudRate: number): Promise<BoardLink> {
  await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none', bufferSize: 4096 });
  const reader = port.readable!.getReader();
  const writer = port.writable!.getWriter();

  let buffer: number[] = [];
  let failure: unknown;
  let wake: (() => void) | undefined;

  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) for (const b of value) buffer.push(b);
        wake?.();
      }
    } catch (err) {
      failure = err; // e.g. the board was unplugged
    } finally {
      failure ??= new Error('The serial port closed');
      wake?.();
    }
  })();

  return {
    async write(bytes) {
      if (failure) throw failure;
      await writer.write(bytes);
    },

    async read(n, ms) {
      const deadline = Date.now() + ms;
      while (buffer.length < n) {
        if (failure && buffer.length < n) throw failure;
        const left = deadline - Date.now();
        if (left <= 0) throw new ReadTimeout();
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, left);
        });
        wake = undefined;
      }
      return new Uint8Array(buffer.splice(0, n));
    },

    discard() {
      buffer = [];
    },

    async resetIntoBootloader() {
      // The Uno's DTR line reaches RESET through a capacitor: releasing and
      // then asserting DTR/RTS gives the short low pulse that resets it.
      await port.setSignals({ dataTerminalReady: false, requestToSend: false });
      await sleep(100);
      await port.setSignals({ dataTerminalReady: true, requestToSend: true });
      await sleep(50); // Optiboot is listening ~1 s; sync starts well within 300 ms
      buffer = [];
    },

    async close() {
      await reader.cancel().catch(() => {});
      await pump.catch(() => {});
      reader.releaseLock();
      writer.releaseLock();
      await port.close().catch(() => {});
    },
  };
}
