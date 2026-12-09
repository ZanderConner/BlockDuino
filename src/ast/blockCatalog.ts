// Declarative table linking Arduino API calls to blocks. Both blocksToAst and
// astToBlocks read it, so the two directions can never drift apart. The
// toolbox reads it too, for the default (shadow) values of each input.

import { ANALOG_PINS, BAUD_RATES, DIGITAL_PINS, LEVELS, PIN_MODES, PWM_PINS } from '../blocks/pins';
import type { Expr } from './types';

/** Serialized Blockly block (the shape of Blockly.serialization JSON). */
export type BlockState = {
  type: string;
  id?: string;
  x?: number;
  y?: number;
  fields?: Record<string, unknown>;
  inputs?: Record<string, InputState>;
  next?: { block?: BlockState; shadow?: BlockState };
  extraState?: Record<string, unknown>;
  [key: string]: unknown;
};
export type InputState = { block?: BlockState; shadow?: BlockState };

/** Shadow blocks: the editable default value that sits in an empty input. */
export type ShadowKind = 'math_num' | 'io_pin' | 'io_pwm_pin' | 'io_analog_pin' | 'io_level' | 'text';

export type ArgSpec =
  | { input: string; shadow: ShadowKind; value: string; optional?: boolean }
  | { field: string; values: readonly string[]; as: 'ident' | 'num' };

export type CallSpec = {
  block: string;
  /** For object calls ('servo'), the method name; otherwise the full callee. */
  callee: string;
  stmt: boolean;
  /** `servo` calls look like `<servo variable>.<callee>(...)`. */
  object?: 'servo';
  args: ArgSpec[];
};

const pin = (value = '13'): ArgSpec => ({ input: 'PIN', shadow: 'io_pin', value });
const numArg = (input: string, value: string): ArgSpec => ({ input, shadow: 'math_num', value });

export const CALLS: readonly CallSpec[] = [
  { block: 'io_pin_mode', callee: 'pinMode', stmt: true, args: [pin(), { field: 'MODE', values: PIN_MODES, as: 'ident' }] },
  { block: 'io_digital_write', callee: 'digitalWrite', stmt: true, args: [pin(), { input: 'LEVEL', shadow: 'io_level', value: 'HIGH' }] },
  { block: 'io_digital_read', callee: 'digitalRead', stmt: false, args: [pin('2')] },
  { block: 'io_analog_write', callee: 'analogWrite', stmt: true, args: [{ input: 'PIN', shadow: 'io_pwm_pin', value: '9' }, numArg('VALUE', '128')] },
  { block: 'io_analog_read', callee: 'analogRead', stmt: false, args: [{ input: 'PIN', shadow: 'io_analog_pin', value: 'A0' }] },
  { block: 'io_tone', callee: 'tone', stmt: true, args: [pin('8'), numArg('FREQ', '440'), numArg('DURATION', '500')] },
  { block: 'io_tone_start', callee: 'tone', stmt: true, args: [pin('8'), numArg('FREQ', '440')] },
  { block: 'io_no_tone', callee: 'noTone', stmt: true, args: [pin('8')] },
  { block: 'time_delay', callee: 'delay', stmt: true, args: [numArg('MS', '1000')] },
  { block: 'time_millis', callee: 'millis', stmt: false, args: [] },
  {
    block: 'math_map', callee: 'map', stmt: false,
    args: [numArg('VALUE', '512'), numArg('FROM_LOW', '0'), numArg('FROM_HIGH', '1023'), numArg('TO_LOW', '0'), numArg('TO_HIGH', '180')],
  },
  { block: 'serial_begin', callee: 'Serial.begin', stmt: true, args: [{ field: 'BAUD', values: BAUD_RATES, as: 'num' }] },
  { block: 'serial_print', callee: 'Serial.print', stmt: true, args: [{ input: 'VALUE', shadow: 'text', value: 'Hello', optional: true }] },
  { block: 'serial_println', callee: 'Serial.println', stmt: true, args: [{ input: 'VALUE', shadow: 'text', value: 'Hello', optional: true }] },
  { block: 'serial_available', callee: 'Serial.available', stmt: false, args: [] },
  { block: 'serial_read', callee: 'Serial.read', stmt: false, args: [] },
  { block: 'servo_attach', callee: 'attach', object: 'servo', stmt: true, args: [pin('9')] },
  { block: 'servo_write', callee: 'write', object: 'servo', stmt: true, args: [numArg('ANGLE', '90')] },
  { block: 'servo_read', callee: 'read', object: 'servo', stmt: false, args: [] },
  { block: 'servo_detach', callee: 'detach', object: 'servo', stmt: true, args: [] },
];

export const CALLS_BY_BLOCK: ReadonlyMap<string, CallSpec> = new Map(CALLS.map((c) => [c.block, c]));

/** Field name and the values each shadow block can hold. */
export const SHADOWS: Record<ShadowKind, { field: string; values?: readonly string[] }> = {
  math_num: { field: 'NUM' },
  text: { field: 'TEXT' },
  io_pin: { field: 'PIN', values: DIGITAL_PINS },
  io_pwm_pin: { field: 'PIN', values: PWM_PINS },
  io_analog_pin: { field: 'PIN', values: ANALOG_PINS },
  io_level: { field: 'LEVEL', values: LEVELS },
};

export function shadowState(kind: ShadowKind, value: string): BlockState {
  return { type: kind, fields: { [SHADOWS[kind].field]: value } };
}

/** The literal value of `e` if it fits in a shadow of this kind, else null. */
export function shadowValueOf(kind: ShadowKind, e: Expr): string | null {
  const values = SHADOWS[kind].values;
  switch (kind) {
    case 'math_num':
      return e.kind === 'num' ? e.text : null;
    case 'text':
      return e.kind === 'str' ? e.value : null;
    default: {
      const v = e.kind === 'num' ? e.text : e.kind === 'ident' ? e.name : null;
      return v !== null && values!.includes(v) ? v : null;
    }
  }
}

/** The AST expression a shadow block (or a standalone pin/level block) stands for. */
export function shadowExpr(kind: ShadowKind, value: string): Expr {
  if (kind === 'text') return { kind: 'str', value };
  if (kind === 'math_num' || /^\d+$/.test(value)) return { kind: 'num', text: value };
  return { kind: 'ident', name: value };
}

export const isShadowKind = (t: string): t is ShadowKind => t in SHADOWS;

export const COMPARE_OPS = { EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' } as const;
export const LOGIC_OPS = { AND: '&&', OR: '||' } as const;
export const ARITH_OPS = ['+', '-', '*', '/', '%'] as const;
export const FOR_CMP_OPS = ['<', '<=', '>', '>=', '!='] as const;

/** Blocks allowed in a top-level stack that becomes global declarations. */
export const GLOBAL_BLOCKS = new Set(['var_declare', 'cpp_raw_stmt', 'cpp_include']);
