// STK500v1, the protocol the Uno's Optiboot bootloader speaks over serial.
// Every command ends with CRC_EOP (0x20); every reply is INSYNC (0x14) … OK (0x10).
// The transport is injected so this runs against a fake bootloader in tests.

import { PAGE_SIZE, type FlashImage } from './intel-hex';

/** Usable flash on an Uno R3: 32 KB minus the 512-byte bootloader. */
export const FLASH_LIMIT = 32256;

const CRC_EOP = 0x20;
const STK_INSYNC = 0x14;
const STK_OK = 0x10;
const GET_SYNC = 0x30;
const ENTER_PROGMODE = 0x50;
const LEAVE_PROGMODE = 0x51;
const LOAD_ADDRESS = 0x55;
const PROG_PAGE = 0x64;
const READ_PAGE = 0x74;
const MEMTYPE_FLASH = 0x46; // 'F'

export interface Transport {
  write(bytes: Uint8Array): Promise<void>;
  /** Resolve with exactly `n` bytes, or reject with ReadTimeout after `ms`. */
  read(n: number, ms: number): Promise<Uint8Array>;
  /** Drop any bytes received but not yet read. */
  discard(): void;
}

export class ReadTimeout extends Error {
  constructor() {
    super('Timed out waiting for the board');
    this.name = 'ReadTimeout';
  }
}

export type FlashErrorCode = 'NO_PORT' | 'NO_SYNC' | 'TIMEOUT' | 'VERIFY_MISMATCH' | 'TOO_LARGE';

const n = (x: number) => x.toLocaleString('en-US');

const MESSAGES: Record<FlashErrorCode, string> = {
  NO_PORT: 'The connection to the board was lost. Check that the USB cable is plugged in, then try again.',
  NO_SYNC: 'The board did not answer. Check the cable and that it is an Arduino Uno, then try again. If it still fails, press the reset button on the board just as you click Try again.',
  TIMEOUT: 'The board stopped answering while it was being programmed. Unplug it, plug it back in, and try again.',
  VERIFY_MISMATCH: 'The program did not copy onto the board correctly. Try again. If it keeps happening, try another USB cable.',
  TOO_LARGE: `This program is too big for the Uno. The most that fits is ${n(FLASH_LIMIT)} bytes.`,
};

export class FlashError extends Error {
  constructor(readonly code: FlashErrorCode, message: string = MESSAGES[code], readonly detail = '') {
    super(message);
    this.name = 'FlashError';
  }
}

export type FlashOptions = {
  sleep?: (ms: number) => Promise<void>;
  /** How many GET_SYNC tries, and how far apart. */
  syncAttempts?: number;
  syncIntervalMs?: number;
  /** How long to wait for any reply. */
  replyTimeoutMs?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Turn transport failures into FlashErrors. */
function fail(err: unknown): never {
  if (err instanceof FlashError) throw err;
  if (err instanceof ReadTimeout) throw new FlashError('TIMEOUT');
  throw new FlashError('NO_PORT', undefined, String((err as Error)?.message ?? err));
}

/** GET_SYNC until the bootloader answers INSYNC OK. */
export async function sync(t: Transport, opts: FlashOptions = {}): Promise<void> {
  const { sleep = defaultSleep, syncAttempts = 5, syncIntervalMs = 50 } = opts;
  for (let i = 0; i < syncAttempts; i++) {
    t.discard(); // stale bytes: sketch serial output, earlier replies
    try {
      await t.write(new Uint8Array([GET_SYNC, CRC_EOP]));
      const r = await t.read(2, syncIntervalMs);
      if (r[0] === STK_INSYNC && r[1] === STK_OK) {
        t.discard(); // extra replies to earlier tries
        return;
      }
    } catch (err) {
      if (!(err instanceof ReadTimeout)) fail(err);
    }
    await sleep(syncIntervalMs);
  }
  throw new FlashError('NO_SYNC');
}

async function command(t: Transport, bytes: number[], replyData = 0, timeoutMs = 500): Promise<Uint8Array> {
  try {
    await t.write(new Uint8Array([...bytes, CRC_EOP]));
    const head = await t.read(1, timeoutMs);
    if (head[0] !== STK_INSYNC) throw new FlashError('NO_SYNC', undefined, `reply 0x${head[0]?.toString(16)}`);
    const data = replyData ? await t.read(replyData, timeoutMs) : new Uint8Array();
    const tail = await t.read(1, timeoutMs);
    if (tail[0] !== STK_OK) throw new FlashError('TIMEOUT', undefined, `reply 0x${tail[0]?.toString(16)}`);
    return data;
  } catch (err) {
    fail(err);
  }
}

const loadAddress = (t: Transport, byteAddr: number, ms: number) => {
  const word = byteAddr >> 1; // STK_LOAD_ADDRESS takes word addresses, little-endian
  return command(t, [LOAD_ADDRESS, word & 0xff, (word >> 8) & 0xff], 0, ms);
};

/**
 * Write the image page by page, read every page back and compare, then leave
 * programming mode (which starts the sketch). Assumes the board was just
 * reset into the bootloader.
 */
export async function programImage(
  t: Transport,
  img: FlashImage,
  onProgress: (phase: 'write' | 'verify', pct: number) => void,
  opts: FlashOptions = {},
): Promise<void> {
  if (img.size > FLASH_LIMIT) {
    throw new FlashError('TOO_LARGE', `This program is too big for the Uno: ${n(img.size)} bytes, and the most that fits is ${n(FLASH_LIMIT)}.`);
  }
  const ms = opts.replyTimeoutMs ?? 500;
  await sync(t, opts);
  await command(t, [ENTER_PROGMODE], 0, ms);

  const pages = img.data.length / PAGE_SIZE;
  const pct = (i: number) => Math.round(((i + 1) / pages) * 100);

  for (let i = 0; i < pages; i++) {
    const addr = i * PAGE_SIZE;
    await loadAddress(t, addr, ms);
    await command(t, [PROG_PAGE, PAGE_SIZE >> 8, PAGE_SIZE & 0xff, MEMTYPE_FLASH, ...img.data.subarray(addr, addr + PAGE_SIZE)], 0, ms);
    onProgress('write', pct(i));
  }

  for (let i = 0; i < pages; i++) {
    const addr = i * PAGE_SIZE;
    await loadAddress(t, addr, ms);
    const back = await command(t, [READ_PAGE, PAGE_SIZE >> 8, PAGE_SIZE & 0xff, MEMTYPE_FLASH], PAGE_SIZE, ms);
    for (let j = 0; j < PAGE_SIZE; j++) {
      if (back[j] !== img.data[addr + j]) {
        throw new FlashError('VERIFY_MISMATCH', undefined, `byte ${addr + j}: wrote ${img.data[addr + j]}, read ${back[j]}`);
      }
    }
    onProgress('verify', pct(i));
  }

  await command(t, [LEAVE_PROGMODE], 0, ms);
}
