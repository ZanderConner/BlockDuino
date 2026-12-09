import * as Blockly from 'blockly/core';
import { CALLS_BY_BLOCK, shadowState, type BlockState, type InputState } from '../ast/blockCatalog';
import { HUE, parseParams } from './definitions';

export type ToolboxMode = 'beginner' | 'advanced';

/** `?mode=advanced` unlocks the full toolbox; beginners get the short one. */
export function modeFromUrl(search: string): ToolboxMode {
  return new URLSearchParams(search).get('mode') === 'advanced' ? 'advanced' : 'beginner';
}

const num = (v: string) => ({ shadow: shadowState('math_num', v) });

/** Extra default inputs for blocks that are not catalog calls. */
const DEFAULT_INPUTS: Record<string, Record<string, InputState>> = {
  math_op: { A: num('1'), B: num('1') },
  math_negate: { A: num('1') },
  logic_compare: { A: num('0'), B: num('0') },
  ctrl_count: { FROM: num('1'), TO: num('10') },
  ctrl_for: { FROM: num('0'), TO: num('10'), BY: num('1') },
  var_declare: { VALUE: num('0') },
  var_set: { VALUE: num('0') },
  var_change: { VALUE: num('1') },
  var_assign: { VALUE: num('1') },
  ctrl_while: { COND: { shadow: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } },
};

/** A toolbox entry for `type`, with editable default values in its inputs. */
export function toolboxBlock(type: string, extra: Partial<BlockState> = {}): BlockState & { kind: 'block' } {
  const inputs: Record<string, InputState> = { ...DEFAULT_INPUTS[type] };
  const spec = CALLS_BY_BLOCK.get(type);
  for (const a of spec?.args ?? []) {
    if ('input' in a) inputs[a.input] = { shadow: shadowState(a.shadow, a.value) };
  }
  const b: BlockState & { kind: 'block' } = { kind: 'block', type, ...extra };
  if (Object.keys(inputs).length) b.inputs = { ...inputs, ...extra.inputs };
  return b;
}

type Category = { kind: 'category'; name: string; colour: string; contents?: object[]; custom?: string };

function category(name: string, colour: number | string, types: (string | false)[]): Category {
  return {
    kind: 'category',
    name,
    colour: String(colour),
    contents: types.filter((t): t is string => t !== false).map((t) => toolboxBlock(t)),
  };
}

export function toolbox(mode: ToolboxMode): { kind: 'categoryToolbox'; contents: Category[] } {
  const adv = mode === 'advanced';
  return {
    kind: 'categoryToolbox',
    contents: [
      category('Basic', HUE.structure, ['arduino_setup', 'arduino_loop', 'time_delay']),
      category('Pins', HUE.pins, ['io_pin_mode', 'io_digital_write', 'io_digital_read', 'io_analog_write', 'io_analog_read', 'io_level', 'io_pin']),
      category('Logic', HUE.logic, ['controls_if', 'logic_compare', 'logic_operation', 'logic_negate', 'logic_boolean']),
      category('Loops', HUE.loops, ['ctrl_count', 'ctrl_while', adv && 'ctrl_for']),
      category('Math', HUE.math, ['math_num', 'math_op', 'math_map', adv && 'math_negate']),
      { kind: 'category', name: 'Variables', colour: String(HUE.variables), custom: 'BD_VARIABLES' },
      category('Text', HUE.text, ['text']),
      category('Time', HUE.time, ['time_delay', 'time_millis']),
      category('Serial', HUE.serial, ['serial_begin', 'serial_println', 'serial_print', adv && 'serial_available', adv && 'serial_read']),
      { kind: 'category', name: 'Servo', colour: String(HUE.servo), custom: 'BD_SERVOS' },
      category('Sound', HUE.sound, ['io_tone', adv && 'io_tone_start', adv && 'io_no_tone']),
      { kind: 'category', name: 'Functions', colour: String(HUE.functions), custom: 'BD_FUNCTIONS' },
      ...(adv ? [category('C++', HUE.raw, ['cpp_include', 'cpp_raw_stmt', 'cpp_raw_expr'])] : []),
    ],
  };
}

// ── dynamic categories (need a live workspace) ──────────────────

const varRef = (v: Blockly.IVariableModel<Blockly.IVariableState>) => ({ id: v.getId() });

export function variablesFlyout(ws: Blockly.Workspace, mode: ToolboxMode): object[] {
  const vars = ws.getVariableMap().getVariablesOfType('');
  const out: object[] = [{ kind: 'button', text: 'Make a variable…', callbackKey: 'BD_CREATE_VARIABLE' }];
  const first = vars[0];
  if (!first) return out;
  out.push(
    toolboxBlock('var_declare', { fields: { TYPE: 'int', VAR: varRef(first) } }),
    toolboxBlock('var_set', { fields: { VAR: varRef(first) } }),
    toolboxBlock('var_change', { fields: { VAR: varRef(first) } }),
  );
  if (mode === 'advanced') {
    out.push(toolboxBlock('var_assign', { fields: { VAR: varRef(first), OP: '-=' } }), toolboxBlock('var_incr', { fields: { VAR: varRef(first), OP: '++' } }));
  }
  for (const v of vars) out.push(toolboxBlock('var_get', { fields: { VAR: varRef(v) } }));
  return out;
}

export function servosFlyout(ws: Blockly.Workspace, mode: ToolboxMode): object[] {
  const servos = ws.getVariableMap().getVariablesOfType('Servo');
  const out: object[] = [{ kind: 'button', text: 'Add a servo…', callbackKey: 'BD_CREATE_SERVO' }];
  const first = servos[0];
  if (!first) return out;
  const types = ['servo_attach', 'servo_write', ...(mode === 'advanced' ? ['servo_read', 'servo_detach'] : [])];
  for (const t of types) out.push(toolboxBlock(t, { fields: { SERVO: varRef(first) } }));
  return out;
}

export function functionsFlyout(ws: Blockly.Workspace, mode: ToolboxMode): object[] {
  const out: object[] = [toolboxBlock('func_def', { fields: { RETURN: 'void', NAME: uniqueFunctionName(ws), PARAMS: '' } })];
  if (mode === 'advanced') out.push(toolboxBlock('func_return'));
  for (const def of ws.getBlocksByType('func_def', true)) {
    const name = def.getFieldValue('NAME') as string;
    const params = parseParams(def.getFieldValue('PARAMS') as string) ?? [];
    const extraState = { name, args: params.length, labels: params.map((p) => p.name) };
    const inputs = Object.fromEntries(params.map((_, i) => [`ARG${i}`, num('0')]));
    const returns = def.getFieldValue('RETURN') !== 'void';
    out.push({ kind: 'block', type: returns ? 'func_call_expr' : 'func_call_stmt', extraState, inputs });
  }
  return out;
}

function uniqueFunctionName(ws: Blockly.Workspace): string {
  const taken = new Set(ws.getBlocksByType('func_def', false).map((b) => b.getFieldValue('NAME') as string));
  let name = 'doSomething';
  for (let i = 2; taken.has(name); i++) name = `doSomething${i}`;
  return name;
}

/** Wire the custom categories and their buttons to a rendered workspace. */
export function registerDynamicCategories(ws: Blockly.WorkspaceSvg, mode: ToolboxMode): void {
  ws.registerToolboxCategoryCallback('BD_VARIABLES', () => variablesFlyout(ws, mode) as never);
  ws.registerToolboxCategoryCallback('BD_SERVOS', () => servosFlyout(ws, mode) as never);
  ws.registerToolboxCategoryCallback('BD_FUNCTIONS', () => functionsFlyout(ws, mode) as never);
  ws.registerButtonCallback('BD_CREATE_VARIABLE', () => Blockly.Variables.createVariableButtonHandler(ws, undefined, ''));
  ws.registerButtonCallback('BD_CREATE_SERVO', () => Blockly.Variables.createVariableButtonHandler(ws, undefined, 'Servo'));
}
