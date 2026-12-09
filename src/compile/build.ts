// The compile pipeline: cc1plus -> avr-as -> avr-ld -> avr-objcopy, each a
// WebAssembly build of the real GNU tool from @horang-corp/avr-gcc-wasm.
// I/O is injected (ToolchainEnv) so the same code runs in the browser worker
// and in node integration tests.

import {
  FLASH_BUDGET, SKETCH_NAME, elfMemoryUse, friendlyMessage, parseDiagnostics, selectObjects, wrapSource,
} from './toolchain';
import { unpack } from './pack';
import type { CompileResult } from './types';

export type ToolName = 'cc1plus' | 'avr-as' | 'avr-ld' | 'avr-objcopy';
export const TOOLS: readonly ToolName[] = ['cc1plus', 'avr-as', 'avr-ld', 'avr-objcopy'];

/** Written by scripts/prepare-compiler.mjs into public/avr/manifest.json. */
export type CompilerManifest = {
  format: number;
  package: string;
  version: string;
  headers: string[];
  /** All headers in one file (see pack.ts). */
  headerPack: string;
  coreObjects: string[];
  libraries: Record<string, { header: string; objects: string[] }>;
  libs: string[];
  ldscript: string;
  files: { path: string; bytes: number }[];
  totalBytes: number;
};

type EmscriptenFS = {
  mkdir(path: string): void;
  writeFile(path: string, data: string | Uint8Array): void;
  readFile(path: string): Uint8Array;
};
type EmscriptenModule = { FS: EmscriptenFS; callMain(args: string[]): number };
export type EmscriptenFactory = (options: Record<string, unknown>) => Promise<EmscriptenModule>;

export interface ToolchainEnv {
  manifest: CompilerManifest;
  /** Bytes of a file under assets/, e.g. "/objects/core_main.o". */
  asset(path: string): Promise<Uint8Array>;
  /** The tool's JS glue and its compiled WebAssembly module. */
  tool(name: ToolName): Promise<{ factory: EmscriptenFactory; wasm: WebAssembly.Module }>;
}

const INCLUDE_DIRS = [
  '/arduino/core',
  '/arduino/variant',
  '/arduino/libraries/Wire/src',
  '/arduino/libraries/Wire/src/utility',
  '/libraries/Servo/src',
  '/libraries/Servo/src/avr',
];

function cc1plusArgs(): string[] {
  return [
    '-quiet',
    '-imultilib', 'avr5',
    '-D__AVR_ATmega328P__',
    '-D__AVR_DEVICE_NAME__=atmega328p',
    '-DF_CPU=16000000L',
    '-DARDUINO=10819',
    '-DARDUINO_AVR_UNO',
    '-DARDUINO_ARCH_AVR',
    '-isystem', '/sysroot/gcc/include',
    '-isystem', '/sysroot/avr/include',
    ...INCLUDE_DIRS.flatMap((d) => ['-I', d]),
    '/build/sketch.cpp',
    '-mn-flash=1',
    '-mno-skip-bug',
    '-dumpbase', 'sketch.cpp',
    '-mmcu=avr5',
    '-auxbase-strip', '/build/sketch.s',
    '-Os',
    '-std=gnu++11',
    '-fpermissive',
    '-fno-exceptions',
    '-fno-threadsafe-statics',
    '-fno-rtti',
    '-fno-enforce-eh-specs',
    '-ffunction-sections',
    '-fdata-sections',
    '-fdiagnostics-color=never',
    '-o', '/build/sketch.s',
  ];
}

function ldArgs(objects: string[], libs: string[]): string[] {
  const crt = libs.find((l) => l.endsWith('.o'))!;
  return [
    '-m', 'avr5',
    // SRAM starts at 0x100 on the ATmega328P (0x60-0xFF are I/O registers).
    '-Tdata=0x800100',
    '--gc-sections',
    '-o', '/build/sketch.elf',
    crt,
    '/build/sketch.o',
    ...objects,
    '-L/libs',
    '-lm', '-lc', '-lgcc',
  ];
}

function mkdirs(fs: EmscriptenFS, path: string) {
  let cur = '';
  for (const part of path.split('/').slice(1, -1)) {
    cur += '/' + part;
    try {
      fs.mkdir(cur);
    } catch {
      /* exists */
    }
  }
}

function put(fs: EmscriptenFS, path: string, data: string | Uint8Array) {
  mkdirs(fs, path);
  fs.writeFile(path, data);
}

type ToolRun = { status: number; output?: Uint8Array };

async function runTool(
  env: ToolchainEnv, name: ToolName, args: string[], stderr: string[],
  setup: (fs: EmscriptenFS) => Promise<void> | void, outputPath: string,
): Promise<ToolRun> {
  const { factory, wasm } = await env.tool(name);
  const mod = await factory({
    noInitialRun: true,
    print: () => {},
    printErr: (line: string) => {
      if (line) stderr.push(`[${name}] ${line}`);
    },
    // Reuse the compiled module: instantiating is cheap, compiling 14 MB is not.
    instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      WebAssembly.instantiate(wasm, imports).then((instance) => receive(instance, wasm));
      return {};
    },
  });
  await setup(mod.FS);
  let status = 0;
  try {
    status = mod.callMain(args) ?? 0;
  } catch (err) {
    const e = err as { status?: number; message?: string };
    status = typeof e.status === 'number' ? e.status : 1;
    if (status === 0 && !/exit\(0\)/.test(String(e.message))) status = 1;
    if (typeof e.status !== 'number') stderr.push(`[${name}] ${String(e.message ?? err)}`);
  }
  if (status !== 0) return { status };
  try {
    return { status, output: mod.FS.readFile(outputPath) };
  } catch {
    stderr.push(`[${name}] did not produce ${outputPath}`);
    return { status: 1 };
  }
}

/** Compile one sketch (C++ text) to Intel HEX. Never throws for user mistakes. */
export async function buildSketch(src: string, env: ToolchainEnv): Promise<CompileResult> {
  const { manifest } = env;
  const stderr: string[] = [];
  const fail = (): CompileResult => {
    const found = parseDiagnostics(stderr);
    const errors = (found.length ? found : [{ line: 0, col: 0, message: 'The compiler stopped with an error. See the log for details.' }])
      .map((d) => ({ ...d, message: friendlyMessage(d.message) }));
    return { ok: false, errors, log: stderr.join('\n') };
  };

  const asm = await runTool(env, 'cc1plus', cc1plusArgs(), stderr, async (fs) => {
    for (const [path, bytes] of unpack(await env.asset(manifest.headerPack))) put(fs, path, bytes);
    put(fs, '/build/sketch.cpp', wrapSource(src));
  }, '/build/sketch.s');
  if (!asm.output) return fail();

  const obj = await runTool(env, 'avr-as', ['-mmcu=atmega328p', '-o', '/build/sketch.o', '/build/sketch.s'], stderr,
    (fs) => put(fs, '/build/sketch.s', asm.output!), '/build/sketch.o');
  if (!obj.output) return fail();

  // Link like an archive: only objects that define something still needed.
  const candidatePaths = [...manifest.coreObjects, ...Object.values(manifest.libraries).flatMap((l) => l.objects)];
  const candidates = await Promise.all(candidatePaths.map(async (p) => [p, await env.asset(p)] as [string, Uint8Array]));
  const crt = await env.asset(manifest.libs.find((l) => l.endsWith('.o'))!);
  const objects = selectObjects([crt, obj.output], candidates);
  const elf = await runTool(env, 'avr-ld', ldArgs(objects, manifest.libs), stderr, async (fs) => {
    put(fs, '/build/sketch.o', obj.output!);
    const paths = [manifest.ldscript, ...objects, ...manifest.libs];
    const bytes = await Promise.all(paths.map((p) => env.asset(p)));
    paths.forEach((p, i) => put(fs, p, bytes[i]!));
  }, '/build/sketch.elf');
  if (!elf.output) return fail();

  const hex = await runTool(env, 'avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', '/build/sketch.elf', '/build/sketch.hex'], stderr,
    (fs) => put(fs, '/build/sketch.elf', elf.output!), '/build/sketch.hex');
  if (!hex.output) return fail();

  const { flashBytes, ramBytes } = elfMemoryUse(elf.output);
  return {
    ok: true,
    hex: new TextDecoder().decode(hex.output),
    flashBytes,
    ramBytes,
    log: [...stderr, `Sketch uses ${flashBytes} bytes of ${FLASH_BUDGET} (flash) and ${ramBytes} bytes of RAM.`].join('\n'),
  };
}

export { SKETCH_NAME };
