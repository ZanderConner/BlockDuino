import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCompiler, type WorkerLike } from '../../src/compile/compiler';
import type { WorkerReply, WorkerRequest } from '../../src/compile/compiler.worker';

class FakeWorker implements WorkerLike {
  sent: WorkerRequest[] = [];
  terminated = false;
  private listeners: ((e: { data: WorkerReply }) => void)[] = [];
  postMessage(m: WorkerRequest) {
    this.sent.push(m);
  }
  addEventListener(_type: 'message', cb: (e: { data: WorkerReply }) => void) {
    this.listeners.push(cb);
  }
  terminate() {
    this.terminated = true;
  }
  reply(m: WorkerReply) {
    for (const l of this.listeners) l({ data: m });
  }
}

let workers: FakeWorker[];
const make = () => {
  const w = new FakeWorker();
  workers.push(w);
  return w;
};

beforeEach(() => {
  workers = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('compile()', () => {
  it('passes the source to the worker and returns its result', async () => {
    const c = createCompiler(make);
    const p = c.compile('void setup(){}');
    const req = workers[0]!.sent[0] as Extract<WorkerRequest, { type: 'compile' }>;
    expect(req).toMatchObject({ type: 'compile', src: 'void setup(){}' });
    workers[0]!.reply({ type: 'result', id: req.id, result: { ok: true, hex: ':00000001FF', flashBytes: 0, ramBytes: 0, log: '' } });
    expect(await p).toMatchObject({ ok: true, hex: ':00000001FF' });
  });

  it('refuses sketches over 64 KB without compiling', async () => {
    const c = createCompiler(make);
    const r = await c.compile('x'.repeat(64 * 1024 + 1));
    expect(r.ok).toBe(false);
    expect(workers).toHaveLength(0);
    if (!r.ok) expect(r.errors[0]!.message).toMatch(/too long/);
  });

  it('gives up after 30 s of compiling, stops the worker, and uses a fresh one next time', async () => {
    const c = createCompiler(make);
    const p = c.compile('void loop(){}');
    const req = workers[0]!.sent[0] as Extract<WorkerRequest, { type: 'compile' }>;
    workers[0]!.reply({ type: 'compiling', id: req.id });
    vi.advanceTimersByTime(30_000);
    const r = await p;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]!.message).toMatch(/took too long/);
    expect(workers[0]!.terminated).toBe(true);
    void c.compile('void loop(){}');
    expect(workers).toHaveLength(2);
  });

  it('does not count downloading the compiler as compiling time (slow school Wi-Fi)', async () => {
    const c = createCompiler(make);
    const p = c.compile('void loop(){}');
    const req = workers[0]!.sent[0] as Extract<WorkerRequest, { type: 'compile' }>;
    vi.advanceTimersByTime(90_000); // still downloading
    workers[0]!.reply({ type: 'compiling', id: req.id });
    vi.advanceTimersByTime(10_000);
    workers[0]!.reply({ type: 'result', id: req.id, result: { ok: true, hex: ':00000001FF', flashBytes: 0, ramBytes: 0, log: '' } });
    expect((await p).ok).toBe(true);
    expect(workers[0]!.terminated).toBe(false);
  });

  it('gives up on a download that stalls for 3 minutes, and says it is the connection', async () => {
    const c = createCompiler(make);
    const p = c.compile('void loop(){}');
    vi.advanceTimersByTime(180_000);
    const r = await p;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]!.message).toMatch(/download the compiler/i);
  });

  it('explains when the compiler files could not be downloaded', async () => {
    const c = createCompiler(make);
    const p = c.compile('void loop(){}');
    const req = workers[0]!.sent[0] as Extract<WorkerRequest, { type: 'compile' }>;
    workers[0]!.reply({ type: 'failed', id: req.id, message: 'cc1plus.wasm: HTTP 404' });
    const r = await p;
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0]!.message).toMatch(/could not download the compiler/i);
      expect(r.log).toContain('HTTP 404');
    }
  });

  it('reports download progress while getting ready', async () => {
    const c = createCompiler(make);
    const seen: number[] = [];
    const ready = c.prefetch((loaded, total) => seen.push(loaded / total));
    expect(workers[0]!.sent[0]).toEqual({ type: 'warmup' });
    workers[0]!.reply({ type: 'progress', loaded: 5, total: 10 });
    workers[0]!.reply({ type: 'ready' });
    await ready;
    expect(seen).toEqual([0.5]);
  });
});
