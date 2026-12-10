// Main-thread side of the compiler: compile(src) from ARCHITECTURE.md.
// The heavy work happens in compiler.worker.ts; this file only enforces the
// limits (64 KB source, 30 s) and turns failures into plain words.

import { COMPILE_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS, MAX_SOURCE_BYTES } from './toolchain';
import type { CompileErr, CompileResult } from './types';
import type { WorkerReply, WorkerRequest } from './compiler.worker';

export type { CompileErr, CompileOk, CompileResult } from './types';

export interface WorkerLike {
  postMessage(m: WorkerRequest): void;
  addEventListener(type: 'message', cb: (e: { data: WorkerReply }) => void): void;
  terminate(): void;
}

const err = (message: string, log = ''): CompileErr => ({ ok: false, errors: [{ line: 0, col: 0, message }], log });

export function createCompiler(makeWorker: () => WorkerLike) {
  let worker: WorkerLike | undefined;
  let nextId = 1;
  const pending = new Map<number, (r: CompileResult) => void>();
  const compilingCbs = new Map<number, () => void>();
  let progress: ((loaded: number, total: number) => void) | undefined;
  let readyWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];

  function get(): WorkerLike {
    if (worker) return worker;
    const w = makeWorker();
    w.addEventListener('message', ({ data }) => {
      if (w !== worker) return;
      switch (data.type) {
        case 'progress':
          progress?.(data.loaded, data.total);
          break;
        case 'ready':
          readyWaiters.forEach((r) => r.resolve());
          readyWaiters = [];
          break;
        case 'compiling':
          compilingCbs.get(data.id)?.();
          break;
        case 'result':
          pending.get(data.id)?.(data.result);
          pending.delete(data.id);
          break;
        case 'failed':
          if (data.id !== undefined) {
            pending.get(data.id)?.(err('BlockDuino could not download the compiler. Check the internet connection and try again.', data.message));
            pending.delete(data.id);
          } else {
            readyWaiters.forEach((r) => r.reject(new Error(data.message)));
            readyWaiters = [];
          }
      }
    });
    worker = w;
    return w;
  }

  function restart() {
    worker?.terminate();
    worker = undefined;
  }

  return {
    compile(src: string): Promise<CompileResult> {
      const size = new TextEncoder().encode(src).byteLength;
      if (size > MAX_SOURCE_BYTES) {
        return Promise.resolve(err(`This program is too long (${Math.ceil(size / 1024)} KB). The most BlockDuino can compile is 64 KB.`));
      }
      const id = nextId++;
      const w = get();
      return new Promise((resolve) => {
        const giveUp = (message: string) => {
          pending.delete(id);
          compilingCbs.delete(id);
          restart();
          resolve(err(message));
        };
        // A stalled download gets a long limit and its own message; compiling gets 30 s.
        let timer = setTimeout(
          () => giveUp('BlockDuino could not download the compiler: it is taking too long. Check the internet connection and try again.'),
          DOWNLOAD_TIMEOUT_MS,
        );
        compilingCbs.set(id, () => {
          clearTimeout(timer);
          timer = setTimeout(() => giveUp('Compiling took too long (over 30 seconds), so it was stopped. Try again, or make the program shorter.'), COMPILE_TIMEOUT_MS);
        });
        pending.set(id, (r) => {
          clearTimeout(timer);
          compilingCbs.delete(id);
          resolve(r);
        });
        w.postMessage({ type: 'compile', id, src });
      });
    },

    /** Download and prepare the compiler in the background. */
    prefetch(onProgress?: (loaded: number, total: number) => void): Promise<void> {
      progress = onProgress;
      const w = get();
      return new Promise((resolve, reject) => {
        readyWaiters.push({ resolve, reject });
        w.postMessage({ type: 'warmup' });
      });
    },
  };
}

export type Compiler = ReturnType<typeof createCompiler>;

/** The app's compiler, backed by a real module worker. */
export function browserCompiler(): Compiler {
  return createCompiler(() => new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike);
}
