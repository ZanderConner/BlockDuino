// The real WebAssembly toolchain, loaded from public/avr/ in node.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSketch, type CompilerManifest, type EmscriptenFactory, type ToolName, type ToolchainEnv } from '../../src/compile/build';
import type { CompileOk } from '../../src/compile/types';
import { prepareCompiler } from '../../scripts/prepare-compiler.mjs';

const avr = fileURLToPath(new URL('../../public/avr/', import.meta.url));

export function nodeToolchain(): ToolchainEnv {
  const manifest: CompilerManifest = prepareCompiler({ quiet: true });
  const tools = new Map<ToolName, Promise<{ factory: EmscriptenFactory; wasm: WebAssembly.Module }>>();
  return {
    manifest,
    asset: async (p) => new Uint8Array(readFileSync(join(avr, 'assets', p))),
    tool: (name) => {
      if (!tools.has(name)) {
        tools.set(name, (async () => ({
          factory: (await import(pathToFileURL(join(avr, 'tools', `${name}.mjs`)).href)).default,
          wasm: await WebAssembly.compile(readFileSync(join(avr, 'tools', `${name}.wasm`))),
        }))());
      }
      return tools.get(name)!;
    },
  };
}

/** Compile or fail the test with the compiler log. */
export async function compileOrThrow(env: ToolchainEnv, src: string): Promise<CompileOk> {
  const r = await buildSketch(src, env);
  if (!r.ok) throw new Error(`compile failed:\n${r.log}`);
  return r;
}
