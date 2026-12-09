import * as Blockly from 'blockly/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { astToBlocks, programToBlocksJson } from '../../src/ast/astToBlocks';
import { astToCpp } from '../../src/ast/astToCpp';
import { blocksToAst } from '../../src/ast/blocksToAst';
import type { Expr, Program, Stmt } from '../../src/ast/types';
import { emptyProgram } from '../../src/ast/types';
import { registerBlocks } from '../../src/blocks/definitions';
import { FIXTURES } from '../fixtures/programs';

beforeAll(() => registerBlocks());

const num = (text: string): Expr => ({ kind: 'num', text });
const id = (name: string): Expr => ({ kind: 'ident', name });
const callStmt = (callee: string, ...args: Expr[]): Stmt => ({ kind: 'expr', expr: { kind: 'call', callee, args } });

function roundTrip(p: Program): Program {
  const ws = new Blockly.Workspace();
  astToBlocks(p, ws);
  const back = blocksToAst(ws);
  ws.dispose();
  return back;
}

function load(json: object): Blockly.Workspace {
  const ws = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(json, ws);
  return ws;
}

describe('AST -> blocks -> AST', () => {
  for (const [name, program] of Object.entries(FIXTURES)) {
    it(`keeps the ${name} program unchanged`, () => {
      // Every fixture is fully block-representable: no grey raw blocks.
      expect(JSON.stringify(programToBlocksJson(program))).not.toMatch(/cpp_raw_/);
      expect(roundTrip(program)).toEqual(program);
      expect(astToCpp(roundTrip(program))).toBe(astToCpp(program));
    });
  }

  it('turns code with no block into grey raw C++ blocks', () => {
    const p: Program = {
      ...emptyProgram(),
      globals: [{ kind: 'raw', text: '#define LEDS 3' }],
      loop: [
        { kind: 'raw', text: 'switch (x) { default: break; }' },
        callStmt('analogReference', id('DEFAULT')),
        callStmt('delay', { kind: 'raw', text: 'x ? 1 : 2' }),
      ],
    };
    const json = programToBlocksJson(p) as { blocks: { blocks: { type: string }[] } };
    const text = JSON.stringify(json);
    expect(text).toContain('"type":"cpp_raw_stmt"');
    expect(text).toContain('"type":"cpp_raw_expr"');
    const back = roundTrip(p);
    expect(back.globals).toEqual([{ kind: 'raw', text: '#define LEDS 3' }]);
    // A call with no block keeps its exact C++ text.
    expect(back.loop[1]).toEqual({ kind: 'raw', text: 'analogReference(DEFAULT);' });
    expect(astToCpp(back)).toContain('  analogReference(DEFAULT);\n');
    expect(astToCpp(back)).toContain('  delay(x ? 1 : 2);\n');
  });

  it('turns a for loop with no block shape into raw C++, keeping its text', () => {
    const p: Program = {
      ...emptyProgram(),
      loop: [{ kind: 'for', body: [callStmt('delay', num('1'))] }],
    };
    expect(astToCpp(roundTrip(p))).toBe(astToCpp(p));
  });
});

describe('blocksToAst', () => {
  it('builds Blink from blocks a student would drag in', () => {
    const ws = load({
      blocks: {
        blocks: [
          {
            type: 'arduino_setup', x: 0, y: 0,
            inputs: {
              STACK: {
                block: {
                  type: 'io_pin_mode', fields: { MODE: 'OUTPUT' },
                  inputs: { PIN: { shadow: { type: 'io_pin', fields: { PIN: 'LED_BUILTIN' } } } },
                },
              },
            },
          },
          {
            type: 'arduino_loop', x: 0, y: 200,
            inputs: {
              STACK: {
                block: {
                  type: 'io_digital_write',
                  inputs: {
                    PIN: { shadow: { type: 'io_pin', fields: { PIN: 'LED_BUILTIN' } } },
                    LEVEL: { shadow: { type: 'io_level', fields: { LEVEL: 'HIGH' } } },
                  },
                  next: {
                    block: {
                      type: 'time_delay',
                      inputs: { MS: { shadow: { type: 'math_num', fields: { NUM: '1000' } } } },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    });
    expect(astToCpp(blocksToAst(ws))).toBe(
      'void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED_BUILTIN, HIGH);\n  delay(1000);\n}\n',
    );
  });

  it('declares a variable the student used but never made, as a global int', () => {
    const ws = load({
      variables: [{ name: 'score', id: 'v1', type: '' }],
      blocks: {
        blocks: [
          {
            type: 'arduino_loop',
            inputs: { STACK: { block: { type: 'var_change', fields: { VAR: { id: 'v1' } }, inputs: { VALUE: { shadow: { type: 'math_num', fields: { NUM: '1' } } } } } } },
          },
        ],
      },
    });
    const p = blocksToAst(ws);
    expect(p.globals).toEqual([{ kind: 'var', type: 'int', name: 'score', init: num('0') }]);
    expect(p.loop).toEqual([{ kind: 'assign', target: 'score', op: '+=', value: num('1') }]);
  });

  it('adds the Servo include and object for each servo', () => {
    const ws = load({
      variables: [{ name: 'arm', id: 's1', type: 'Servo' }],
      blocks: {
        blocks: [
          {
            type: 'arduino_setup',
            inputs: { STACK: { block: { type: 'servo_attach', fields: { SERVO: { id: 's1' } }, inputs: { PIN: { shadow: { type: 'io_pin', fields: { PIN: '9' } } } } } } },
          },
        ],
      },
    });
    expect(astToCpp(blocksToAst(ws))).toBe(
      '#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n}\n\nvoid loop() {\n}\n',
    );
  });

  it('turns variable names that are not legal C++ into legal identifiers', () => {
    const ws = load({
      variables: [{ name: 'my score', id: 'v1', type: '' }],
      blocks: { blocks: [{ type: 'arduino_loop', inputs: { STACK: { block: { type: 'var_incr', fields: { VAR: { id: 'v1' }, OP: '++' } } } } }] },
    });
    expect(astToCpp(blocksToAst(ws))).toContain('  my_score++;\n');
  });

  it('ignores loose blocks that are not inside on start, forever or a function', () => {
    const ws = load({ blocks: { blocks: [{ type: 'time_delay', inputs: { MS: { shadow: { type: 'math_num', fields: { NUM: '5' } } } } }] } });
    expect(blocksToAst(ws)).toEqual(emptyProgram());
  });

  it('fills an empty number slot with 0 so the code still compiles', () => {
    const ws = load({ blocks: { blocks: [{ type: 'arduino_loop', inputs: { STACK: { block: { type: 'time_delay' } } } }] } });
    expect(blocksToAst(ws).loop).toEqual([callStmt('delay', num('0'))]);
  });
});
