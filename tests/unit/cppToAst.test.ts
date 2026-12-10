import * as Blockly from 'blockly/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { astToBlocks } from '../../src/ast/astToBlocks';
import { astToCpp } from '../../src/ast/astToCpp';
import { blocksToAst } from '../../src/ast/blocksToAst';
import { loadCppParser } from '../../src/ast/cppParser';
import type { Program } from '../../src/ast/types';
import { registerBlocks } from '../../src/blocks/definitions';
import type { CppParser } from '../../src/editor/sync';
import { FIXTURES } from '../fixtures/programs';

const KNOB = [
  '#include <Servo.h>',
  '',
  '// Knob turns the servo',
  'Servo myServo;',
  'const int potPin = A0;',
  'int angle;',
  '',
  'int clamp(int v, int lo, int hi) {',
  '  if (v < lo) {',
  '    return lo;',
  '  } else if (v > hi) {',
  '    return hi;',
  '  }',
  '  return v;',
  '}',
  '',
  'void setup() {',
  '  Serial.begin(9600);',
  '  myServo.attach(9);',
  '}',
  '',
  'void loop() {',
  '  int val = analogRead(potPin);',
  '  angle = clamp(map(val, 0, 1023, 0, 180), 0, 180);',
  '  myServo.write(angle);',
  '  Serial.print("angle: ");',
  '  Serial.println(angle);',
  '  for (int i = 0; i < 3; i++) {',
  '    delay(5);',
  '  }',
  '  while (millis() < 10) {',
  '  }',
  '  if (!(val > 10 && val < 20) || val == -1) {',
  '    tone(8, 440, 100);',
  '  }',
  '  delay(15); /* settle */',
  '}',
  '',
].join('\n');

let parse: CppParser;
beforeAll(async () => {
  registerBlocks();
  parse = await loadCppParser({ grammar: 'node_modules/tree-sitter-cpp/tree-sitter-cpp.wasm' });
});

/** The AST without source ranges, for comparing with hand-made programs. */
const bare = (p: Program): Program => JSON.parse(JSON.stringify(p, (k, v) => (k === 'range' ? undefined : v)));
/** Text with whitespace removed outside string literals: what must survive a round trip. */
const ink = (s: string) => (s.match(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\S/g) ?? []).join('');
const roundTrip = (src: string) => astToCpp(parse(src).program);

describe('cppToAst: C++ to the shared AST', () => {
  /** `-2` prints the same as minus-applied-to-2; the reader always gives the number. */
  const foldNegatives = (p: Program): Program =>
    JSON.parse(JSON.stringify(p), (_k, v) =>
      v && v.kind === 'unary' && v.op === '-' && v.operand?.kind === 'num' && !v.operand.text.startsWith('-') ? { kind: 'num', text: `-${v.operand.text}` } : v,
    );

  for (const [name, program] of Object.entries(FIXTURES)) {
    it(`reads back the ${name} program exactly`, () => {
      const text = astToCpp(program);
      const back = bare(parse(text).program);
      expect(astToCpp(back)).toBe(text);
      expect(back).toEqual(foldNegatives(program));
    });
  }

  it('ignores how the student spaced things', () => {
    const src = 'void setup(){pinMode( LED_BUILTIN,OUTPUT );}\nvoid loop()\n{\n\tdigitalWrite(LED_BUILTIN , HIGH);delay(1000);\n}\n';
    expect(bare(parse(src).program)).toEqual({
      globals: [],
      functions: [],
      setup: [{ kind: 'expr', expr: { kind: 'call', callee: 'pinMode', args: [{ kind: 'ident', name: 'LED_BUILTIN' }, { kind: 'ident', name: 'OUTPUT' }] } }],
      loop: [
        { kind: 'expr', expr: { kind: 'call', callee: 'digitalWrite', args: [{ kind: 'ident', name: 'LED_BUILTIN' }, { kind: 'ident', name: 'HIGH' }] } },
        { kind: 'expr', expr: { kind: 'call', callee: 'delay', args: [{ kind: 'num', text: '1000' }] } },
      ],
    });
  });

  it('reads includes, Servo objects, globals and user functions', () => {
    const src = [
      '#include <Servo.h>',
      'Servo arm;',
      'int count = 0;',
      'float half(float x) {',
      '  return x / 2;',
      '}',
      'void setup() {',
      '  arm.attach(9);',
      '}',
      'void loop() {',
      '  count += 1;',
      '  count++;',
      '}',
    ].join('\n');
    const p = bare(parse(src).program);
    expect(p.globals).toEqual([
      { kind: 'include', header: 'Servo.h' },
      { kind: 'object', className: 'Servo', name: 'arm' },
      { kind: 'var', type: 'int', name: 'count', init: { kind: 'num', text: '0' } },
    ]);
    expect(p.functions).toEqual([
      {
        name: 'half',
        returnType: 'float',
        params: [{ type: 'float', name: 'x' }],
        body: [{ kind: 'return', value: { kind: 'binary', op: '/', left: { kind: 'ident', name: 'x' }, right: { kind: 'num', text: '2' } } }],
      },
    ]);
    expect(p.setup).toEqual([{ kind: 'expr', expr: { kind: 'call', callee: 'arm.attach', args: [{ kind: 'num', text: '9' }] } }]);
    expect(p.loop).toEqual([
      { kind: 'assign', target: 'count', op: '+=', value: { kind: 'num', text: '1' } },
      { kind: 'incr', target: 'count', op: '++' },
    ]);
  });

  it('keeps comments, as grey raw blocks on their own line', () => {
    const src = 'void setup() {\n}\n\nvoid loop() {\n  // blink\n  delay(10); // wait\n  /* two\n     lines */\n}\n';
    const p = bare(parse(src).program);
    expect(p.loop).toEqual([
      { kind: 'raw', text: '// blink' },
      { kind: 'expr', expr: { kind: 'call', callee: 'delay', args: [{ kind: 'num', text: '10' }] } },
      { kind: 'raw', text: '// wait' },
      { kind: 'raw', text: '/* two\n   lines */' },
    ]);
    expect(ink(roundTrip(src))).toBe(ink(src));
  });

  it('turns code outside the subset into raw C++ with its exact text', () => {
    const src = [
      'const int led = 13;',
      'unsigned long last = 0;',
      'void setup() {',
      '  if (digitalRead(2)) digitalWrite(led, HIGH);',
      '  ++last;',
      '  switch (last) {',
      '    case 1:',
      '      break;',
      '  }',
      '}',
      'void loop() {',
      '}',
    ].join('\n');
    const p = bare(parse(src).program);
    expect(p.globals).toEqual([
      { kind: 'raw', text: 'const int led = 13;' },
      { kind: 'raw', text: 'unsigned long last = 0;' },
    ]);
    expect(p.setup).toEqual([
      { kind: 'raw', text: 'if (digitalRead(2)) digitalWrite(led, HIGH);' },
      { kind: 'raw', text: '++last;' },
      // Multi-line raw text is stored dedented, then re-indented when printed.
      { kind: 'raw', text: 'switch (last) {\n  case 1:\n    break;\n}' },
    ]);
  });

  it('keeps a supported call when only one argument is outside the subset', () => {
    const p = bare(parse('void setup() {}\nvoid loop() {\n  digitalWrite(13, on ? HIGH : LOW);\n}\n').program);
    expect(p.loop).toEqual([
      {
        kind: 'expr',
        expr: { kind: 'call', callee: 'digitalWrite', args: [{ kind: 'num', text: '13' }, { kind: 'raw', text: 'on ? HIGH : LOW' }] },
      },
    ]);
  });

  it('never rewrites what it cannot print back the same way (extra brackets stay raw)', () => {
    const p = bare(parse('void setup() {}\nvoid loop() {\n  delay((500));\n  x = (a + b) * c;\n}\n').program);
    expect(p.loop[0]).toEqual({ kind: 'raw', text: 'delay((500));' });
    expect(p.loop[1]!.kind).toBe('assign');
  });

  it('loses no characters on a hand-written sketch, and a second round trip changes nothing', () => {
    const src = KNOB;
    const once = roundTrip(src);
    expect(ink(once)).toBe(ink(src));
    expect(roundTrip(once)).toBe(once);
    const p = parse(src);
    expect(p.unsupported.map(([a, b]) => src.slice(a, b))).toEqual(['// Knob turns the servo', 'const int potPin = A0;', '/* settle */']);
  });

  it('keeps non-English text in strings', () => {
    const src = 'void setup() {\n  Serial.println("25°C ✓");\n}\n\nvoid loop() {\n}\n';
    expect(roundTrip(src)).toBe(src);
    const call = parse(src).program.setup[0];
    expect(call).toMatchObject({ kind: 'expr', expr: { args: [{ kind: 'str', value: '25°C ✓' }] } });
  });

  it('adds setup() and loop() when the code has none', () => {
    expect(roundTrip('int x = 1;\n')).toBe('int x = 1;\n\nvoid setup() {\n}\n\nvoid loop() {\n}\n');
  });

  it('explains a syntax mistake with its line number', () => {
    expect(() => parse('void setup() {\n  delay(1)\n}\n')).toThrow(/line 2.*";"/i);
    expect(() => parse('void loop() {\n  if (x {\n  }\n}\n')).toThrow(/line 2/i);
  });
});

describe('C++ -> AST -> blocks -> AST', () => {
  function viaBlocks(p: Program): Program {
    const ws = new Blockly.Workspace();
    astToBlocks(p, ws);
    const back = blocksToAst(ws);
    ws.dispose();
    return back;
  }

  it('a hand-written sketch survives the trip through blocks (Servo lines move to the top)', () => {
    const text = roundTrip(KNOB);
    const back = astToCpp(viaBlocks(parse(KNOB).program));
    // The servo blocks own `#include <Servo.h>` and `Servo myServo;`, so they come first
    // (ADR-0001 order); every line survives, and the code from the functions on is identical.
    const lines = (s: string) => s.split('\n').filter((l) => l.trim()).sort();
    expect(lines(back)).toEqual(lines(text));
    const from = (s: string) => s.slice(s.indexOf('int clamp('));
    expect(from(back)).toBe(from(text));
  });

  it('comments and raw code survive the trip through blocks', () => {
    const src = 'void setup() {\n  // start\n  if (x) y();\n}\n\nvoid loop() {\n  switch (z) {\n    case 1:\n      break;\n  }\n}\n';
    expect(astToCpp(viaBlocks(parse(src).program))).toBe(src);
  });
});
