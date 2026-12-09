import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, type FlashImage } from '../../src/flash/intel-hex';
import { FLASH_LIMIT, FlashError, ReadTimeout, programImage, sync } from '../../src/flash/stk500v1';
import { FakeOptiboot } from '../fixtures/fake-optiboot';

const noSleep = async () => {};

function image(size: number): FlashImage {
  const data = new Uint8Array(Math.ceil(size / PAGE_SIZE) * PAGE_SIZE).fill(0xff);
  for (let i = 0; i < size; i++) data[i] = (i * 7 + 3) & 0xff;
  return { data, size };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof FlashError ? e.code : `not a FlashError: ${String(e)}`;
  }
}

describe('sync', () => {
  it('retries GET_SYNC until Optiboot answers', async () => {
    const boot = new FakeOptiboot({ ignoreSyncs: 3 });
    await sync(boot, { sleep: noSleep });
    expect(boot.log.filter((l) => l === 'sync')).toHaveLength(4);
  });

  it('gives up with NO_SYNC after 5 tries', async () => {
    const boot = new FakeOptiboot({ silent: true });
    expect(await codeOf(sync(boot, { sleep: noSleep }))).toBe('NO_SYNC');
    expect(boot.log.filter((l) => l === 'sync')).toHaveLength(5);
  });
});

describe('programImage', () => {
  it('writes every page at its word address, then reads each back', async () => {
    const boot = new FakeOptiboot();
    const img = image(300); // 3 pages
    const progress: string[] = [];
    await programImage(boot, img, (phase, pct) => progress.push(`${phase} ${pct}`), { sleep: noSleep });
    expect([...boot.flash.subarray(0, img.data.length)]).toEqual([...img.data]);
    expect(boot.log.filter((l) => l.startsWith('write'))).toEqual(['write 0', 'write 128', 'write 256']);
    expect(boot.log.filter((l) => l.startsWith('read'))).toEqual(['read 0', 'read 128', 'read 256']);
    expect(boot.left).toBe(true); // LEAVE_PROGMODE starts the sketch
    expect(progress).toEqual(['write 33', 'write 67', 'write 100', 'verify 33', 'verify 67', 'verify 100']);
  });

  it('handles the last page of the 32,256-byte budget', async () => {
    const boot = new FakeOptiboot();
    const img = image(FLASH_LIMIT);
    await programImage(boot, img, () => {}, { sleep: noSleep });
    expect(boot.flash[FLASH_LIMIT - 1]).toBe(img.data[FLASH_LIMIT - 1]);
    expect(boot.log.at(-1)).toBe(`read ${FLASH_LIMIT - PAGE_SIZE}`);
  });

  it('refuses a program over 32,256 bytes before touching the board', async () => {
    const boot = new FakeOptiboot();
    const err = await programImage(boot, image(FLASH_LIMIT + 1), () => {}, { sleep: noSleep }).catch((e) => e as FlashError);
    expect(err).toBeInstanceOf(FlashError);
    expect((err as FlashError).code).toBe('TOO_LARGE');
    expect((err as FlashError).message).toMatch(/32,257 bytes.*32,256/);
    expect(boot.log).toEqual([]);
  });

  it('reports VERIFY_MISMATCH when a page reads back wrong', async () => {
    const boot = new FakeOptiboot({ corruptReadAt: 200 });
    expect(await codeOf(programImage(boot, image(300), () => {}, { sleep: noSleep }))).toBe('VERIFY_MISMATCH');
  });

  it('reports NO_PORT when the board is unplugged mid-flash', async () => {
    const boot = new FakeOptiboot({ unplugAfterPages: 2 });
    expect(await codeOf(programImage(boot, image(600), () => {}, { sleep: noSleep }))).toBe('NO_PORT');
  });

  it('reports TIMEOUT when the bootloader stops answering', async () => {
    const boot = new FakeOptiboot();
    let reads = 0;
    const goesQuiet = {
      write: (b: Uint8Array) => boot.write(b),
      read: (len: number, ms: number) => (++reads > 8 ? Promise.reject(new ReadTimeout()) : boot.read(len, ms)),
      discard: () => boot.discard(),
    };
    expect(await codeOf(programImage(goesQuiet, image(600), () => {}, { sleep: noSleep }))).toBe('TIMEOUT');
  });
});

describe('FlashError messages', () => {
  it('are written for students', () => {
    for (const code of ['NO_PORT', 'NO_SYNC', 'TIMEOUT', 'VERIFY_MISMATCH', 'TOO_LARGE'] as const) {
      const e = new FlashError(code);
      expect(e.message.length).toBeGreaterThan(20);
      expect(e.message).not.toMatch(/STK|0x|sync|progmode/i);
    }
  });
});
