import * as Blockly from 'blockly/core';
import { formatParams } from '../blocks/definitions';
import { LEVELS, DIGITAL_PINS } from '../blocks/pins';
import { printExpr, astToCpp } from './astToCpp';
import {
  ARITH_OPS, CALLS, COMPARE_OPS, FOR_CMP_OPS, LOGIC_OPS,
  shadowState, shadowValueOf, type ArgSpec, type BlockState, type InputState, type ShadowKind,
} from './blockCatalog';
import type { Decl, Expr, Func, Program, Stmt } from './types';

/** Replace the workspace contents with blocks for `p`. */
export function astToBlocks(p: Program, ws: Blockly.Workspace): void {
  Blockly.serialization.workspaces.load(programToBlocksJson(p), ws);
}

const varId = (name: string) => `v:${name}`;
const servoId = (name: string) => `s:${name}`;

const reverse = <K extends string, V extends string>(o: Record<K, V>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])) as Record<V, K>;
const COMPARE_FIELD = reverse(COMPARE_OPS);
const LOGIC_FIELD = reverse(LOGIC_OPS);

/**
 * Pure conversion to Blockly's serialized workspace JSON.
 * Anything with no block becomes a grey raw C++ block holding its exact text.
 */
export function programToBlocksJson(p: Program): object {
  const servos = new Set(p.globals.filter((d) => d.kind === 'object').map((d) => d.name));
  const functions = new Map(p.functions.map((f) => [f.name, f]));
  const vars = collectVariables(p);

  const field = (name: string) => ({ id: varId(name) });

  // ── expressions ─────────────────────────────────────────────
  function valueInput(e: Expr, shadow?: { kind: ShadowKind; value: string }): InputState {
    if (shadow) {
      const literal = shadowValueOf(shadow.kind, e);
      if (literal !== null) return { shadow: shadowState(shadow.kind, literal) };
      return { shadow: shadowState(shadow.kind, shadow.value), block: expr(e) };
    }
    return { block: expr(e) };
  }
  const numInput = (e: Expr) => valueInput(e, { kind: 'math_num', value: '0' });

  function raw(text: string, output: boolean): BlockState {
    return { type: output ? 'cpp_raw_expr' : 'cpp_raw_stmt', extraState: { text } };
  }

  function expr(e: Expr): BlockState {
    switch (e.kind) {
      case 'num':
        return shadowState('math_num', e.text);
      case 'str':
        return shadowState('text', e.value);
      case 'bool':
        return { type: 'logic_boolean', fields: { BOOL: e.value ? 'TRUE' : 'FALSE' } };
      case 'ident':
        if (vars.has(e.name)) return { type: 'var_get', fields: { VAR: field(e.name) } };
        if (LEVELS.includes(e.name)) return shadowState('io_level', e.name);
        if (DIGITAL_PINS.includes(e.name)) return shadowState('io_pin', e.name);
        return raw(e.name, true);
      case 'binary':
        if ((ARITH_OPS as readonly string[]).includes(e.op)) {
          return { type: 'math_op', fields: { OP: e.op }, inputs: { A: numInput(e.left), B: numInput(e.right) } };
        }
        if (e.op in COMPARE_FIELD) {
          return { type: 'logic_compare', fields: { OP: COMPARE_FIELD[e.op as keyof typeof COMPARE_FIELD] }, inputs: { A: numInput(e.left), B: numInput(e.right) } };
        }
        return { type: 'logic_operation', fields: { OP: LOGIC_FIELD[e.op as keyof typeof LOGIC_FIELD] }, inputs: { A: valueInput(e.left), B: valueInput(e.right) } };
      case 'unary':
        return e.op === '!'
          ? { type: 'logic_negate', inputs: { BOOL: valueInput(e.operand) } }
          : { type: 'math_negate', inputs: { A: numInput(e.operand) } };
      case 'call':
        return callBlock(e, false) ?? raw(printExpr(e), true);
      case 'raw':
        return raw(e.text, true);
    }
  }

  function callBlock(e: Extract<Expr, { kind: 'call' }>, asStmt: boolean): BlockState | null {
    const fn = functions.get(e.callee);
    if (fn) {
      return {
        type: asStmt ? 'func_call_stmt' : 'func_call_expr',
        extraState: { name: fn.name, args: e.args.length, labels: fn.params.map((p) => p.name) },
        inputs: Object.fromEntries(e.args.map((a, i) => [`ARG${i}`, valueInput(a)])),
      };
    }
    const dot = e.callee.indexOf('.');
    const object = dot > 0 ? e.callee.slice(0, dot) : '';
    const method = dot > 0 ? e.callee.slice(dot + 1) : '';

    for (const spec of CALLS) {
      if (spec.stmt !== asStmt) continue;
      if (spec.object === 'servo' ? !(servos.has(object) && method === spec.callee) : spec.callee !== e.callee) continue;
      const block = matchArgs(spec.args, e.args);
      if (!block) continue;
      block.type = spec.block;
      if (spec.object) block.fields = { ...block.fields, SERVO: { id: servoId(object) } };
      return block;
    }
    return null;
  }

  function matchArgs(specs: readonly ArgSpec[], args: Expr[]): BlockState | null {
    const required = specs.filter((a) => !('input' in a && a.optional)).length;
    if (args.length < required || args.length > specs.length) return null;
    const block: BlockState = { type: '' };
    for (const [i, spec] of specs.entries()) {
      const arg = args[i];
      if ('field' in spec) {
        const v = arg?.kind === 'ident' && spec.as === 'ident' ? arg.name : arg?.kind === 'num' && spec.as === 'num' ? arg.text : null;
        if (v === null || !spec.values.includes(v)) return null;
        block.fields = { ...block.fields, [spec.field]: v };
      } else if (arg) {
        block.inputs = { ...block.inputs, [spec.input]: valueInput(arg, { kind: spec.shadow, value: spec.value }) };
      }
    }
    return block;
  }

  // ── statements ──────────────────────────────────────────────
  const bodyInput = (stmts: Stmt[]): InputState | undefined => {
    const block = link(stmts.map(stmt));
    return block ? { block } : undefined;
  };
  const withInputs = (b: BlockState, inputs: Record<string, InputState | undefined>): BlockState => {
    const defined = Object.entries(inputs).filter(([, v]) => v !== undefined) as [string, InputState][];
    if (defined.length) b.inputs = { ...b.inputs, ...Object.fromEntries(defined) };
    return b;
  };
  const rawStmt = (s: Stmt) => raw(stmtText(s), false);

  function stmt(s: Stmt): BlockState {
    switch (s.kind) {
      case 'var':
        return withInputs(
          { type: 'var_declare', fields: { TYPE: s.type, VAR: field(s.name) } },
          { VALUE: s.init ? numInput(s.init) : undefined },
        );
      case 'assign': {
        if (!vars.has(s.target)) return rawStmt(s);
        const type = s.op === '=' ? 'var_set' : s.op === '+=' ? 'var_change' : 'var_assign';
        const fields: Record<string, unknown> = { VAR: field(s.target) };
        if (type === 'var_assign') fields.OP = s.op;
        return { type, fields, inputs: { VALUE: numInput(s.value) } };
      }
      case 'incr':
        return vars.has(s.target) ? { type: 'var_incr', fields: { VAR: field(s.target), OP: s.op } } : rawStmt(s);
      case 'expr':
        return (s.expr.kind === 'call' && callBlock(s.expr, true)) || rawStmt(s);
      case 'if':
        return ifBlock(s);
      case 'while':
        return withInputs({ type: 'ctrl_while' }, { COND: valueInput(s.cond), DO: bodyInput(s.body) });
      case 'for':
        return forBlock(s) ?? rawStmt(s);
      case 'return':
        return withInputs({ type: 'func_return' }, { VALUE: s.value ? valueInput(s.value) : undefined });
      case 'raw':
        return raw(s.text, false);
    }
  }

  function ifBlock(s: Extract<Stmt, { kind: 'if' }>): BlockState {
    const inputs: Record<string, InputState | undefined> = {};
    let elseIfCount = 0;
    let hasElse = false;
    let cur: Extract<Stmt, { kind: 'if' }> = s;
    for (let i = 0; ; i++) {
      inputs[`IF${i}`] = valueInput(cur.cond);
      inputs[`DO${i}`] = bodyInput(cur.then);
      const only = cur.else?.length === 1 ? cur.else[0] : undefined;
      if (only?.kind === 'if') {
        cur = only;
        elseIfCount++;
        continue;
      }
      if (cur.else) {
        hasElse = true;
        inputs.ELSE = bodyInput(cur.else);
      }
      break;
    }
    const b: BlockState = { type: 'controls_if' };
    if (elseIfCount || hasElse) b.extraState = { ...(elseIfCount ? { elseIfCount } : {}), ...(hasElse ? { hasElse } : {}) };
    return withInputs(b, inputs);
  }

  function forBlock(s: Extract<Stmt, { kind: 'for' }>): BlockState | null {
    const { init, cond, update } = s;
    if (init?.kind !== 'var' || !init.init) return null;
    const v = init.name;
    if (cond?.kind !== 'binary' || cond.left.kind !== 'ident' || cond.left.name !== v) return null;
    if (!(FOR_CMP_OPS as readonly string[]).includes(cond.op)) return null;
    let step: string;
    let by: Expr | undefined;
    if (update?.kind === 'incr' && update.target === v) step = update.op;
    else if (update?.kind === 'assign' && update.target === v && (update.op === '+=' || update.op === '-=')) {
      step = update.op;
      by = update.value;
    } else return null;

    const inputs = { FROM: numInput(init.init), TO: numInput(cond.right), DO: bodyInput(s.body) };
    if (init.type === 'int' && cond.op === '<=' && step === '++') {
      return withInputs({ type: 'ctrl_count', fields: { VAR: field(v) } }, inputs);
    }
    return withInputs(
      { type: 'ctrl_for', fields: { TYPE: init.type, VAR: field(v), CMP: cond.op, STEP: step } },
      { ...inputs, BY: by ? numInput(by) : undefined },
    );
  }

  // ── program ─────────────────────────────────────────────────
  function globalBlock(d: Decl): BlockState | null {
    switch (d.kind) {
      case 'include':
        return servos.size > 0 && d.header === 'Servo.h' ? null : { type: 'cpp_include', fields: { HEADER: d.header } };
      case 'object':
        return null; // a Servo variable, no block
      case 'var':
        return stmt(d);
      case 'raw':
        return raw(d.text, false);
    }
  }

  function funcBlock(f: Func): BlockState {
    return withInputs(
      { type: 'func_def', fields: { RETURN: f.returnType, NAME: f.name, PARAMS: formatParams(f.params) } },
      { DO: bodyInput(f.body) },
    );
  }

  const tops: BlockState[] = [];
  const globalsStack = link(p.globals.map(globalBlock).filter((b): b is BlockState => b !== null));
  if (globalsStack) tops.push(globalsStack);
  for (const f of p.functions) tops.push(funcBlock(f));
  tops.push(withInputs({ type: 'arduino_setup' }, { STACK: bodyInput(p.setup) }));
  tops.push(withInputs({ type: 'arduino_loop' }, { STACK: bodyInput(p.loop) }));

  // Rough vertical layout; the editor tidies it after rendering.
  let y = 20;
  for (const b of tops) {
    b.x = 20;
    b.y = y;
    y += 60 + 40 * countBlocks(b);
  }

  const variables = [
    ...[...vars].map((name) => ({ name, id: varId(name), type: '' })),
    ...[...servos].map((name) => ({ name, id: servoId(name), type: 'Servo' })),
  ];
  return { blocks: { languageVersion: 0, blocks: tops }, variables };
}

/** Names that refer to variables: every declaration, parameter and for-loop counter. */
function collectVariables(p: Program): Set<string> {
  const names = new Set<string>();
  const walk = (stmts: Stmt[]) => {
    for (const s of stmts) {
      if (s.kind === 'var') names.add(s.name);
      else if (s.kind === 'if') {
        walk(s.then);
        if (s.else) walk(s.else);
      } else if (s.kind === 'while') walk(s.body);
      else if (s.kind === 'for') {
        if (s.init) walk([s.init]);
        walk(s.body);
      }
    }
  };
  for (const d of p.globals) if (d.kind === 'var') names.add(d.name);
  for (const f of p.functions) {
    for (const prm of f.params) names.add(prm.name);
    walk(f.body);
  }
  walk(p.setup);
  walk(p.loop);
  return names;
}

/** Connect blocks into a stack; returns the first one. */
function link(blocks: BlockState[]): BlockState | undefined {
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    if (next) b.next = { block: next };
  });
  return blocks[0];
}

function countBlocks(b: BlockState): number {
  let n = 1;
  for (const i of Object.values(b.inputs ?? {})) if (i.block) n += countBlocks(i.block);
  if (b.next?.block) n += countBlocks(b.next.block);
  return n;
}

/**
 * The exact C++ for one statement, as printed in the text view, with no
 * leading indent and no trailing newline (raw text is stored dedented).
 */
function stmtText(s: Stmt): string {
  const printed = astToCpp({ globals: [], functions: [], setup: [], loop: [s] });
  const body = printed.slice(printed.indexOf('void loop() {\n') + 'void loop() {\n'.length, printed.lastIndexOf('}'));
  return body
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => line.replace(/^ {2}/, ''))
    .join('\n');
}
