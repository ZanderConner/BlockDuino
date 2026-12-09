// The Download button: choose the board, compile, flash, and explain what
// happened in plain words. Browser-only glue around flash().

import type { CompileResult } from '../compile/types';
import type { OutputAction } from '../editor/output';
import { flash, FlashError } from './flash';
import { choosePort, UnsupportedBoardError } from './ports';

type Ok = Extract<CompileResult, { ok: true }>;

export type DownloadDeps = {
  verify(): Promise<CompileResult>;
  output: {
    message(text: string, tone?: 'ok' | 'bad' | '', buttons?: OutputAction[], log?: string): void;
    flashing(phase: 'write' | 'verify', pct: number): void;
  };
  setBusy(busy: boolean): void;
  saveHex(result: Ok): void;
  /** The port the serial monitor is using, if any (reused instead of asking). */
  currentPort?(): SerialPort | undefined;
  /** Free the port before flashing (the serial monitor holds it open). */
  beforeFlash?(): Promise<void>;
  /** Called after a successful flash, e.g. to reconnect the serial monitor. */
  onFlashed?(port: SerialPort): void;
};

export const webSerialAvailable = () => typeof navigator !== 'undefined' && 'serial' in navigator;

export function createDownloader(deps: DownloadDeps) {
  const { output } = deps;
  let lastPort: SerialPort | undefined;

  async function download(opts: { manualReset?: boolean; pickAgain?: boolean } = {}): Promise<void> {
    if (!webSerialAvailable()) {
      const r = await deps.verify();
      if (!r.ok) return;
      output.message(
        'Sending to the board needs Chrome or Edge on a computer or Chromebook. You can save the program as a .hex file instead.',
        'bad',
        [{ label: 'Save .hex file', primary: true, onClick: () => deps.saveHex(r) }],
      );
      return;
    }

    deps.setBusy(true);
    try {
      // Pick the port first: the browser only allows the picker right after a click.
      let port: SerialPort | null;
      try {
        const known = opts.pickAgain ? undefined : (lastPort ?? deps.currentPort?.());
        port = known ?? (await choosePort(navigator.serial, opts.pickAgain));
      } catch (err) {
        if (err instanceof UnsupportedBoardError) {
          output.message(err.message, 'bad', [{ label: 'Choose another board', onClick: () => void download({ pickAgain: true }) }]);
          return;
        }
        throw err;
      }
      if (!port) {
        output.message('No board was chosen. Plug in the Uno with a USB cable, press Download, and pick it from the list.', 'bad');
        return;
      }

      const result = await deps.verify();
      if (!result.ok) return; // verify() already shows the errors

      await deps.beforeFlash?.();
      if (opts.manualReset) output.message('Press the reset button on the board now…');
      else output.flashing('write', 0);
      await flash(port, result.hex, (phase, pct) => output.flashing(phase, pct), { manualReset: opts.manualReset });
      lastPort = port;
      output.message('Done! Your program is on the board.', 'ok');
      deps.onFlashed?.(port);
    } catch (err) {
      lastPort = undefined; // pick again next time; the board may have changed
      if (err instanceof FlashError) {
        const buttons: OutputAction[] = [{ label: 'Try again', primary: true, onClick: () => void download() }];
        if (err.code === 'NO_SYNC') {
          buttons.push({ label: "Try again — I'll press reset", onClick: () => void download({ manualReset: true }) });
        }
        if (err.code === 'NO_SYNC' || err.code === 'NO_PORT') {
          buttons.push({ label: 'Choose another board', onClick: () => void download({ pickAgain: true }) });
        }
        output.message(err.message, 'bad', err.code === 'TOO_LARGE' ? [] : buttons, err.detail);
      } else {
        output.message('Something went wrong while sending the program. Try again.', 'bad', [
          { label: 'Try again', primary: true, onClick: () => void download() },
        ], String((err as Error)?.stack ?? err));
      }
    } finally {
      deps.setBusy(false);
    }
  }

  return { download };
}

/** Offer the compiled program as a .hex file (fallback without Web Serial). */
export function saveHexFile(result: Ok, name = 'blockduino'): void {
  const url = URL.createObjectURL(new Blob([result.hex], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.hex`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
