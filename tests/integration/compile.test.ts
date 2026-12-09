// Runs the real WebAssembly AVR toolchain in node. Slow-ish (seconds), but it
// is the only proof that blocks -> C++ -> .hex actually works.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { astToCpp } from '../../src/ast/astToCpp';
import { buildSketch, type CompilerManifest, type EmscriptenFactory, type ToolName, type ToolchainEnv } from '../../src/compile/build';
import { FLASH_BUDGET, countHexDataBytes } from '../../src/compile/toolchain';
import type { CompileErr, CompileOk } from '../../src/compile/types';
import { prepareCompiler } from '../../scripts/prepare-compiler.mjs';
import { FIXTURES } from '../fixtures/programs';

const avr = fileURLToPath(new URL('../../public/avr/', import.meta.url));
let env: ToolchainEnv;

beforeAll(() => {
  const manifest: CompilerManifest = prepareCompiler({ quiet: true });
  const tools = new Map<ToolName, Promise<{ factory: EmscriptenFactory; wasm: WebAssembly.Module }>>();
  env = {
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
}, 300_000);

const BLINK = `void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  delay(1000);
}
`;

describe('buildSketch (real toolchain)', { timeout: 120_000 }, () => {
  it('compiles Blink to Intel HEX', async () => {
    const r = (await buildSketch(BLINK, env)) as CompileOk;
    expect(r.ok, (r as unknown as CompileErr).log).toBe(true);
    expect(r.hex.startsWith(':')).toBe(true);
    expect(r.hex.trimEnd().endsWith(':00000001FF')).toBe(true);
    expect(r.flashBytes).toBe(countHexDataBytes(r.hex));
    expect(r.flashBytes).toBeGreaterThan(500);
    // The Arduino IDE builds Blink to 924 bytes; Serial must not be linked in.
    expect(r.flashBytes).toBeLessThan(1100);
    expect(r.ramBytes).toBeGreaterThan(0);
    expect(r.ramBytes).toBeLessThan(100);
  });

  it('links Servo and Wire only when the sketch uses them', async () => {
    const src = '#include <Servo.h>\n#include <Wire.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n  Wire.begin();\n}\n\nvoid loop() {\n  arm.write(90);\n}\n';
    const withLibs = (await buildSketch(src, env)) as CompileOk;
    expect(withLibs.ok, (withLibs as unknown as CompileErr).log).toBe(true);
    const blink = (await buildSketch(BLINK, env)) as CompileOk;
    expect(withLibs.flashBytes).toBeGreaterThan(blink.flashBytes + 1000);
  });

  it('reports a typo at its line, in plain words', async () => {
    const r = (await buildSketch(BLINK.replace('digitalWrite(LED_BUILTIN, LOW)', 'digitalWrit(LED_BUILTIN, LOW)'), env)) as CompileErr;
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatchObject({ line: 8, col: 3 });
    expect(r.errors[0]!.message).toMatch(/I don't know what "digitalWrit" is/);
  });

  it('says which library is missing', async () => {
    const r = (await buildSketch('#include <Adafruit_NeoPixel.h>\n' + BLINK, env)) as CompileErr;
    expect(r.ok).toBe(false);
    expect(r.errors[0]!.message).toMatch(/"Adafruit_NeoPixel" library is not available/);
  });

  for (const [name, program] of Object.entries(FIXTURES)) {
    it(`compiles the C++ generated for the ${name} blocks`, async () => {
      const r = await buildSketch(astToCpp(program), env);
      expect(r.ok, r.log).toBe(true);
      expect((r as CompileOk).flashBytes).toBeLessThanOrEqual(FLASH_BUDGET);
    });
  }
});
