import * as Blockly from 'blockly/core';
// Built-in blocks we reuse as-is: controls_if (with its else-if mutator),
// logic_compare, logic_operation, logic_negate, logic_boolean, text.
import 'blockly/blocks';
import * as En from 'blockly/msg/en';
import { RETURN_TYPES, VALUE_TYPES, type Param, type ValueType } from '../ast/types';
import { ANALOG_PINS, BAUD_RATES, DIGITAL_PINS, LEVELS, PIN_MODES, PWM_PINS, dropdown, pinLabel } from './pins';

// Block colours (hue). One colour per toolbox category.
export const HUE = {
  structure: 200,
  pins: 260,
  time: 160,
  logic: 210,
  loops: 120,
  math: 230,
  text: 160,
  variables: 330,
  functions: 290,
  serial: 20,
  servo: 40,
  sound: 300,
  raw: '#8a8a8a',
} as const;

const typeOptions = () => VALUE_TYPES.map((t) => [t, t] as [string, string]);

const stmt = { previousStatement: null, nextStatement: null } as const;

/** JSON definitions for every BlockDuino block that needs no custom code. */
export const BLOCK_DEFINITIONS: object[] = [
  // ── structure ──────────────────────────────────────────────
  {
    type: 'arduino_setup',
    message0: 'on start %1 %2',
    args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'STACK' }],
    colour: HUE.structure,
    tooltip: 'Runs once, when the board turns on or resets.',
  },
  {
    type: 'arduino_loop',
    message0: 'forever %1 %2',
    args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'STACK' }],
    colour: HUE.structure,
    tooltip: 'Runs over and over, forever.',
  },

  // ── pins ───────────────────────────────────────────────────
  { type: 'io_pin', message0: '%1', args0: [{ type: 'field_dropdown', name: 'PIN', options: dropdown(DIGITAL_PINS, pinLabel) }], output: 'Number', colour: HUE.pins },
  { type: 'io_pwm_pin', message0: '%1', args0: [{ type: 'field_dropdown', name: 'PIN', options: dropdown(PWM_PINS, (p) => `~${p}`) }], output: 'Number', colour: HUE.pins },
  { type: 'io_analog_pin', message0: '%1', args0: [{ type: 'field_dropdown', name: 'PIN', options: dropdown(ANALOG_PINS) }], output: 'Number', colour: HUE.pins },
  { type: 'io_level', message0: '%1', args0: [{ type: 'field_dropdown', name: 'LEVEL', options: dropdown(LEVELS) }], output: 'Number', colour: HUE.pins },
  {
    type: 'io_pin_mode',
    message0: 'set pin %1 to %2',
    args0: [
      { type: 'input_value', name: 'PIN' },
      { type: 'field_dropdown', name: 'MODE', options: [['OUTPUT', 'OUTPUT'], ['INPUT', 'INPUT'], ['INPUT with pull-up', 'INPUT_PULLUP']] },
    ],
    inputsInline: true, ...stmt, colour: HUE.pins,
    tooltip: 'Choose if a pin sends power out (OUTPUT) or listens (INPUT).',
  },
  {
    type: 'io_digital_write',
    message0: 'digital write pin %1 to %2',
    args0: [{ type: 'input_value', name: 'PIN' }, { type: 'input_value', name: 'LEVEL' }],
    inputsInline: true, ...stmt, colour: HUE.pins,
    tooltip: 'Turn a pin on (HIGH) or off (LOW).',
  },
  {
    type: 'io_digital_read',
    message0: 'digital read pin %1',
    args0: [{ type: 'input_value', name: 'PIN' }],
    inputsInline: true, output: 'Number', colour: HUE.pins,
    tooltip: 'Is the pin HIGH or LOW right now?',
  },
  {
    type: 'io_analog_write',
    message0: 'analog write pin %1 to %2',
    args0: [{ type: 'input_value', name: 'PIN' }, { type: 'input_value', name: 'VALUE' }],
    inputsInline: true, ...stmt, colour: HUE.pins,
    tooltip: 'Set a ~ pin to a level from 0 (off) to 255 (full).',
  },
  {
    type: 'io_analog_read',
    message0: 'analog read pin %1',
    args0: [{ type: 'input_value', name: 'PIN' }],
    inputsInline: true, output: 'Number', colour: HUE.pins,
    tooltip: 'Read a number from 0 to 1023 from an analog pin.',
  },

  // ── sound ──────────────────────────────────────────────────
  {
    type: 'io_tone',
    message0: 'play tone on pin %1 at %2 Hz for %3 ms',
    args0: [{ type: 'input_value', name: 'PIN' }, { type: 'input_value', name: 'FREQ' }, { type: 'input_value', name: 'DURATION' }],
    inputsInline: true, ...stmt, colour: HUE.sound,
  },
  {
    type: 'io_tone_start',
    message0: 'start tone on pin %1 at %2 Hz',
    args0: [{ type: 'input_value', name: 'PIN' }, { type: 'input_value', name: 'FREQ' }],
    inputsInline: true, ...stmt, colour: HUE.sound,
  },
  {
    type: 'io_no_tone',
    message0: 'stop tone on pin %1',
    args0: [{ type: 'input_value', name: 'PIN' }],
    inputsInline: true, ...stmt, colour: HUE.sound,
  },

  // ── time ───────────────────────────────────────────────────
  {
    type: 'time_delay',
    message0: 'pause %1 ms',
    args0: [{ type: 'input_value', name: 'MS' }],
    inputsInline: true, ...stmt, colour: HUE.time,
    tooltip: 'Wait. 1000 ms is one second.',
  },
  { type: 'time_millis', message0: 'milliseconds since start', output: 'Number', colour: HUE.time },

  // ── math ───────────────────────────────────────────────────
  {
    type: 'math_num',
    message0: '%1',
    args0: [{ type: 'field_input', name: 'NUM', text: '0' }],
    output: 'Number', colour: HUE.math,
    extensions: ['bd_number_validator'],
  },
  {
    type: 'math_op',
    message0: '%1 %2 %3',
    args0: [
      { type: 'input_value', name: 'A' },
      { type: 'field_dropdown', name: 'OP', options: [['+', '+'], ['-', '-'], ['×', '*'], ['÷', '/'], ['remainder', '%']] },
      { type: 'input_value', name: 'B' },
    ],
    inputsInline: true, output: 'Number', colour: HUE.math,
  },
  {
    type: 'math_negate',
    message0: '- %1',
    args0: [{ type: 'input_value', name: 'A' }],
    inputsInline: true, output: 'Number', colour: HUE.math,
  },
  {
    type: 'math_map',
    message0: 'map %1 from %2 – %3 to %4 – %5',
    args0: ['VALUE', 'FROM_LOW', 'FROM_HIGH', 'TO_LOW', 'TO_HIGH'].map((name) => ({ type: 'input_value', name })),
    inputsInline: true, output: 'Number', colour: HUE.math,
    tooltip: 'Change a number from one range to another, like 0–1023 to 0–180.',
  },

  // ── loops ──────────────────────────────────────────────────
  {
    type: 'ctrl_while',
    message0: 'while %1 %2 %3',
    args0: [{ type: 'input_value', name: 'COND' }, { type: 'input_dummy' }, { type: 'input_statement', name: 'DO' }],
    ...stmt, colour: HUE.loops,
  },
  {
    type: 'ctrl_count',
    message0: 'count with %1 from %2 to %3 %4 %5',
    args0: [
      { type: 'field_variable', name: 'VAR', variable: 'i' },
      { type: 'input_value', name: 'FROM' },
      { type: 'input_value', name: 'TO' },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'DO' },
    ],
    inputsInline: true, ...stmt, colour: HUE.loops,
    tooltip: 'Repeat, counting up by one each time.',
  },
  {
    type: 'ctrl_for',
    message0: 'for %1 %2 = %3 while %4 %5 step %6 %7 %8 %9',
    args0: [
      { type: 'field_dropdown', name: 'TYPE', options: typeOptions() },
      { type: 'field_variable', name: 'VAR', variable: 'i' },
      { type: 'input_value', name: 'FROM' },
      { type: 'field_dropdown', name: 'CMP', options: [['<', '<'], ['≤', '<='], ['>', '>'], ['≥', '>='], ['≠', '!=']] },
      { type: 'input_value', name: 'TO' },
      { type: 'field_dropdown', name: 'STEP', options: [['++', '++'], ['--', '--'], ['+=', '+='], ['-=', '-=']] },
      { type: 'input_value', name: 'BY' },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'DO' },
    ],
    inputsInline: true, ...stmt, colour: HUE.loops,
  },

  // ── variables ──────────────────────────────────────────────
  {
    type: 'var_declare',
    message0: 'make %1 %2 = %3',
    args0: [
      { type: 'field_dropdown', name: 'TYPE', options: typeOptions() },
      { type: 'field_variable', name: 'VAR', variable: 'item' },
      { type: 'input_value', name: 'VALUE' },
    ],
    inputsInline: true, ...stmt, colour: HUE.variables,
    tooltip: 'Make a new variable. Outside "on start" and "forever", every part of the program can use it.',
  },
  {
    type: 'var_set',
    message0: 'set %1 to %2',
    args0: [{ type: 'field_variable', name: 'VAR', variable: 'item' }, { type: 'input_value', name: 'VALUE' }],
    inputsInline: true, ...stmt, colour: HUE.variables,
  },
  {
    type: 'var_change',
    message0: 'change %1 by %2',
    args0: [{ type: 'field_variable', name: 'VAR', variable: 'item' }, { type: 'input_value', name: 'VALUE' }],
    inputsInline: true, ...stmt, colour: HUE.variables,
  },
  {
    type: 'var_assign',
    message0: '%1 %2 %3',
    args0: [
      { type: 'field_variable', name: 'VAR', variable: 'item' },
      { type: 'field_dropdown', name: 'OP', options: [['=', '='], ['+=', '+='], ['-=', '-='], ['*=', '*='], ['/=', '/='], ['%=', '%=']] },
      { type: 'input_value', name: 'VALUE' },
    ],
    inputsInline: true, ...stmt, colour: HUE.variables,
  },
  {
    type: 'var_incr',
    message0: '%1 %2',
    args0: [
      { type: 'field_variable', name: 'VAR', variable: 'item' },
      { type: 'field_dropdown', name: 'OP', options: [['++', '++'], ['--', '--']] },
    ],
    ...stmt, colour: HUE.variables,
  },
  {
    type: 'var_get',
    message0: '%1',
    args0: [{ type: 'field_variable', name: 'VAR', variable: 'item' }],
    output: null, colour: HUE.variables,
  },

  // ── functions ──────────────────────────────────────────────
  {
    type: 'func_def',
    message0: 'function %1 %2 ( %3 ) %4 %5',
    args0: [
      { type: 'field_dropdown', name: 'RETURN', options: RETURN_TYPES.map((t) => [t, t]) },
      { type: 'field_input', name: 'NAME', text: 'doSomething' },
      { type: 'field_input', name: 'PARAMS', text: '' },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'DO' },
    ],
    colour: HUE.functions,
    extensions: ['bd_func_def_validators'],
    tooltip: 'A named group of blocks you can run from anywhere. Inputs look like: int pin, int times',
  },
  {
    type: 'func_return',
    message0: 'return %1',
    args0: [{ type: 'input_value', name: 'VALUE' }],
    inputsInline: true, ...stmt, colour: HUE.functions,
  },

  // ── serial ─────────────────────────────────────────────────
  {
    type: 'serial_begin',
    message0: 'start serial at %1 baud',
    args0: [{ type: 'field_dropdown', name: 'BAUD', options: dropdown(BAUD_RATES) }],
    ...stmt, colour: HUE.serial,
  },
  {
    type: 'serial_print',
    message0: 'serial print %1',
    args0: [{ type: 'input_value', name: 'VALUE' }],
    inputsInline: true, ...stmt, colour: HUE.serial,
  },
  {
    type: 'serial_println',
    message0: 'serial print line %1',
    args0: [{ type: 'input_value', name: 'VALUE' }],
    inputsInline: true, ...stmt, colour: HUE.serial,
  },
  { type: 'serial_available', message0: 'serial bytes waiting', output: 'Number', colour: HUE.serial },
  { type: 'serial_read', message0: 'serial read byte', output: 'Number', colour: HUE.serial },

  // ── servo ──────────────────────────────────────────────────
  ...servoBlocks(),

  // ── raw C++ helpers ────────────────────────────────────────
  {
    type: 'cpp_include',
    message0: '#include < %1 >',
    args0: [{ type: 'field_input', name: 'HEADER', text: 'Wire.h' }],
    ...stmt, colour: HUE.raw,
  },
];

function servoBlocks(): object[] {
  const servoField = { type: 'field_variable', name: 'SERVO', variable: 'servo1', variableTypes: ['Servo'], defaultType: 'Servo' };
  return [
    {
      type: 'servo_attach',
      message0: 'attach servo %1 to pin %2',
      args0: [servoField, { type: 'input_value', name: 'PIN' }],
      inputsInline: true, ...stmt, colour: HUE.servo,
    },
    {
      type: 'servo_write',
      message0: 'turn servo %1 to %2 degrees',
      args0: [servoField, { type: 'input_value', name: 'ANGLE' }],
      inputsInline: true, ...stmt, colour: HUE.servo,
      tooltip: 'Turn the servo to an angle from 0 to 180.',
    },
    {
      type: 'servo_read',
      message0: 'servo %1 angle',
      args0: [servoField],
      output: 'Number', colour: HUE.servo,
    },
    {
      type: 'servo_detach',
      message0: 'detach servo %1',
      args0: [servoField],
      ...stmt, colour: HUE.servo,
    },
  ];
}

// ── validation helpers (shared with the AST converters) ─────────

const CPP_KEYWORDS = new Set(
  ('alignas alignof and asm auto bool break case catch char class const constexpr continue default delete do ' +
    'double else enum explicit extern false float for friend goto if inline int long mutable namespace new not ' +
    'nullptr operator or private protected public register return short signed sizeof static struct switch ' +
    'template this throw true try typedef typename union unsigned using virtual void volatile while xor ' +
    'String setup loop byte word boolean').split(' '),
);

export function isIdentifier(s: string): boolean {
  return /^[A-Za-z_]\w*$/.test(s) && !CPP_KEYWORDS.has(s);
}

/** Turn any text (e.g. a Blockly variable name) into a legal C++ identifier. */
export function toIdentifier(s: string): string {
  let id = s.trim().replace(/\W+/g, '_');
  if (!/^[A-Za-z_]/.test(id)) id = '_' + id;
  if (CPP_KEYWORDS.has(id)) id += '_';
  return id;
}

export const NUMBER_RE = /^-?(?:0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)[uUlLfF]*$/;

/** Parses "int pin, float speed" into params. Returns null if it is not valid. */
export function parseParams(text: string): Param[] | null {
  if (text.trim() === '') return [];
  const params: Param[] = [];
  for (const part of text.split(',')) {
    const m = /^\s*(\w+)\s+(\w+)\s*$/.exec(part);
    if (!m || !(VALUE_TYPES as readonly string[]).includes(m[1]!) || !isIdentifier(m[2]!)) return null;
    params.push({ type: m[1] as ValueType, name: m[2]! });
  }
  return params;
}

export const formatParams = (params: Param[]) => params.map((p) => `${p.type} ${p.name}`).join(', ');

// ── blocks with custom behaviour ────────────────────────────────

type BlockWithState = Blockly.Block & Record<string, unknown>;

/** Grey block that holds C++ outside the BlockDuino subset, exactly as written. */
function rawBlock(output: boolean) {
  return {
    init(this: BlockWithState) {
      this.setColour(HUE.raw);
      if (output) this.setOutput(true, null);
      else {
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
      }
      this.setTooltip('C++ code that has no block. Edit it in the C++ view.');
      this.text = '';
      (this.renderText as () => void).call(this);
    },
    renderText(this: BlockWithState) {
      for (const input of [...this.inputList]) this.removeInput(input.name);
      const lines = String(this.text).split('\n');
      const shown = lines.length > 8 ? [...lines.slice(0, 7), `… ${lines.length - 7} more lines`] : lines;
      shown.forEach((line, i) => {
        const clipped = line.length > 60 ? line.slice(0, 59) + '…' : line;
        this.appendDummyInput(`L${i}`).appendField(new Blockly.FieldLabel(clipped || ' ', 'bd-raw-text'));
      });
    },
    saveExtraState(this: BlockWithState) {
      return { text: this.text };
    },
    loadExtraState(this: BlockWithState, state: { text?: string }) {
      this.text = state.text ?? '';
      (this.renderText as () => void).call(this);
    },
  };
}

/** Call to a user function. extraState: { name, args }. */
function funcCallBlock(output: boolean) {
  return {
    init(this: BlockWithState) {
      this.setColour(HUE.functions);
      if (output) this.setOutput(true, null);
      else {
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
      }
      this.setInputsInline(true);
      this.funcName = 'doSomething';
      this.argCount = 0;
      this.argLabels = [] as string[];
      (this.updateShape as () => void).call(this);
    },
    updateShape(this: BlockWithState) {
      const count = this.argCount as number;
      const labels = this.argLabels as string[];
      if (!this.getInput('HEAD')) this.appendDummyInput('HEAD').appendField('call', 'CALL').appendField('', 'NAME');
      this.setFieldValue(String(this.funcName), 'NAME');
      for (let i = 0; this.getInput(`ARG${i}`); i++) if (i >= count) this.removeInput(`ARG${i}`);
      for (let i = 0; i < count; i++) {
        const input = this.getInput(`ARG${i}`) ?? this.appendValueInput(`ARG${i}`);
        const label = labels[i] ?? '';
        const field = input.fieldRow[0];
        if (field) field.setValue(label);
        else input.appendField(label);
      }
    },
    /** Called when the matching func_def changes name or inputs. */
    setSignature(this: BlockWithState, name: string, params: Param[]) {
      this.funcName = name;
      this.argCount = params.length;
      this.argLabels = params.map((p) => p.name);
      (this.updateShape as () => void).call(this);
    },
    saveExtraState(this: BlockWithState) {
      return { name: this.funcName, args: this.argCount, labels: this.argLabels };
    },
    loadExtraState(this: BlockWithState, state: { name: string; args: number; labels?: string[] }) {
      this.funcName = state.name;
      this.argCount = state.args;
      this.argLabels = state.labels ?? [];
      (this.updateShape as () => void).call(this);
    },
  };
}

let registered = false;

/** Register every BlockDuino block with Blockly. Safe to call more than once. */
export function registerBlocks(): void {
  if (registered) return;
  registered = true;
  Blockly.setLocale(En as unknown as { [key: string]: string });

  Blockly.Extensions.register('bd_number_validator', function (this: Blockly.Block) {
    this.getField('NUM')?.setValidator((v: string) => (NUMBER_RE.test(v.trim()) ? v.trim() : null));
  });
  Blockly.Extensions.register('bd_func_def_validators', function (this: Blockly.Block) {
    this.getField('NAME')?.setValidator((v: string) => (isIdentifier(v.trim()) ? v.trim() : null));
    this.getField('PARAMS')?.setValidator((v: string) => {
      const params = parseParams(v);
      return params ? formatParams(params) : null;
    });
  });

  Blockly.common.defineBlocksWithJsonArray(BLOCK_DEFINITIONS);
  Blockly.Blocks['cpp_raw_stmt'] = rawBlock(false);
  Blockly.Blocks['cpp_raw_expr'] = rawBlock(true);
  Blockly.Blocks['func_call_stmt'] = funcCallBlock(false);
  Blockly.Blocks['func_call_expr'] = funcCallBlock(true);
}
