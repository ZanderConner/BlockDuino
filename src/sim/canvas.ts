// The circuit canvas: the virtual Uno plus parts the student drags in and
// wires up. Editing works while the simulator is stopped; while it runs the
// wiring is locked and clicks go to the parts (press a button, turn a knob).

import '@wokwi/elements/dist/esm/arduino-uno-element.js';
import '@wokwi/elements/dist/esm/led-element.js';
import '@wokwi/elements/dist/esm/rgb-led-element.js';
import '@wokwi/elements/dist/esm/pushbutton-element.js';
import '@wokwi/elements/dist/esm/potentiometer-element.js';
import '@wokwi/elements/dist/esm/photoresistor-sensor-element.js';
import '@wokwi/elements/dist/esm/servo-element.js';
import '@wokwi/elements/dist/esm/buzzer-element.js';
import '@wokwi/elements/dist/esm/hc-sr04-element.js';
import '@wokwi/elements/dist/esm/7segment-element.js';
import '@wokwi/elements/dist/esm/resistor-element.js';
import { PARTS, type PartType } from './parts/catalog';
import type { Circuit } from './sim';
import type { PartView } from './solve';

type Part = Circuit['parts'][number];
type Wire = Circuit['wires'][number];
type Pin = { name: string; x: number; y: number };
type PinElement = HTMLElement & { pinInfo?: Pin[] };
// Element properties we set (wokwi elements are lit components).
type AnyEl = HTMLElement & Record<string, unknown>;

const SVG = 'http://www.w3.org/2000/svg';
const UNO_ID = 'uno';
const MARGIN = 16;
const ID_PREFIX: Record<PartType, string> = {
  led: 'led', 'rgb-led': 'rgb', pushbutton: 'button', potentiometer: 'knob', photoresistor: 'light',
  servo: 'servo', buzzer: 'buzzer', ultrasonic: 'distance', '7segment': 'digit', resistor: 'r',
};
export const LED_COLORS = ['red', 'green', 'yellow', 'blue', 'white'];
export const RESISTOR_VALUES = [220, 330, 1000, 10000];
const WIRE_COLORS = ['#1a9e3a', '#1f6fd1', '#e07b00', '#8a3fd1', '#0f9fa8'];

export function wireColor(from: string, to: string, n: number): string {
  const ends = [from, to];
  if (ends.some((e) => /^uno:GND/.test(e))) return '#222';
  if (ends.some((e) => /^uno:(5V|3\.3V)$/.test(e))) return '#d22';
  return WIRE_COLORS[n % WIRE_COLORS.length]!;
}

export type Selection = { kind: 'part'; id: string } | { kind: 'wire'; index: number } | undefined;

export interface CircuitCanvas {
  get(): Circuit;
  set(c: Circuit): void;
  onChange(cb: (c: Circuit) => void): void;
  onSelect(cb: (s: Selection) => void): void;
  addPart(type: PartType): string;
  connect(from: string, to: string): void;
  deleteSelected(): void;
  select(s: Selection): void;
  readonly selection: Selection;
  setProp(id: string, key: string, value: string | number): void;
  /** Lock editing and send part inputs (button, knob, sliders) to `input`. */
  lock(input: ((partId: string, value: number) => void) | undefined): void;
  show(views: Map<string, PartView>): void;
  highlight(ids: string[]): void;
  readonly uno: HTMLElement;
  /** Describe a pin for status text, e.g. "LED led1, long leg (+)". */
  describe(ref: string): string;
  fit(): void;
  /** Resolves when newly added parts have been measured and placed. */
  settled(): Promise<unknown>;
}

export function createCircuitCanvas(stage: HTMLElement): CircuitCanvas {
  let circuit: Circuit = { version: 1, parts: [], wires: [] };
  let selection: Selection;
  let pending: string | undefined; // wire being drawn from this pin
  let locked = false;
  let input: ((partId: string, value: number) => void) | undefined;
  let scale = 1;
  /** Student zoom on top of fit-to-pane, and pan offset in screen px. */
  let zoom = 1;
  let pan = { x: 0, y: 0 };
  const changeCbs: ((c: Circuit) => void)[] = [];
  const selectCbs: ((s: Selection) => void)[] = [];
  const values = new Map<string, number>();
  let pendingPlacement: Promise<unknown> = Promise.resolve();

  stage.replaceChildren();
  stage.tabIndex = 0;
  const world = document.createElement('div');
  world.className = 'circuit';
  const uno = document.createElement('wokwi-arduino-uno');
  uno.id = 'sim-uno';
  uno.className = 'part-el';
  const unoBox = document.createElement('div');
  unoBox.className = 'part uno';
  unoBox.dataset.id = UNO_ID;
  unoBox.append(uno);
  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add('wires');
  const rubber = document.createElementNS(SVG, 'line');
  rubber.classList.add('rubber');
  world.append(unoBox, svg);
  stage.append(world);

  const boxes = new Map<string, HTMLDivElement>([[UNO_ID, unoBox]]);
  const el = (id: string) => boxes.get(id)?.firstElementChild as AnyEl | undefined;

  const changed = () => {
    redraw();
    changeCbs.forEach((cb) => cb(api.get()));
  };

  // ── coordinates ──────────────────────────────────────────────
  const toWorld = (e: PointerEvent) => {
    const r = world.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const posOf = (id: string) => (id === UNO_ID ? { x: 0, y: 0 } : circuit.parts.find((p) => p.id === id) ?? { x: 0, y: 0 });
  function pinsOf(id: string): Pin[] {
    const e = el(id) as PinElement | undefined;
    return e?.pinInfo ?? [];
  }
  function pinPos(ref: string): { x: number; y: number } | undefined {
    const [id, name] = ref.split(/:(.*)/s) as [string, string];
    const pin = pinsOf(id).find((p) => p.name === name);
    if (!pin) return undefined;
    const at = posOf(id);
    return { x: at.x + pin.x, y: at.y + pin.y };
  }

  function fit() {
    let w = 0;
    let h = 0;
    for (const [id, box] of boxes) {
      const at = posOf(id);
      w = Math.max(w, at.x + box.offsetWidth);
      h = Math.max(h, at.y + box.offsetHeight);
    }
    if (!w || !h) return;
    world.style.width = `${w}px`;
    world.style.height = `${h}px`;
    const sw = stage.clientWidth - 2 * MARGIN;
    const sh = stage.clientHeight - 2 * MARGIN;
    scale = Math.max(0.4, Math.min(sw / w, sh / h, 2.5)) * zoom;
    const ox = Math.max(MARGIN, (stage.clientWidth - w * scale) / 2) + pan.x;
    const oy = Math.max(MARGIN, (stage.clientHeight - h * scale) / 2) + pan.y;
    world.style.transform = `translate(${ox}px, ${oy}px) scale(${scale})`;
  }

  /** Zoom by `factor`, keeping the point under (cx, cy) in place (screen px in the stage). */
  function zoomBy(factor: number, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
    const next = Math.min(4, Math.max(1, zoom * factor));
    if (next === zoom) return;
    const r = world.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    const wx = (s.left + cx - r.left) / scale;
    const wy = (s.top + cy - r.top) / scale;
    zoom = next;
    if (zoom === 1) pan = { x: 0, y: 0 };
    fit();
    const r2 = world.getBoundingClientRect();
    pan.x += s.left + cx - (r2.left + wx * scale);
    pan.y += s.top + cy - (r2.top + wy * scale);
    fit();
  }

  const zoomBar = document.createElement('div');
  zoomBar.className = 'zoom-bar';
  for (const [label, text, act] of [
    ['Zoom in on the circuit', '+', () => zoomBy(1.4)],
    ['Zoom out of the circuit', '−', () => zoomBy(1 / 1.4)],
    ['Fit the circuit in view', 'Fit', () => ((zoom = 1), (pan = { x: 0, y: 0 }), fit())],
  ] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', act);
    zoomBar.append(b);
  }
  stage.append(zoomBar);
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const s = stage.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - s.left, e.clientY - s.top);
  }, { passive: false });
  new ResizeObserver(() => fit()).observe(stage);

  // ── drawing ──────────────────────────────────────────────────
  function redraw() {
    for (const p of circuit.parts) {
      const box = boxes.get(p.id);
      if (box) {
        box.style.left = `${p.x}px`;
        box.style.top = `${p.y}px`;
      }
    }
    for (const [id, box] of boxes) {
      box.classList.toggle('selected', selection?.kind === 'part' && selection.id === id);
    }
    const w = world.style.width;
    svg.setAttribute('width', w || '0');
    svg.setAttribute('height', world.style.height || '0');
    svg.replaceChildren();
    circuit.wires.forEach((wire, i) => {
      const a = pinPos(wire.from);
      const b = pinPos(wire.to);
      if (!a || !b) return;
      const g = document.createElementNS(SVG, 'g');
      g.classList.add('wire');
      if (selection?.kind === 'wire' && selection.index === i) g.classList.add('selected');
      for (const cls of ['hit', 'line']) {
        const l = document.createElementNS(SVG, 'line');
        l.classList.add(cls);
        l.setAttribute('x1', String(a.x));
        l.setAttribute('y1', String(a.y));
        l.setAttribute('x2', String(b.x));
        l.setAttribute('y2', String(b.y));
        if (cls === 'line') l.setAttribute('stroke', wire.color);
        g.append(l);
      }
      g.dataset.index = String(i);
      const t = document.createElementNS(SVG, 'title');
      t.textContent = `${api.describe(wire.from)} → ${api.describe(wire.to)}`;
      g.append(t);
      svg.append(g);
    });
    if (locked) return;
    for (const id of boxes.keys()) {
      for (const pin of pinsOf(id)) {
        const ref = `${id}:${pin.name}`;
        const at = posOf(id);
        // Header pins are 2.54 mm (9.6 px) apart: the hit area fills the gap.
        const g = document.createElementNS(SVG, 'g');
        g.classList.add('pin');
        if (ref === pending) g.classList.add('pending');
        g.dataset.ref = ref;
        for (const [cls, rad] of [['hit', 4.8], ['dot', 2.2]] as const) {
          const c = document.createElementNS(SVG, 'circle');
          c.classList.add(cls);
          c.setAttribute('cx', String(at.x + pin.x));
          c.setAttribute('cy', String(at.y + pin.y));
          c.setAttribute('r', String(rad));
          g.append(c);
        }
        const t = document.createElementNS(SVG, 'title');
        t.textContent = api.describe(ref);
        g.append(t);
        svg.append(g);
      }
    }
    if (pending) svg.append(rubber);
  }

  function makeBox(p: Part): HTMLDivElement {
    const def = PARTS[p.type as PartType];
    const box = document.createElement('div');
    box.className = 'part';
    box.dataset.id = p.id;
    const e = document.createElement(def?.tag ?? 'div') as AnyEl;
    e.className = 'part-el';
    box.append(e);
    const label = document.createElement('span');
    label.className = 'part-label';
    label.textContent = p.id;
    box.append(label);
    if (def?.input && (p.type === 'photoresistor' || p.type === 'ultrasonic')) {
      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'part-control';
      Object.assign(range, { min: def.input.min, max: def.input.max, step: def.input.step });
      range.value = String(values.get(p.id) ?? def.input.initial);
      const unit = def.input.unit ?? '';
      range.setAttribute('aria-label', `${def.label} ${p.id} ${def.input.label}`);
      const out = document.createElement('output');
      out.className = 'part-value';
      const say = () => (out.textContent = `${def.input!.label}: ${range.value}${unit === '%' ? '%' : ` ${unit}`}`);
      say();
      range.addEventListener('input', () => {
        say();
        values.set(p.id, Number(range.value));
        input?.(p.id, Number(range.value));
      });
      box.append(range, out);
    }
    if (p.type === 'pushbutton') {
      e.addEventListener('button-press', () => input?.(p.id, 1));
      e.addEventListener('button-release', () => input?.(p.id, 0));
    }
    if (p.type === 'potentiometer') {
      Object.assign(e, { min: 0, max: 1023, step: 1, value: values.get(p.id) ?? 512 });
      e.addEventListener('input', () => {
        const v = Math.round(Number(e.value));
        values.set(p.id, v);
        input?.(p.id, v);
      });
    }
    applyProps(p, e);
    return box;
  }

  function applyProps(p: Part, e: AnyEl) {
    const props = p.props as Record<string, string | number>;
    if (p.type === 'led' && props.color) e.color = props.color;
    if (p.type === 'resistor') e.value = String(props.value ?? 220);
    if (p.type === '7segment') e.color = 'red';
  }

  function rebuild() {
    for (const [id, box] of boxes) if (id !== UNO_ID) box.remove();
    for (const id of [...boxes.keys()]) if (id !== UNO_ID) boxes.delete(id);
    for (const p of circuit.parts) {
      const box = makeBox(p);
      boxes.set(p.id, box);
      world.insertBefore(box, svg);
    }
    requestAnimationFrame(() => {
      fit();
      redraw();
    });
    redraw();
  }

  // ── editing ──────────────────────────────────────────────────
  /** First free spot below the Uno, filling rows as wide as the board (keeps it big in a narrow pane). */
  function freeSpot(id: string, w: number, h: number) {
    const unoW = unoBox.offsetWidth || 275;
    const top = (unoBox.offsetHeight || 205) + 24;
    const gap = 14;
    const taken = (x: number, y: number) =>
      circuit.parts.some((p) => {
        if (p.id === id) return false;
        const b = boxes.get(p.id);
        const pw = b?.offsetWidth ?? 60;
        const ph = b?.offsetHeight ?? 60;
        return x < p.x + pw + gap && p.x < x + w + gap && y < p.y + ph + gap && p.y < y + h + gap;
      });
    const maxX = Math.max(unoW, w) - w;
    for (let y = top; y < top + 2000; y += 8) {
      for (let x = 0; x <= maxX; x += 8) if (!taken(x, y)) return { x, y };
    }
    return { x: 0, y: top };
  }

  function nextId(type: PartType) {
    const prefix = ID_PREFIX[type];
    let n = 1;
    while (circuit.parts.some((p) => p.id === `${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  }

  stage.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    const pin = target.closest?.('g.pin') as SVGGElement | null;
    const wire = target.closest?.('g.wire') as SVGGElement | null;
    const box = target.closest?.('.part') as HTMLDivElement | null;
    // Zoom buttons and sliders keep a half-drawn wire.
    if (target.closest('.zoom-bar') || target.closest('.part-control')) return;
    if (locked) {
      if (!box) panFrom(e);
      return;
    }
    if (pin) {
      e.preventDefault();
      const ref = pin.dataset.ref!;
      if (!pending) {
        pending = ref;
        const at = pinPos(ref)!;
        rubber.setAttribute('x1', String(at.x));
        rubber.setAttribute('y1', String(at.y));
        rubber.setAttribute('x2', String(at.x));
        rubber.setAttribute('y2', String(at.y));
        redraw();
        selectCbs.forEach((cb) => cb(selection));
      } else if (ref === pending) {
        pending = undefined;
        redraw();
        selectCbs.forEach((cb) => cb(selection));
      } else {
        const from = pending;
        pending = undefined;
        api.connect(from, ref);
      }
      return;
    }
    if (pending && !box && !wire) {
      // Drag the background to pan to the other end; a plain click cancels.
      panFrom(e, () => {
        pending = undefined;
        redraw();
        selectCbs.forEach((cb) => cb(selection));
      });
      return;
    }
    if (pending) {
      pending = undefined;
      redraw();
      selectCbs.forEach((cb) => cb(selection));
      return;
    }
    if (wire) {
      api.select({ kind: 'wire', index: Number(wire.dataset.index) });
      return;
    }
    if (box && box.dataset.id !== UNO_ID) {
      // Drag the part (and keep the element itself from reacting).
      e.preventDefault();
      e.stopPropagation();
      const id = box.dataset.id!;
      const part = circuit.parts.find((p) => p.id === id)!;
      const start = toWorld(e);
      const orig = { x: part.x, y: part.y };
      let moved = false;
      box.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const at = toWorld(ev);
        const dx = at.x - start.x;
        const dy = at.y - start.y;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        part.x = Math.max(0, Math.round((orig.x + dx) / 4) * 4);
        part.y = Math.max(0, Math.round((orig.y + dy) / 4) * 4);
        redraw();
      };
      const up = () => {
        box.removeEventListener('pointermove', move);
        box.removeEventListener('pointerup', up);
        box.removeEventListener('pointercancel', up);
        if (moved) {
          fit();
          changed();
        }
        api.select({ kind: 'part', id });
      };
      box.addEventListener('pointermove', move);
      box.addEventListener('pointerup', up);
      box.addEventListener('pointercancel', up);
      return;
    }
    api.select(undefined);
    panFrom(e);
  }, true);

  /** Drag the empty background to move the view (when zoomed in). `onClick` runs if it was just a click. */
  function panFrom(e: PointerEvent, onClick?: () => void) {
    const start = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    let moved = false;
    stage.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      if (zoom === 1) return;
      pan = { x: start.px + ev.clientX - start.x, y: start.py + ev.clientY - start.y };
      fit();
    };
    const up = () => {
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', up);
      if (!moved) onClick?.();
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
  }

  stage.addEventListener('pointermove', (e) => {
    if (!pending) return;
    const at = toWorld(e);
    rubber.setAttribute('x2', String(at.x));
    rubber.setAttribute('y2', String(at.y));
  });

  stage.addEventListener('keydown', (e) => {
    if (locked) return;
    if (e.key === 'Escape' && pending) {
      pending = undefined;
      redraw();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
      e.preventDefault();
      api.deleteSelected();
    }
  });

  // ── API ──────────────────────────────────────────────────────
  const api: CircuitCanvas = {
    get: () => structuredClone(circuit),
    set(c) {
      circuit = structuredClone(c);
      selection = undefined;
      pending = undefined;
      rebuild();
    },
    onChange: (cb) => void changeCbs.push(cb),
    onSelect: (cb) => void selectCbs.push(cb),
    addPart(type) {
      const def = PARTS[type];
      const id = nextId(type);
      const part: Part = { id, type, x: 0, y: 0, props: { ...def.defaults } };
      const box = makeBox(part);
      box.style.visibility = 'hidden';
      world.insertBefore(box, svg);
      boxes.set(id, box);
      circuit.parts.push(part);
      selection = { kind: 'part', id };
      // Measure once the element has drawn itself, then place it.
      const place = () => {
        Object.assign(part, freeSpot(id, box.offsetWidth || 60, box.offsetHeight || 60));
        box.style.visibility = '';
        fit();
        changed();
        selectCbs.forEach((cb) => cb(selection));
      };
      place();
      box.style.visibility = 'hidden';
      const done = (box.firstElementChild as { updateComplete?: Promise<unknown> }).updateComplete ?? Promise.resolve();
      pendingPlacement = done.then(() => new Promise((ok) => requestAnimationFrame(ok))).then(place);
      return id;
    },
    connect(from, to) {
      if (from === to) return;
      const dup = circuit.wires.some((w) => (w.from === from && w.to === to) || (w.from === to && w.to === from));
      if (!dup) circuit.wires.push({ from, to, color: wireColor(from, to, circuit.wires.length) } satisfies Wire);
      selection = undefined;
      changed();
      selectCbs.forEach((cb) => cb(selection));
    },
    deleteSelected() {
      if (!selection || locked) return;
      if (selection.kind === 'wire') circuit.wires.splice(selection.index, 1);
      else {
        const id = selection.id;
        circuit.parts = circuit.parts.filter((p) => p.id !== id);
        circuit.wires = circuit.wires.filter((w) => !w.from.startsWith(`${id}:`) && !w.to.startsWith(`${id}:`));
        boxes.get(id)?.remove();
        boxes.delete(id);
        values.delete(id);
        fit();
      }
      selection = undefined;
      changed();
      selectCbs.forEach((cb) => cb(selection));
    },
    select(s) {
      selection = s;
      redraw();
      selectCbs.forEach((cb) => cb(selection));
    },
    get selection() {
      return selection;
    },
    setProp(id, key, value) {
      const p = circuit.parts.find((x) => x.id === id);
      if (!p) return;
      (p.props as Record<string, unknown>)[key] = value;
      const e = el(id);
      if (e) applyProps(p, e);
      changed();
    },
    lock(cb) {
      locked = !!cb;
      input = cb;
      pending = undefined;
      stage.classList.toggle('locked', locked);
      if (cb) {
        selection = undefined;
        // Send the current knob/slider values so the sketch sees them from the start.
        for (const p of circuit.parts) {
          const v = values.get(p.id);
          if (v !== undefined && p.type !== 'pushbutton') cb(p.id, v);
        }
      }
      redraw();
      selectCbs.forEach((s) => s(selection));
    },
    show(views) {
      for (const [id, v] of views) {
        const e = el(id);
        if (!e) continue;
        switch (v.kind) {
          case 'led':
            e.value = v.brightness > 0.01;
            e.brightness = Math.max(0.15, v.brightness);
            break;
          case 'rgb':
            Object.assign(e, { ledRed: v.r, ledGreen: v.g, ledBlue: v.b });
            break;
          case 'servo':
            if (v.angle !== null) e.angle = v.angle;
            break;
          case 'buzzer':
            e.hasSignal = v.freq > 0;
            break;
          case '7segment':
            e.values = v.segments;
            break;
        }
      }
    },
    highlight(ids) {
      for (const [id, box] of boxes) box.classList.toggle('warn', ids.includes(id));
    },
    uno,
    describe(ref) {
      const [id, name] = ref.split(/:(.*)/s) as [string, string];
      if (id === UNO_ID) {
        const n = name.replace(/\.\d+$/, '');
        return /^\d+$/.test(n) ? `Uno pin ${n}` : `Uno ${n}`;
      }
      const p = circuit.parts.find((x) => x.id === id);
      const def = PARTS[p?.type as PartType];
      const pin = def?.pins.find((x) => x.name === name || name.startsWith(`${x.name}.`));
      return `${def?.label ?? 'Part'} ${id}, ${pin?.label ?? name}`;
    },
    fit,
    settled: () => pendingPlacement,
  };

  requestAnimationFrame(() => {
    fit();
    redraw();
  });
  return api;
}

/** Plays the buzzer through Web Audio while the simulator runs. */
export function createBuzzerSound() {
  let ctx: AudioContext | undefined;
  let osc: OscillatorNode | undefined;
  let freq = 0;
  return {
    /** Call from a click (browsers only allow sound after one). */
    unlock() {
      ctx ??= new AudioContext();
      void ctx.resume();
    },
    play(f: number) {
      if (!ctx || f === freq) return;
      freq = f;
      if (f <= 0) {
        osc?.stop();
        osc = undefined;
        return;
      }
      if (!osc) {
        osc = ctx.createOscillator();
        osc.type = 'square';
        const gain = ctx.createGain();
        gain.gain.value = 0.04;
        osc.connect(gain).connect(ctx.destination);
        osc.start();
      }
      osc.frequency.setValueAtTime(f, ctx.currentTime);
    },
    stop() {
      this.play(0);
    },
  };
}
