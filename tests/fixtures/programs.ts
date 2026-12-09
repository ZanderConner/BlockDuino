// Programs written entirely in the block-representable part of the AST, in the
// canonical order blocksToAst produces. Each one must survive
// AST -> blocks -> AST unchanged.

import type { Expr, Program, Stmt } from '../../src/ast/types';

const num = (text: string): Expr => ({ kind: 'num', text });
const id = (name: string): Expr => ({ kind: 'ident', name });
const str = (value: string): Expr => ({ kind: 'str', value });
const call = (callee: string, ...args: Expr[]): Expr => ({ kind: 'call', callee, args });
const run = (callee: string, ...args: Expr[]): Stmt => ({ kind: 'expr', expr: call(callee, ...args) });
const bin = (op: Extract<Expr, { kind: 'binary' }>['op'], left: Expr, right: Expr): Expr => ({ kind: 'binary', op, left, right });

export const FIXTURES: Record<string, Program> = {
  blink: {
    globals: [],
    functions: [],
    setup: [run('pinMode', id('LED_BUILTIN'), id('OUTPUT'))],
    loop: [
      run('digitalWrite', id('LED_BUILTIN'), id('HIGH')),
      run('delay', num('1000')),
      run('digitalWrite', id('LED_BUILTIN'), id('LOW')),
      run('delay', num('1000')),
    ],
  },

  buttonAndSerial: {
    globals: [
      { kind: 'var', type: 'int', name: 'presses', init: num('0') },
      { kind: 'var', type: 'bool', name: 'wasDown' },
      { kind: 'var', type: 'String', name: 'greeting', init: str('Hi "there"\n') },
    ],
    functions: [],
    setup: [
      run('Serial.begin', num('9600')),
      run('pinMode', num('2'), id('INPUT_PULLUP')),
      run('pinMode', num('13'), id('OUTPUT')),
      run('Serial.println', id('greeting')),
    ],
    loop: [
      { kind: 'var', type: 'bool', name: 'down', init: bin('==', call('digitalRead', num('2')), id('LOW')) },
      {
        kind: 'if',
        cond: bin('&&', id('down'), { kind: 'unary', op: '!', operand: id('wasDown') }),
        then: [
          { kind: 'incr', target: 'presses', op: '++' },
          run('Serial.print', str('Presses: ')),
          run('Serial.println', id('presses')),
        ],
        else: [
          {
            kind: 'if',
            cond: bin('>', id('presses'), num('10')),
            then: [{ kind: 'assign', target: 'presses', op: '=', value: num('0') }, run('Serial.println')],
            else: [run('digitalWrite', num('13'), bin('%', id('presses'), num('2')))],
          },
        ],
      },
      { kind: 'assign', target: 'wasDown', op: '=', value: id('down') },
      { kind: 'if', cond: { kind: 'bool', value: true }, then: [], else: [] },
      { kind: 'if', cond: bin('>=', call('Serial.available'), num('1')), then: [run('Serial.print', call('Serial.read'))] },
    ],
  },

  servoKnob: {
    globals: [
      { kind: 'include', header: 'Servo.h' },
      { kind: 'object', className: 'Servo', name: 'arm' },
      { kind: 'var', type: 'long', name: 'last', init: num('0') },
    ],
    functions: [],
    setup: [run('arm.attach', num('9'))],
    loop: [
      { kind: 'var', type: 'int', name: 'angle', init: call('map', call('analogRead', id('A0')), num('0'), num('1023'), num('0'), num('180')) },
      run('arm.write', id('angle')),
      {
        kind: 'if',
        cond: bin('>', bin('-', call('millis'), id('last')), num('500')),
        then: [
          { kind: 'assign', target: 'last', op: '=', value: call('millis') },
          run('Serial.println', call('arm.read')),
        ],
      },
      run('analogWrite', num('9'), bin('/', id('angle'), num('2'))),
      run('analogWrite', num('4'), num('0x1F')),
      run('arm.detach'),
    ],
  },

  loopsAndMath: {
    globals: [{ kind: 'var', type: 'float', name: 'level', init: num('0.5') }],
    functions: [],
    setup: [],
    loop: [
      {
        kind: 'for',
        init: { kind: 'var', type: 'int', name: 'i', init: num('1') },
        cond: bin('<=', id('i'), num('10')),
        update: { kind: 'incr', target: 'i', op: '++' },
        body: [run('tone', num('8'), bin('*', id('i'), num('100')), num('50')), run('delay', num('60'))],
      },
      {
        kind: 'for',
        init: { kind: 'var', type: 'long', name: 'j', init: num('100') },
        cond: bin('>', id('j'), num('0')),
        update: { kind: 'assign', target: 'j', op: '-=', value: num('25') },
        body: [{ kind: 'assign', target: 'level', op: '*=', value: num('0.9') }],
      },
      {
        kind: 'for',
        init: { kind: 'var', type: 'int', name: 'k', init: num('5') },
        cond: bin('!=', id('k'), num('0')),
        update: { kind: 'incr', target: 'k', op: '--' },
        body: [],
      },
      {
        kind: 'while',
        cond: bin('||', bin('<', id('level'), num('0.1')), bin('<', bin('+', id('level'), num('1')), { kind: 'unary', op: '-', operand: num('2') })),
        body: [{ kind: 'assign', target: 'level', op: '+=', value: num('0.25') }],
      },
      run('tone', num('8'), num('440')),
      run('noTone', num('8')),
      { kind: 'var', type: 'int', name: 'n' },
      { kind: 'assign', target: 'n', op: '%=', value: num('3') },
      { kind: 'assign', target: 'n', op: '-=', value: num('3') },
    ],
  },

  functions: {
    globals: [{ kind: 'include', header: 'Wire.h' }],
    functions: [
      {
        name: 'blinkTimes',
        returnType: 'void',
        params: [{ type: 'int', name: 'pin' }, { type: 'int', name: 'times' }],
        body: [
          {
            kind: 'for',
            init: { kind: 'var', type: 'int', name: 'i', init: num('1') },
            cond: bin('<=', id('i'), id('times')),
            update: { kind: 'incr', target: 'i', op: '++' },
            body: [run('digitalWrite', id('pin'), id('HIGH')), run('delay', num('200')), run('digitalWrite', id('pin'), id('LOW'))],
          },
          { kind: 'return' },
        ],
      },
      {
        name: 'twice',
        returnType: 'float',
        params: [{ type: 'float', name: 'x' }],
        body: [{ kind: 'return', value: bin('*', id('x'), num('2')) }],
      },
    ],
    setup: [run('blinkTimes', id('LED_BUILTIN'), num('3'))],
    loop: [run('Serial.println', call('twice', num('1.5'))), run('twice', num('0'))],
  },
};
