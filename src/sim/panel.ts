// The Simulator tab: a virtual Uno that shows what the simulated pins do.
// Parts and wiring (LEDs, buttons, …) come in build step 7b.

import '@wokwi/elements/dist/esm/arduino-uno-element.js';
import type { PinReport } from './cpu.worker';
import type { SimHandle } from './sim';

type UnoElement = HTMLElement & { led13: boolean; ledTX: boolean; ledRX: boolean; ledPower: boolean };

export function createSimPanel(els: { uno: HTMLElement; status: HTMLElement; stop: HTMLButtonElement; restart: HTMLButtonElement }) {
  const uno = els.uno as UnoElement;
  let sim: SimHandle | undefined;
  let txTimer: ReturnType<typeof setTimeout> | undefined;
  let lastStatus = 0;

  const idle = (text: string) => {
    uno.led13 = false;
    uno.ledTX = false;
    uno.ledPower = false;
    els.status.textContent = text;
    els.stop.disabled = true;
    els.restart.disabled = true;
  };

  function showPins(pins: PinReport[]) {
    const p13 = pins[13];
    // An LED on a PWM pin looks lit when it is on more than about half the time.
    uno.led13 = !!p13 && (p13.high || p13.duty > 0.5);
    const now = performance.now();
    if (sim && now - lastStatus > 500) {
      lastStatus = now;
      const pct = Math.round(Math.min(1, sim.speed()) * 100);
      const secs = (sim.millis / 1000).toFixed(1);
      // Only mention speed once it is meaningful, and only when it is slow.
      const slow = sim.millis > 1000 && pct < 90;
      els.status.textContent = slow ? `Running at ${pct}% of real speed · ${secs} s` : `Running · ${secs} s`;
    }
  }

  // wokwi elements are drawn at a fixed size in mm: zoom the board to fit the stage.
  const stage = uno.parentElement!;
  new ResizeObserver(() => {
    uno.style.zoom = '1';
    const w = uno.offsetWidth;
    const h = uno.offsetHeight;
    if (!w || !h) return;
    // 0.9: the USB jack is drawn outside the element box.
    const z = 0.9 * Math.min((stage.clientWidth - 24) / w, (stage.clientHeight - 24) / h, 3);
    uno.style.zoom = String(Math.max(0.5, z));
  }).observe(stage);

  els.stop.addEventListener('click', () => stop());
  els.restart.addEventListener('click', () => sim?.reset());
  idle('Press Run to try your program here, without a board.');

  function stop(text = 'Stopped. Press Run to start again.') {
    sim?.stop();
    sim = undefined;
    idle(text);
  }

  return {
    get running() {
      return !!sim;
    },
    /** Show a freshly started simulation. */
    attach(handle: SimHandle) {
      stop();
      sim = handle;
      uno.ledPower = true;
      els.status.textContent = 'Running';
      els.stop.disabled = false;
      els.restart.disabled = false;
      handle.onPins(showPins);
      handle.onSerial(() => {
        uno.ledTX = true;
        clearTimeout(txTimer);
        txTimer = setTimeout(() => (uno.ledTX = false), 60);
      });
      handle.onError((m) => stop(`The simulator stopped: ${m}`));
    },
    stop,
    get handle() {
      return sim;
    },
  };
}
