/// <reference lib="webworker" />
// Compiler worker. Lives for the whole session so the 14 MB cc1plus module is
// compiled once and every asset is fetched once (the service worker caches
// them across sessions). The main thread terminates it if a build hangs.

import { TOOLS, buildSketch, type CompilerManifest, type EmscriptenFactory, type ToolName, type ToolchainEnv } from './build';
import type { CompileResult } from './types';

export type WorkerRequest = { type: 'warmup' } | { type: 'compile'; id: number; src: string };
export type WorkerReply =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'result'; id: number; result: CompileResult }
  | { type: 'failed'; id?: number; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const avrBase = new URL(`${import.meta.env.BASE_URL}avr/`, scope.location.origin);
const post = (m: WorkerReply) => scope.postMessage(m);

let manifestP: Promise<CompilerManifest> | undefined;
const assets = new Map<string, Promise<Uint8Array>>();
const tools = new Map<ToolName, Promise<{ factory: EmscriptenFactory; wasm: WebAssembly.Module }>>();
let loaded = 0;

const manifest = () =>
  (manifestP ??= fetch(new URL('manifest.json', avrBase)).then((r) => {
    if (!r.ok) throw new Error(`manifest.json: HTTP ${r.status}`);
    return r.json() as Promise<CompilerManifest>;
  }));

async function fetchOk(url: URL): Promise<Response> {
  // One retry: school Wi-Fi drops requests, and so can a service worker
  // that takes over while the first download is in flight.
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      if (attempt >= 2) throw new Error(`${url.pathname}: HTTP ${res.status}`);
    } catch (err) {
      if (attempt >= 2) throw err;
    }
  }
}

function asset(path: string): Promise<Uint8Array> {
  let p = assets.get(path);
  if (!p) {
    p = fetchOk(new URL(`assets${path}`, avrBase))
      .then((r) => r.arrayBuffer())
      .then((b) => {
        loaded += b.byteLength;
        return new Uint8Array(b);
      });
    assets.set(path, p);
  }
  return p;
}

function tool(name: ToolName) {
  let p = tools.get(name);
  if (!p) {
    p = (async () => {
      const glue = new URL(`tools/${name}.mjs`, avrBase).href;
      const [mod, wasm] = await Promise.all([
        import(/* @vite-ignore */ glue) as Promise<{ default: EmscriptenFactory }>,
        fetchOk(new URL(`tools/${name}.wasm`, avrBase)).then(async (r) => {
          const bytes = await r.arrayBuffer();
          loaded += bytes.byteLength;
          return WebAssembly.compile(bytes);
        }),
      ]);
      return { factory: mod.default, wasm };
    })();
    tools.set(name, p);
  }
  return p;
}

async function env(): Promise<ToolchainEnv> {
  return { manifest: await manifest(), asset, tool };
}

/** Fetch and compile everything up front, reporting progress for the loading bar. */
async function warmup() {
  const m = await manifest();
  const total = m.totalBytes;
  const timer = setInterval(() => post({ type: 'progress', loaded, total }), 250);
  try {
    const assetPaths = m.files.map((f) => f.path).filter((p) => !p.startsWith('/tools/'));
    await Promise.all([...TOOLS.map(tool), ...assetPaths.map(asset)]);
  } finally {
    clearInterval(timer);
  }
  post({ type: 'progress', loaded: total, total });
  post({ type: 'ready' });
}

scope.addEventListener('message', async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'warmup') await warmup();
    else post({ type: 'result', id: msg.id, result: await buildSketch(msg.src, await env()) });
  } catch (err) {
    // Clear failed fetches so the next attempt retries them.
    manifestP = undefined;
    assets.clear();
    tools.clear();
    loaded = 0;
    post({ type: 'failed', id: msg.type === 'compile' ? msg.id : undefined, message: String((err as Error).message ?? err) });
  }
});
