// Serial monitor and plotter panels. Data comes from the board's serial port
// (or, from build step 7, the simulated USART) through `feed()`.

import { LineBuffer, parsePlotLine, PlotSeries } from './parse';
import type { ConnectionStatus } from './connection';

export const BAUD_CHOICES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200] as const;
const MAX_LINES = 2000;
const COLORS = ['#0a7cba', '#d9480f', '#2b8a3e', '#ae3ec9', '#e67700', '#1098ad', '#c2255c', '#5c7cfa'];

export type MonitorEls = {
  status: HTMLElement;
  baud: HTMLSelectElement;
  connect: HTMLButtonElement;
  clear: HTMLButtonElement;
  log: HTMLElement;
  form: HTMLFormElement;
  input: HTMLInputElement;
  canvas: HTMLCanvasElement;
  legend: HTMLElement;
  hint: HTMLElement;
};

export type MonitorActions = {
  /** Connect button: pick/open the board (runs inside the click). */
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  send(text: string): Promise<void>;
  /** "auto" = use the rate from Serial.begin in the program. */
  setBaud(choice: 'auto' | number): void;
};

export function createMonitor(els: MonitorEls, actions: MonitorActions) {
  const lines = new LineBuffer();
  const plot = new PlotSeries(300);
  let drawQueued = false;
  let connected = false;

  // ── serial log ──────────────────────────────────────────────
  const atBottom = () => els.log.scrollHeight - els.log.scrollTop - els.log.clientHeight < 24;

  function appendLines(newLines: string[]) {
    if (!newLines.length) return;
    const stick = atBottom();
    const frag = document.createDocumentFragment();
    for (const l of newLines) {
      const div = document.createElement('div');
      div.textContent = l || '\u00a0';
      frag.append(div);
    }
    els.log.append(frag);
    while (els.log.childElementCount > MAX_LINES) els.log.firstElementChild!.remove();
    if (stick) els.log.scrollTop = els.log.scrollHeight;
  }

  // ── plotter ─────────────────────────────────────────────────
  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      draw();
    });
  }

  function draw() {
    const c = els.canvas;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (!w || !h) return; // hidden tab
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    els.hint.hidden = plot.series.size > 0;
    if (!plot.series.size) return;

    let [lo, hi] = plot.range();
    if (lo === hi) {
      lo -= 1;
      hi += 1;
    }
    const pad = (hi - lo) * 0.08;
    lo -= pad;
    hi += pad;
    const left = 48;
    const y = (v: number) => h - 8 - ((v - lo) / (hi - lo)) * (h - 16);

    g.font = '12px system-ui, sans-serif';
    g.fillStyle = '#5b6577';
    g.strokeStyle = '#e3e7ee';
    g.lineWidth = 1;
    for (const v of [hi - pad, (hi + lo) / 2, lo + pad]) {
      g.beginPath();
      g.moveTo(left, y(v));
      g.lineTo(w, y(v));
      g.stroke();
      g.fillText(formatNum(v), 4, y(v) + 4);
    }

    let i = 0;
    els.legend.replaceChildren();
    // Series are aligned sample-by-sample; grow from the left until the
    // window is full (at least 50 samples wide), then scroll.
    const longest = Math.max(...[...plot.series.values()].map((p) => p.length));
    const step = (w - left) / (Math.max(50, longest) - 1);
    for (const [label, points] of plot.series) {
      const color = COLORS[i++ % COLORS.length]!;
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.beginPath();
      let pen = false;
      points.forEach((v, k) => {
        if (Number.isNaN(v)) {
          pen = false;
          return;
        }
        const x = left + k * step;
        if (pen) g.lineTo(x, y(v));
        else g.moveTo(x, y(v));
        pen = true;
      });
      g.stroke();

      const item = document.createElement('span');
      item.className = 'plot-legend-item';
      const chip = document.createElement('i');
      chip.style.background = color;
      const last = [...points].reverse().find((v) => !Number.isNaN(v));
      item.append(chip, `${label}: ${last === undefined ? '–' : formatNum(last)}`);
      els.legend.append(item);
    }
  }

  // ── controls ────────────────────────────────────────────────
  els.baud.replaceChildren(
    new Option('Auto (from the program)', 'auto'),
    ...BAUD_CHOICES.map((b) => new Option(`${b} baud`, String(b))),
  );
  els.baud.addEventListener('change', () => actions.setBaud(els.baud.value === 'auto' ? 'auto' : Number(els.baud.value)));
  els.connect.addEventListener('click', () => void (connected ? actions.disconnect() : actions.connect()));
  els.clear.addEventListener('click', () => {
    els.log.replaceChildren();
    plot.clear();
    queueDraw();
  });
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.input.value;
    if (!text) return;
    void actions.send(text);
    els.input.value = '';
  });
  new ResizeObserver(() => queueDraw()).observe(els.canvas);

  return {
    /** Bytes from the board (or simulator). */
    feed(bytes: Uint8Array) {
      const newLines = lines.push(bytes);
      appendLines(newLines);
      let plotted = false;
      for (const l of newLines) {
        const values = parsePlotLine(l);
        if (values) {
          plot.add(values);
          plotted = true;
        }
      }
      if (plotted) queueDraw();
    },

    status(s: ConnectionStatus | 'simulator', baud: number) {
      connected = s === 'connected';
      els.connect.textContent = connected ? 'Disconnect' : 'Connect to board';
      els.input.disabled = !connected && s !== 'simulator';
      els.status.dataset.state = s;
      els.status.textContent = {
        connected: `Connected to the board at ${baud} baud`,
        disconnected: 'Not connected',
        lost: 'The board was unplugged. Plug it back in to keep reading.',
        busy: 'The board is busy. Close other tabs or programs that use it, then press Connect.',
        simulator: 'Showing the simulator',
      }[s];
    },

    /** Note in the log (e.g. "Board restarted"), visually distinct from board output. */
    note(text: string) {
      const div = document.createElement('div');
      div.className = 'serial-note';
      div.textContent = text;
      els.log.append(div);
      els.log.scrollTop = els.log.scrollHeight;
    },

    redraw: queueDraw,
  };
}

function formatNum(v: number): string {
  if (Math.abs(v) >= 1000 || Number.isInteger(v)) return String(Math.round(v));
  return v.toFixed(Math.abs(v) < 10 ? 2 : 1);
}
