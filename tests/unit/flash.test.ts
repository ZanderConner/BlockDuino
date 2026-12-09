import { describe, expect, it } from 'vitest';
import { flashWith, type BoardLink } from '../../src/flash/flash';
import { isUnoR4, pickGrantedPort, USB_FILTERS } from '../../src/flash/ports';
import { FlashError } from '../../src/flash/stk500v1';
import { FakeOptiboot, type OptibootFaults } from '../fixtures/fake-optiboot';

const HEX = ':100000000C945C000C946E000C946E000C946E00CA\n:00000001FF\n';
const noSleep = async () => {};

/** Intel HEX for `size` bytes of 0xAA starting at address 0. */
function hexOf(size: number): string {
  const lines: string[] = [];
  for (let addr = 0; addr < size; addr += 16) {
    const count = Math.min(16, size - addr);
    const bytes = [count, (addr >> 8) & 0xff, addr & 0xff, 0, ...Array<number>(count).fill(0xaa)];
    const sum = (0x100 - (bytes.reduce((a, x) => a + x, 0) & 0xff)) & 0xff;
    lines.push(':' + [...bytes, sum].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase());
  }
  return [...lines, ':00000001FF'].join('\n');
}

/** A fake board that only answers at `baud`, recording what the flasher did. */
function board(baud: number, faults: OptibootFaults = {}) {
  const events: string[] = [];
  let boot: FakeOptiboot | undefined;
  const open = async (b: number): Promise<BoardLink> => {
    events.push(`open ${b}`);
    boot = new FakeOptiboot(b === baud ? faults : { silent: true });
    const fake = boot;
    return {
      write: (x) => fake.write(x),
      read: (n, ms) => fake.read(n, ms),
      discard: () => fake.discard(),
      resetIntoBootloader: async () => void events.push('reset'),
      close: async () => void events.push('close'),
    };
  };
  return { open, events, boot: () => boot! };
}

const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e instanceof FlashError ? e.code : String(e)));

describe('flashWith', () => {
  it('resets the board, flashes at 115200 and closes the port', async () => {
    const b = board(115200);
    const phases = new Set<string>();
    await flashWith(b.open, HEX, (phase) => phases.add(phase), { sleep: noSleep });
    expect(b.events).toEqual(['open 115200', 'reset', 'close']);
    expect(b.boot().flash[0]).toBe(0x0c);
    expect([...phases]).toEqual(['write', 'verify']);
  });

  it('retries once at 57600 for old clones', async () => {
    const b = board(57600);
    await flashWith(b.open, HEX, () => {}, { sleep: noSleep });
    expect(b.events).toEqual(['open 115200', 'reset', 'close', 'open 57600', 'reset', 'close']);
  });

  it('gives NO_SYNC when neither speed answers', async () => {
    const b = board(9600);
    expect(await codeOf(flashWith(b.open, HEX, () => {}, { sleep: noSleep }))).toBe('NO_SYNC');
    expect(b.events.filter((e) => e === 'close')).toHaveLength(2);
  });

  it('closes the port after an unplug, so the next flash works', async () => {
    const hex = hexOf(256); // two pages
    const first = board(115200, { unplugAfterPages: 1 });
    expect(await codeOf(flashWith(first.open, hex, () => {}, { sleep: noSleep }))).toBe('NO_PORT');
    expect(first.events.at(-1)).toBe('close');
    const second = board(115200);
    expect(await codeOf(flashWith(second.open, hex, () => {}, { sleep: noSleep }))).toBe('ok');
  });

  it('refuses a too-big program before opening the port', async () => {
    const b = board(115200);
    expect(await codeOf(flashWith(b.open, hexOf(32256 + 1), () => {}, { sleep: noSleep }))).toBe('TOO_LARGE');
    expect(b.events).toEqual([]);
  });

  it('in manual mode skips the reset pulse and waits longer for the student to press reset', async () => {
    const b = board(115200, { ignoreSyncs: 20 });
    await flashWith(b.open, HEX, () => {}, { sleep: noSleep, manualReset: true });
    expect(b.events).toEqual(['open 115200', 'close']);
  });

  it('reports NO_PORT when the port cannot be opened', async () => {
    const open = async () => {
      throw new Error('Failed to open serial port.');
    };
    expect(await codeOf(flashWith(open, HEX, () => {}, { sleep: noSleep }))).toBe('NO_PORT');
  });
});

describe('ports', () => {
  it('filters the port picker to Arduino, CH340 and FTDI chips', () => {
    expect(USB_FILTERS.map((f) => f.usbVendorId)).toEqual([0x2341, 0x1a86, 0x0403]);
  });

  it('recognises an Uno R4 by its USB product id', () => {
    expect(isUnoR4({ usbVendorId: 0x2341, usbProductId: 0x0069 })).toBe(true);
    expect(isUnoR4({ usbVendorId: 0x2341, usbProductId: 0x1002 })).toBe(true);
    expect(isUnoR4({ usbVendorId: 0x2341, usbProductId: 0x0043 })).toBe(false); // Uno R3
    expect(isUnoR4({ usbVendorId: 0x1a86, usbProductId: 0x7523 })).toBe(false); // CH340
  });

  it('reuses a port the student already allowed, if it is a supported board', () => {
    const port = (vid: number, pid: number) => ({ getInfo: () => ({ usbVendorId: vid, usbProductId: pid }) });
    const uno = port(0x2341, 0x0043);
    expect(pickGrantedPort([port(0x1234, 1), uno])).toBe(uno);
    expect(pickGrantedPort([port(0x1234, 1)])).toBeUndefined();
    expect(pickGrantedPort([port(0x2341, 0x0043), port(0x1a86, 0x7523)])).toBeUndefined(); // ambiguous: ask
  });
});
