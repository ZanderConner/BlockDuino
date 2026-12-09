import { describe, expect, it } from 'vitest';
import { astToCpp } from '../../src/ast/astToCpp';
import type { Expr, Program, Stmt } from '../../src/ast/types';
import { emptyProgram } from '../../src/ast/types';

const num = (text: string): Expr => ({ kind: 'num', text });
const id = (name: string): Expr => ({ kind: 'ident', name });
const call = (callee: string, ...args: Expr[]): Expr => ({ kind: 'call', callee, args });
const callStmt = (callee: string, ...args: Expr[]): Stmt => ({ kind: 'expr', expr: call(callee, ...args) });

function prog(p: Partial<Program>): Program {
  return { ...emptyProgram(), ...p };
}

describe('astToCpp', () => {
  it('prints an empty program as empty setup and loop', () => {
    expect(astToCpp(emptyProgram())).toBe('void setup() {\n}\n\nvoid loop() {\n}\n');
  });

  it('prints Blink', () => {
    const p = prog({
      setup: [callStmt('pinMode', id('LED_BUILTIN'), id('OUTPUT'))],
      loop: [
        callStmt('digitalWrite', id('LED_BUILTIN'), id('HIGH')),
        callStmt('delay', num('1000')),
        callStmt('digitalWrite', id('LED_BUILTIN'), id('LOW')),
        callStmt('delay', num('1000')),
      ],
    });
    expect(astToCpp(p)).toBe(
      [
        'void setup() {',
        '  pinMode(LED_BUILTIN, OUTPUT);',
        '}',
        '',
        'void loop() {',
        '  digitalWrite(LED_BUILTIN, HIGH);',
        '  delay(1000);',
        '  digitalWrite(LED_BUILTIN, LOW);',
        '  delay(1000);',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('prints includes, then a blank line, then other globals', () => {
    const p = prog({
      globals: [
        { kind: 'include', header: 'Servo.h' },
        { kind: 'object', className: 'Servo', name: 'arm' },
        { kind: 'var', type: 'int', name: 'count', init: num('0') },
        { kind: 'var', type: 'String', name: 'name' },
      ],
    });
    expect(astToCpp(p)).toMatch(
      /^#include <Servo\.h>\n\nServo arm;\nint count = 0;\nString name;\n\nvoid setup\(\)/,
    );
  });

  it('prints user functions before setup so the file compiles as plain C++', () => {
    const p = prog({
      functions: [
        {
          name: 'twice',
          returnType: 'int',
          params: [{ type: 'int', name: 'n' }],
          body: [{ kind: 'return', value: { kind: 'binary', op: '*', left: id('n'), right: num('2') } }],
        },
      ],
    });
    expect(astToCpp(p)).toBe(
      'int twice(int n) {\n  return n * 2;\n}\n\nvoid setup() {\n}\n\nvoid loop() {\n}\n',
    );
  });

  it('prints if / else if / else chains', () => {
    const p = prog({
      loop: [
        {
          kind: 'if',
          cond: { kind: 'binary', op: '>', left: id('x'), right: num('10') },
          then: [callStmt('f')],
          else: [
            {
              kind: 'if',
              cond: { kind: 'binary', op: '==', left: id('x'), right: num('5') },
              then: [callStmt('g')],
              else: [callStmt('h')],
            },
          ],
        },
      ],
    });
    expect(astToCpp(p)).toContain(
      '  if (x > 10) {\n    f();\n  } else if (x == 5) {\n    g();\n  } else {\n    h();\n  }\n',
    );
  });

  it('prints for and while loops', () => {
    const p = prog({
      loop: [
        {
          kind: 'for',
          init: { kind: 'var', type: 'int', name: 'i', init: num('0') },
          cond: { kind: 'binary', op: '<', left: id('i'), right: num('3') },
          update: { kind: 'incr', target: 'i', op: '++' },
          body: [callStmt('blink')],
        },
        { kind: 'for', body: [] },
        { kind: 'while', cond: { kind: 'bool', value: true }, body: [{ kind: 'assign', target: 'x', op: '+=', value: num('2') }] },
      ],
    });
    const out = astToCpp(p);
    expect(out).toContain('  for (int i = 0; i < 3; i++) {\n    blink();\n  }\n');
    expect(out).toContain('  for (;;) {\n  }\n');
    expect(out).toContain('  while (true) {\n    x += 2;\n  }\n');
  });

  it('adds parentheses only where precedence needs them', () => {
    const sum: Expr = { kind: 'binary', op: '+', left: id('a'), right: id('b') };
    const exprs: [Expr, string][] = [
      [{ kind: 'binary', op: '*', left: sum, right: id('c') }, '(a + b) * c'],
      [{ kind: 'binary', op: '+', left: { kind: 'binary', op: '*', left: id('a'), right: id('b') }, right: id('c') }, 'a * b + c'],
      [{ kind: 'binary', op: '-', left: id('a'), right: { kind: 'binary', op: '-', left: id('b'), right: id('c') } }, 'a - (b - c)'],
      [{ kind: 'binary', op: '-', left: { kind: 'binary', op: '-', left: id('a'), right: id('b') }, right: id('c') }, 'a - b - c'],
      [{ kind: 'unary', op: '!', operand: { kind: 'binary', op: '&&', left: id('a'), right: id('b') } }, '!(a && b)'],
      [{ kind: 'unary', op: '-', operand: { kind: 'unary', op: '-', operand: id('a') } }, '-(-a)'],
      [{ kind: 'binary', op: '||', left: { kind: 'binary', op: '&&', left: id('a'), right: id('b') }, right: id('c') }, 'a && b || c'],
    ];
    for (const [e, text] of exprs) {
      expect(astToCpp(prog({ loop: [{ kind: 'expr', expr: call('f', e) }] }))).toContain(`f(${text});`);
    }
  });

  it('escapes string literals', () => {
    const p = prog({ loop: [callStmt('Serial.println', { kind: 'str', value: 'say "hi"\\\n' })] });
    expect(astToCpp(p)).toContain('Serial.println("say \\"hi\\"\\\\\\n");');
  });

  it('keeps raw C++ text, only re-indenting it to fit', () => {
    const rawGlobal = '#define LEDS  3   // three';
    const rawStmt = 'switch (x) {\n  case 1: break;\n}';
    const p = prog({
      globals: [{ kind: 'raw', text: rawGlobal }],
      loop: [{ kind: 'raw', text: rawStmt }, callStmt('f', { kind: 'raw', text: 'x  ?  1 : 2' })],
    });
    const out = astToCpp(p);
    expect(out).toContain(rawGlobal + '\n');
    expect(out).toContain('  switch (x) {\n    case 1: break;\n  }\n');
    expect(out).toContain('f(x  ?  1 : 2);');
  });
});
