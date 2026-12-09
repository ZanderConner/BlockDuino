import * as Blockly from 'blockly/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { astToCpp } from '../../src/ast/astToCpp';
import { blocksToAst } from '../../src/ast/blocksToAst';
import { registerBlocks } from '../../src/blocks/definitions';
import { functionsFlyout, modeFromUrl, servosFlyout, toolbox, variablesFlyout } from '../../src/blocks/toolbox';

beforeAll(() => registerBlocks());

type Entry = { kind: string; type?: string; [k: string]: unknown };

function staticBlocks(mode: 'beginner' | 'advanced'): Entry[] {
  return toolbox(mode).contents.flatMap((c) => (c.contents ?? []) as Entry[]).filter((e) => e.kind === 'block');
}

/** Drop a toolbox block into a sketch, the way a student would, and print the C++. */
function codeFor(entry: Entry, ws: Blockly.Workspace): string {
  const { kind: _kind, ...state } = entry;
  const block = Blockly.serialization.blocks.append(state as never, ws);
  const loop = ws.newBlock('arduino_loop');
  if (block.outputConnection) {
    const holder = ws.newBlock('serial_println');
    holder.getInput('VALUE')!.connection!.connect(block.outputConnection);
    loop.getInput('STACK')!.connection!.connect(holder.previousConnection!);
  } else if (block.previousConnection) {
    loop.getInput('STACK')!.connection!.connect(block.previousConnection);
  }
  return astToCpp(blocksToAst(ws));
}

describe('toolbox', () => {
  it('starts in beginner mode unless ?mode=advanced', () => {
    expect(modeFromUrl('')).toBe('beginner');
    expect(modeFromUrl('?mode=advanced')).toBe('advanced');
    expect(modeFromUrl('?mode=hacker')).toBe('beginner');
  });

  it('shows fewer blocks to beginners', () => {
    const beginner = new Set(staticBlocks('beginner').map((e) => e.type));
    const advanced = new Set(staticBlocks('advanced').map((e) => e.type));
    expect([...beginner].every((t) => advanced.has(t))).toBe(true);
    expect(advanced.size).toBeGreaterThan(beginner.size);
    expect(beginner.has('cpp_raw_stmt')).toBe(false);
  });

  for (const mode of ['beginner', 'advanced'] as const) {
    it(`every ${mode} block loads and produces C++`, () => {
      for (const entry of staticBlocks(mode)) {
        const ws = new Blockly.Workspace();
        expect(Blockly.Blocks[entry.type!], entry.type).toBeDefined();
        const code = codeFor(entry, ws);
        expect(code, entry.type).toContain('void loop()');
        ws.dispose();
      }
    });
  }

  it('offers variable blocks once a variable exists', () => {
    const ws = new Blockly.Workspace();
    expect(variablesFlyout(ws, 'beginner')).toHaveLength(1); // just the button
    ws.getVariableMap().createVariable('score', '');
    const entries = variablesFlyout(ws, 'beginner') as Entry[];
    expect(entries.map((e) => e.type ?? e.kind)).toEqual(['button', 'var_declare', 'var_set', 'var_change', 'var_get']);
    expect(codeFor(entries[2]!, ws)).toContain('  score = 0;\n');
  });

  it('offers servo blocks once a servo exists', () => {
    const ws = new Blockly.Workspace();
    ws.getVariableMap().createVariable('arm', 'Servo');
    const entries = servosFlyout(ws, 'beginner') as Entry[];
    expect(codeFor(entries[2]!, ws)).toBe('#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n}\n\nvoid loop() {\n  arm.write(90);\n}\n');
  });

  it('offers a call block for each function the student made', () => {
    const ws = new Blockly.Workspace();
    const def = ws.newBlock('func_def');
    def.setFieldValue('flash', 'NAME');
    def.setFieldValue('int pin, int times', 'PARAMS');
    const entries = functionsFlyout(ws, 'beginner') as Entry[];
    const call = entries.find((e) => e.type === 'func_call_stmt')!;
    expect(codeFor(call, ws)).toContain('void flash(int pin, int times) {\n}\n\nvoid setup() {\n}\n\nvoid loop() {\n  flash(0, 0);\n}\n');
  });

  it('rejects function inputs that are not "type name" pairs', () => {
    const ws = new Blockly.Workspace();
    const def = ws.newBlock('func_def');
    def.setFieldValue('int pin, banana', 'PARAMS');
    expect(def.getFieldValue('PARAMS')).toBe('');
    def.setFieldValue('int  pin ,float speed', 'PARAMS');
    expect(def.getFieldValue('PARAMS')).toBe('int pin, float speed');
  });
});
