import './styles.css';
import avrPackage from '@horang-corp/avr-gcc-wasm/package.json';
import { astToCpp } from './ast/astToCpp';
import { modeFromUrl } from './blocks/toolbox';
import { browserCompiler } from './compile/compiler';
import type { CompileResult } from './compile/types';
import { createBlocksEditor } from './editor/blocksEditor';
import { createCodeEditor } from './editor/codeEditor';
import { createOutput } from './editor/output';
import { createSync } from './editor/sync';
import { loadCppParser } from './ast/cppParser';
import treeSitterUrl from 'web-tree-sitter/web-tree-sitter.wasm?url';
import cppGrammarUrl from 'tree-sitter-cpp/tree-sitter-cpp.wasm?url';
import { createDownloader, saveHexFile, webSerialAvailable } from './flash/download';
import { choosePort, UnsupportedBoardError } from './flash/ports';
import { createSerialConnection } from './serial/connection';
import { createMonitor } from './serial/monitor';
import { sketchBaud } from './serial/parse';
import { setupTabs } from './editor/tabs';
import { createSimPanel } from './sim/panel';
import { checkCircuit } from './sim/check';
import { startSim } from './sim/sim';
import { starterProgram } from './project/starter';

const $ = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from index.html`);
  return el;
};

const mode = modeFromUrl(location.search);
$('mode-label').innerHTML =
  mode === 'advanced'
    ? 'All blocks · <a href="?">fewer blocks</a>'
    : 'Beginner blocks · <a href="?mode=advanced">all blocks</a>';

const banner = $('banner');
const showBanner = (message: string | null) => {
  banner.hidden = message === null;
  banner.textContent = message ?? '';
};

const blocks = createBlocksEditor($('blocks'), mode);
blocks.setProgram(starterProgram());
const code = createCodeEditor($('code'));
const output = createOutput({
  progress: $('progress'),
  bar: $('progress-bar'),
  text: $('output-text'),
  errors: $('output-errors'),
  onJump: (line, col) => code.reveal(line, col),
});

/** The last successful build, for Download and Run (later build steps). */
let lastBuild: { source: string; result: Extract<CompileResult, { ok: true }> } | undefined;

const sync = createSync({ blocks, text: code, onBanner: showBanner, onUnsupported: (r) => code.setUnsupported(r) });

// The C++ reader (tree-sitter, WebAssembly) loads after the page; until then
// the C++ view is read-only. Retries with growing waits, like the compiler.
const startParser = (attempt = 1): Promise<void> =>
  loadCppParser({ grammar: cppGrammarUrl, runtime: treeSitterUrl })
    .then((parse) => sync.setParser(parse))
    .catch(() => {
      if (attempt < 5) setTimeout(() => void startParser(attempt + 1), 1000 * 2 ** (attempt - 1));
      else showBanner('The C++ reader could not load, so typing C++ is off. Reload the page to try again.');
    });
if (document.readyState === 'complete') void startParser();
else window.addEventListener('load', () => void startParser(), { once: true });

// ── compiler ──────────────────────────────────────────────────
const compiler = browserCompiler();
let compilerReady = false;

/**
 * Register the service worker that caches the compiler (keyed by its version)
 * so it downloads once per Chromebook. Resolves once it controls this page, so
 * the compiler worker started afterwards has its downloads cached too.
 */
async function serviceWorkerReady(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js?avr=${avrPackage.version}`, {
      scope: import.meta.env.BASE_URL,
    });
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
      setTimeout(resolve, 5000); // never block compiling on the cache
    });
  } catch {
    /* no cache, still works */
  }
}

const cacheReady = serviceWorkerReady();

// Prefetch after page load, with a "Getting the compiler ready…" bar.
// Retries on its own a few times: school Wi-Fi drops downloads.
const startPrefetch = async (attempt = 1): Promise<void> => {
  output.progress(0, 1);
  await cacheReady;
  return compiler
    .prefetch((loaded, total) => {
      if (!compilerReady) output.progress(loaded, total);
    })
    .then(() => {
      compilerReady = true;
      output.ready();
    })
    .catch(() => {
      if (compilerReady) return;
      if (attempt < 4) {
        setTimeout(() => void startPrefetch(attempt + 1), 2000 * attempt);
        return;
      }
      output.message('The compiler could not be downloaded yet. It will try again when you press Verify.', 'bad');
    });
};
if (document.readyState === 'complete') void startPrefetch();
else window.addEventListener('load', () => void startPrefetch(), { once: true });

const verifyButton = $('btn-verify') as HTMLButtonElement;
const downloadButton = $('btn-download') as HTMLButtonElement;
const setBusy = (busy: boolean) => {
  verifyButton.disabled = busy;
  downloadButton.disabled = busy;
  ($('btn-run') as HTMLButtonElement).disabled = busy;
};

async function verify(): Promise<CompileResult> {
  // The text the student sees: after a blocks edit it is astToCpp(program), and after a
  // C++ edit it is what they typed, so error line numbers match the editor (ADR-0008).
  const source = code.getText();
  const wasBusy = verifyButton.disabled;
  setBusy(true);
  if (compilerReady) output.message('Checking your program…');
  else output.waitForCompiler();
  try {
    await cacheReady; // start the compiler worker under the service worker
    const result = await compiler.compile(source);
    compilerReady = true;
    output.result(result, result.ok ? [{ label: 'Save .hex file', onClick: () => saveHexFile(result) }] : []);
    code.setErrors(result.ok ? [] : result.errors);
    lastBuild = result.ok ? { source, result } : undefined;
    return result;
  } finally {
    if (!wasBusy) setBusy(false);
  }
}

verifyButton.addEventListener('click', () => void verify());

// ── serial monitor and plotter ────────────────────────────────
let baudChoice: 'auto' | number = 'auto';
const monitorBaud = () => (baudChoice === 'auto' ? sketchBaud(sync.program()) : baudChoice);

const connection = createSerialConnection({
  onData: (bytes) => monitor.feed(bytes),
  onStatus: (s) => monitor.status(s, connection.baud),
});
const monitor = createMonitor(
  {
    status: $('serial-status'),
    baud: $('serial-baud') as HTMLSelectElement,
    connect: $('serial-connect') as HTMLButtonElement,
    clear: $('serial-clear') as HTMLButtonElement,
    log: $('serial-log'),
    form: $('serial-form') as HTMLFormElement,
    input: $('serial-input') as HTMLInputElement,
    canvas: $('plot-canvas') as HTMLCanvasElement,
    legend: $('plot-legend'),
    hint: $('plot-hint'),
  },
  {
    async connect() {
      if (simPanel.running) simPanel.stop();
      if (!webSerialAvailable()) {
        output.message('Reading from the board needs Chrome or Edge on a computer or Chromebook.', 'bad');
        return;
      }
      try {
        const port = connection.port ?? (await choosePort(navigator.serial));
        if (port) await connection.attach(port, monitorBaud());
      } catch (err) {
        if (err instanceof UnsupportedBoardError) output.message(err.message, 'bad');
        else throw err;
      }
    },
    disconnect: () => connection.detach(),
    send: async (text) => {
      const sim = simPanel.handle;
      if (sim) sim.sendSerial(new TextEncoder().encode(text + '\n'));
      else await connection.send(text);
    },
    setBaud(choice) {
      baudChoice = choice;
      void connection.setBaud(monitorBaud());
    },
  },
);
monitor.status('disconnected', connection.baud);
if (webSerialAvailable()) {
  // The same board plugged back in: keep reading without a click.
  navigator.serial.addEventListener('connect', (e) => void connection.reconnected(e.target as SerialPort));
}
const tabs = setupTabs(['tab-code', 'tab-serial', 'tab-plot', 'tab-sim'].map((id) => $(id) as HTMLButtonElement), (id) => {
  if (id === 'tab-plot') monitor.redraw();
});

// ── simulator ─────────────────────────────────────────────────
const runButton = $('btn-run') as HTMLButtonElement;
const simPanel = createSimPanel({
  stage: $('sim-stage'),
  status: $('sim-status'),
  stop: $('sim-stop') as HTMLButtonElement,
  restart: $('sim-restart') as HTMLButtonElement,
  add: $('sim-add') as HTMLSelectElement,
  remove: $('sim-delete') as HTMLButtonElement,
  props: $('sim-props'),
  warnings: $('sim-warnings'),
});
$('sim-stop').addEventListener('click', () => monitor.status('disconnected', connection.baud));

async function run() {
  simPanel.unlockSound();
  const result = await verify();
  if (!result.ok) return;
  // The same .hex the board would get (ARCHITECTURE.md hard constraint).
  await connection.release(); // the serial pane now shows the simulator
  const circuit = simPanel.canvas.get();
  // Warn about wiring mistakes, but never block the run.
  simPanel.showWarnings(checkCircuit(circuit, code.getText()));
  const sim = startSim(result.hex, circuit);
  simPanel.attach(sim);
  sim.onSerial((bytes) => monitor.feed(bytes));
  monitor.status('simulator', connection.baud);
  monitor.note('— simulator started —');
  tabs.select('tab-sim');
}
runButton.addEventListener('click', () => void run());

// ── download (flash the board over Web Serial) ────────────────
const downloader = createDownloader({
  verify,
  output,
  setBusy,
  saveHex: (r) => saveHexFile(r),
  currentPort: () => connection.port,
  beforeFlash: () => {
    simPanel.stop();
    return connection.release();
  },
  onFlashed: (port) => {
    // Reconnect the monitor on its own, at the new program's speed.
    void connection.attach(port, monitorBaud()).then(() => monitor.note('— new program started —'));
  },
});
downloadButton.addEventListener('click', () => void downloader.download());

const about = $('about') as HTMLDialogElement;
$('btn-about').addEventListener('click', () => {
  about.showModal();
  const notices = $('about-notices');
  if (notices.dataset.loaded) return;
  fetch(`${import.meta.env.BASE_URL}avr/THIRD_PARTY_NOTICES.md`)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .then((text) => {
      notices.textContent = text;
      notices.dataset.loaded = '1';
    })
    .catch(() => (notices.textContent = 'Could not load the notices file.'));
});

setupDivider($('divider'), $('blocks'), () => {
  // Blockly does not watch its container's size.
  window.dispatchEvent(new Event('resize'));
});

// Handy while developing and for e2e tests; later steps read state through these.
// ── ephemeral IDE (ADR-0007) ──────────────────────────────────
// Nothing is saved, so ask before leaving once the student has changed anything.
const startSource = astToCpp(sync.program());
// (compares the AST, so re-spacing the C++ alone does not count as a change)
window.addEventListener('beforeunload', (e) => {
  const c = simPanel.canvas.get();
  const changed = astToCpp(sync.program()) !== startSource || c.parts.length > 0 || c.wires.length > 0;
  if (changed) e.preventDefault();
});

Object.assign(window, { blockduino: { sync, blocks, code, compiler, verify, downloader, connection, simPanel, lastBuild: () => lastBuild, compilerReady: () => compilerReady } });

function setupDivider(divider: HTMLElement, left: HTMLElement, onResize: () => void) {
  const setPct = (pct: number) => {
    left.style.flexBasis = `${Math.min(80, Math.max(25, pct))}%`;
    onResize();
  };
  divider.addEventListener('pointerdown', (e) => {
    divider.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setPct((ev.clientX / window.innerWidth) * 100);
    const up = () => {
      divider.removeEventListener('pointermove', move);
      divider.removeEventListener('pointerup', up);
    };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', up);
  });
  divider.addEventListener('keydown', (e) => {
    const current = (left.getBoundingClientRect().width / window.innerWidth) * 100;
    if (e.key === 'ArrowLeft') setPct(current - 5);
    if (e.key === 'ArrowRight') setPct(current + 5);
  });
}
