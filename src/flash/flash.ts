// flash(port, hex, onProgress) from ARCHITECTURE.md: reset the Uno into its
// bootloader, program it over STK500v1 at 115200 baud (57600 once for old
// clones), and always release the port afterwards.

import { parseIntelHex } from './intel-hex';
import { FLASH_LIMIT, FlashError, programImage, type FlashOptions, type Transport } from './stk500v1';
import { openSerialLink } from './serial';

export { FlashError } from './stk500v1';
export type { FlashErrorCode } from './stk500v1';

/** A serial connection to the board. */
export interface BoardLink extends Transport {
  /** Pulse DTR/RTS so the Uno resets into Optiboot. */
  resetIntoBootloader(): Promise<void>;
  close(): Promise<void>;
}

export type FlashRunOptions = FlashOptions & {
  /**
   * "Press reset now" mode for clones whose auto-reset does not work: no
   * DTR pulse, and keep asking for about 8 seconds while the student presses
   * the reset button.
   */
  manualReset?: boolean;
};

/** Optiboot on the Uno R3 runs at 115200; some old clones at 57600. */
export const BAUD_RATES = [115200, 57600] as const;

export async function flashWith(
  open: (baud: number) => Promise<BoardLink>,
  hex: string,
  onProgress: (phase: 'write' | 'verify', pct: number) => void,
  opts: FlashRunOptions = {},
): Promise<void> {
  const img = parseIntelHex(hex);
  if (img.size > FLASH_LIMIT) {
    const n = (x: number) => x.toLocaleString('en-US');
    throw new FlashError('TOO_LARGE', `This program is too big for the Uno: ${n(img.size)} bytes, and the most that fits is ${n(FLASH_LIMIT)}.`);
  }
  const syncOpts: FlashOptions = opts.manualReset ? { ...opts, syncAttempts: 40, syncIntervalMs: 200 } : opts;

  for (const [i, baud] of BAUD_RATES.entries()) {
    let link: BoardLink;
    try {
      link = await open(baud);
    } catch (err) {
      throw new FlashError('NO_PORT', undefined, String((err as Error)?.message ?? err));
    }
    try {
      if (!opts.manualReset) await link.resetIntoBootloader();
      await programImage(link, img, onProgress, syncOpts);
      return;
    } catch (err) {
      const lastTry = i === BAUD_RATES.length - 1;
      if (err instanceof FlashError && err.code === 'NO_SYNC' && !lastTry) continue;
      throw err instanceof FlashError ? err : new FlashError('NO_PORT', undefined, String(err));
    } finally {
      await link.close().catch(() => {});
    }
  }
  throw new FlashError('NO_SYNC');
}

/** Flash a real board over Web Serial. */
export function flash(
  port: SerialPort,
  hex: string,
  onProgress: (phase: 'write' | 'verify', pct: number) => void,
  opts: FlashRunOptions = {},
): Promise<void> {
  return flashWith((baud) => openSerialLink(port, baud), hex, onProgress, opts);
}
