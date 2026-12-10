// The Simulator tab: toolbar, circuit canvas, circuit-check warnings, and the
// running simulation (pins → parts, part inputs → sim).

import type { PinReport } from './cpu.worker';
import { createBuzzerSound, createCircuitCanvas, LED_COLORS, RESISTOR_VALUES, type Selection } from './canvas';
import type { CircuitWarning } from './check';
import { PARTS, type PartType } from './parts/catalog';
import type { SimHandle } from './sim';
import type { PartView } from './solve';

type UnoElement = HTMLElement & { led13: boolean; ledTX: boolean; ledRX: boolean; ledPower: boolean };

export type SimPanelEls = {
  stage: HTMLElement;
  status: HTMLElement;
  stop: HTMLButtonElement;
  restart: HTMLButtonElement;
  add: HTMLSelectElement;
  remove: HTMLButtonElement;
  props: HTMLElement;
  warnings: HTMLElement;
};

const IDLE = 'Add parts and wire them to the Uno, then press Run. To add a wire, click a pin, then another pin.';

export function createSimPanel(els: SimPanelEls) {
  const canvas = createCircuitCanvas(els.stage);
  const uno = canvas.uno as UnoElement;
  const sound = createBuzzerSound();
  let sim: SimHandle | undefined;
  let txTimer: ReturnType<typeof setTimeout> | undefined;
  let lastStatus = 0;

  // ── toolbar ──────────────────────────────────────────────────
  els.add.replaceChildren(new Option('Add a part…', ''));
  for (const def of Object.values(PARTS)) els.add.add(new Option(def.label, def.type));
  els.add.addEventListener('change', () => {
    const type = els.add.value as PartType;
    els.add.value = '';
    if (type) canvas.addPart(type);
    els.stage.focus();
  });
  els.remove.addEventListener('click', () => canvas.deleteSelected());

  function selectOptions(label: string, options: [string, string][], current: string, onChange: (v: string) => void) {
    const wrap = document.createElement('label');
    wrap.textContent = `${label} `;
    const sel = document.createElement('select');
    for (const [value, text] of options) sel.add(new Option(text, value, false, value === current));
    sel.addEventListener('change', () => onChange(sel.value));
    wrap.append(sel);
    return wrap;
  }

  function showSelection(s: Selection) {
    els.props.replaceChildren();
    els.remove.disabled = !s || !!sim;
    if (sim) return;
    if (!s) {
      els.status.textContent = IDLE;
      return;
    }
    if (s.kind === 'wire') {
      const w = canvas.get().wires[s.index];
      els.status.textContent = w ? `Wire from ${canvas.describe(w.from)} to ${canvas.describe(w.to)}.` : '';
      return;
    }
    const part = canvas.get().parts.find((p) => p.id === s.id);
    if (!part) return;
    const def = PARTS[part.type as PartType];
    els.status.textContent = `${def.label} ${part.id}. Drag it to move it.`;
    const props = part.props as Record<string, string | number>;
    if (part.type === 'led') {
      els.props.append(selectOptions('Color', LED_COLORS.map((c) => [c, c]), String(props.color ?? 'red'), (v) => canvas.setProp(part.id, 'color', v)));
    }
    if (part.type === 'resistor') {
      const ohms = (n: number) => (n >= 1000 ? `${n / 1000} kΩ` : `${n} Ω`);
      els.props.append(
        selectOptions('Value', RESISTOR_VALUES.map((n) => [String(n), ohms(n)]), String(props.value ?? 220), (v) => canvas.setProp(part.id, 'value', Number(v))),
      );
    }
    if (part.type === 'rgb-led' || part.type === '7segment') {
      els.props.append(
        selectOptions('Common pin', [['cathode', 'cathode (−)'], ['anode', 'anode (+)']], String(props.common ?? 'cathode'), (v) => canvas.setProp(part.id, 'common', v)),
      );
    }
  }
  canvas.onSelect(showSelection);

  // ── circuit check ────────────────────────────────────────────
  function showWarnings(list: CircuitWarning[]) {
    els.warnings.replaceChildren();
    els.warnings.hidden = list.length === 0;
    canvas.highlight(list.flatMap((w) => w.parts));
    if (!list.length) return;
    const head = document.createElement('p');
    head.textContent = list.length === 1 ? 'Check your wiring:' : `Check your wiring (${list.length} things):`;
    const ul = document.createElement('ul');
    for (const w of list) {
      const li = document.createElement('li');
      li.textContent = w.message;
      ul.append(li);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'quiet';
    close.textContent = 'Hide';
    close.addEventListener('click', () => showWarnings([]));
    els.warnings.append(head, ul, close);
  }

  // ── running ──────────────────────────────────────────────────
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

  const idle = (text: string) => {
    uno.led13 = false;
    uno.ledTX = false;
    uno.ledPower = false;
    canvas.lock(undefined);
    canvas.show(new Map(canvas.get().parts.map((p) => [p.id, offView(p.type as PartType)])));
    sound.stop();
    els.status.textContent = text;
    els.stop.disabled = true;
    els.restart.disabled = true;
    els.add.disabled = false;
  };

  els.stop.addEventListener('click', () => stop());
  els.restart.addEventListener('click', () => sim?.reset());
  idle(IDLE);

  function stop(text = 'Stopped. You can change the wiring now, then press Run again.') {
    sim?.stop();
    sim = undefined;
    idle(text);
  }

  return {
    canvas,
    get running() {
      return !!sim;
    },
    /** Call from the Run click, before any await, so the buzzer may play. */
    unlockSound: () => sound.unlock(),
    showWarnings,
    /** Show a freshly started simulation. */
    attach(handle: SimHandle) {
      stop();
      sim = handle;
      uno.ledPower = true;
      els.status.textContent = 'Running';
      els.stop.disabled = false;
      els.restart.disabled = false;
      els.add.disabled = true;
      els.remove.disabled = true;
      els.props.replaceChildren();
      canvas.lock((id, v) => handle.setInput(id, v));
      handle.onPins(showPins);
      handle.onParts((views) => {
        canvas.show(views);
        let freq = 0;
        for (const v of views.values()) if (v.kind === 'buzzer') freq = Math.max(freq, v.freq);
        sound.play(freq);
      });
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

function offView(type: PartType): PartView {
  switch (type) {
    case 'led':
      return { kind: 'led', brightness: 0 };
    case 'rgb-led':
      return { kind: 'rgb', r: 0, g: 0, b: 0 };
    case 'buzzer':
      return { kind: 'buzzer', freq: 0 };
    case '7segment':
      return { kind: '7segment', segments: [0, 0, 0, 0, 0, 0, 0, 0] };
    default:
      return { kind: 'none' };
  }
}
