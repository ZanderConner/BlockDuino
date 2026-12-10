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
  /** The compiler is downloaded and compiling has started (the compile timeout starts now). */
  | { type: 'compiling'; id: number }
  | { type: 'result'; id: number; result: CompileResult }
  | { type: 'failed'; id?: number; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const avrBase = new URL(`${import.meta.env.BASE_URL}avr/`, scope.location.origin);
const post = (m: WorkerReply) => scope.postMessage(m);

let manifestP: Promise<CompilerManifest> | undefined;
const assets = new Map<string, Promise<Uint8Array>>();
const tools = new Map<ToolName, Promise<{ factory: EmscriptenFactory; wasm: WebAssembly.Module }>>();
let loaded = 0;

/** Cache a download, but forget it if it fails so the next call retries it. */
function remember<K, V>(map: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> {
  let p = map.get(key);
  if (!p) {
    p = load();
    map.set(key, p);
    p.catch(() => map.delete(key));
  }
  return p;
}

const manifest = () => {
  const p = (manifestP ??= fetchOk(new URL('manifest.json', avrBase)).then((r) => r.json() as Promise<CompilerManifest>));
  p.catch(() => (manifestP = undefined));
  return p;
};

class NotFound extends Error {}

/**
 * Retry, waiting longer each time: school Wi-Fi drops requests, and moving
 * between access points cancels every download in flight for a few seconds
 * (net::ERR_NETWORK_CHANGED). Waits 1, 2, 4, 8 s: about 15 s in all.
 */
async function retry<T>(load: () => Promise<T>): Promise<T> {
  const attempts = 5;
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (err) {
      if (err instanceof NotFound || attempt >= attempts) throw err;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
  }
}

function fetchOk(url: URL): Promise<Response> {
  return retry(async () => {
    const res = await fetch(url);
    if (res.ok) return res;
    // A missing file will not appear by retrying.
    throw new (res.status === 404 ? NotFound : Error)(`${url.pathname}: HTTP ${res.status}`);
  });
}

function asset(path: string): Promise<Uint8Array> {
  return remember(assets, path, () =>
    fetchOk(new URL(`assets${path}`, avrBase))
      .then((r) => r.arrayBuffer())
      .then((b) => {
        loaded += b.byteLength;
        return new Uint8Array(b);
      }),
  );
}

function tool(name: ToolName) {
  return remember(tools, name, async () => {
    const glue = new URL(`tools/${name}.mjs`, avrBase).href;
    const [mod, wasm] = await Promise.all([
      retry(() => import(/* @vite-ignore */ glue) as Promise<{ default: EmscriptenFactory }>),
      fetchOk(new URL(`tools/${name}.wasm`, avrBase)).then(async (r) => {
        const bytes = await r.arrayBuffer();
        loaded += bytes.byteLength;
        return WebAssembly.compile(bytes);
      }),
    ]);
    return { factory: mod.default, wasm };
  });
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
    await downloadAll(m);
  } finally {
    clearInterval(timer);
  }
  post({ type: 'progress', loaded: total, total });
  post({ type: 'ready' });
}

function downloadAll(m: CompilerManifest) {
  const assetPaths = m.files.map((f) => f.path).filter((p) => !p.startsWith('/tools/'));
  return Promise.all([...TOOLS.map(tool), ...assetPaths.map(asset)]);
}

scope.addEventListener('message', async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'warmup') await warmup();
    else {
      // Download first (cached after the first time), so slow Wi-Fi never counts as compile time.
      await downloadAll(await manifest());
      post({ type: 'compiling', id: msg.id });
      post({ type: 'result', id: msg.id, result: await buildSketch(msg.src, await env()) });
    }
  } catch (err) {
    // Failed downloads were already forgotten (see remember()); the rest stay cached.
    post({ type: 'failed', id: msg.type === 'compile' ? msg.id : undefined, message: String((err as Error).message ?? err) });
  }
});
