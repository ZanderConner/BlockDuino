import * as Blockly from 'blockly/core';
import { toIdentifier } from '../blocks/definitions';
import {
  ARITH_OPS, CALLS_BY_BLOCK, COMPARE_OPS, GLOBAL_BLOCKS, LOGIC_OPS,
  isShadowKind, shadowExpr, type BlockState, type InputState,
} from './blockCatalog';
import type {
  AssignOp, BinaryOp, Decl, Expr, Func, Program, ReturnType, Stmt, ValueType, VarDecl,
} from './types';
import { RETURN_TYPES, VALUE_TYPES } from './types';
import { parseParams } from '../blocks/definitions';

type VariableState = { name: string; id: string; type?: string };
type WorkspaceJson = {
  blocks?: { blocks?: BlockState[] };
  variables?: VariableState[];
};

/** Read the Program out of a Blockly workspace. */
export function blocksToAst(ws: Blockly.Workspace): Program {
  return blocksJsonToProgram(Blockly.serialization.workspaces.save(ws) as WorkspaceJson);
}

const ZERO: Expr = { kind: 'num', text: '0' };
const FALSE: Expr = { kind: 'bool', value: false };

/** Pure conversion from Blockly's serialized workspace JSON. */
export function blocksJsonToProgram(json: WorkspaceJson): Program {
  const vars = new Map<string, VariableState>();
  for (const v of json.variables ?? []) vars.set(v.id, v);

  const declared = new Set<string>();
  const used: string[] = [];

  const varName = (field: unknown): string => {
    const ref = field as { id?: string; name?: string } | string | undefined;
    const v = typeof ref === 'string' ? vars.get(ref) : ref?.id !== undefined ? vars.get(ref.id) : undefined;
    const name = toIdentifier(v?.name ?? (typeof ref === 'object' ? ref?.name : undefined) ?? 'item');
    if (v?.type !== 'Servo' && !used.includes(name)) used.push(name);
    return name;
  };

  // ── expressions ─────────────────────────────────────────────
  const input = (b: BlockState, name: string, fallback: Expr | null = ZERO): Expr | null => {
    const state: InputState | undefined = b.inputs?.[name];
    const target = state?.block ?? state?.shadow;
    return target ? expr(target) : fallback;
  };
  const req = (b: BlockState, name: string, fallback: Expr = ZERO): Expr => input(b, name, fallback)!;
  const field = (b: BlockState, name: string): string => String(b.fields?.[name] ?? '');

  function expr(b: BlockState): Expr {
    if (isShadowKind(b.type)) {
      const kind = b.type;
      return shadowExpr(kind, field(b, kind === 'math_num' ? 'NUM' : kind === 'text' ? 'TEXT' : kind === 'io_level' ? 'LEVEL' : 'PIN'));
    }
    switch (b.type) {
      case 'logic_boolean':
        return { kind: 'bool', value: field(b, 'BOOL') === 'TRUE' };
      case 'var_get':
        return { kind: 'ident', name: varName(b.fields?.VAR) };
      case 'math_op': {
        const op = field(b, 'OP') as (typeof ARITH_OPS)[number];
        return { kind: 'binary', op: ARITH_OPS.includes(op) ? op : '+', left: req(b, 'A'), right: req(b, 'B') };
      }
      case 'logic_compare':
        return binary(COMPARE_OPS[field(b, 'OP') as keyof typeof COMPARE_OPS] ?? '==', req(b, 'A'), req(b, 'B'));
      case 'logic_operation':
        return binary(LOGIC_OPS[field(b, 'OP') as keyof typeof LOGIC_OPS] ?? '&&', req(b, 'A', FALSE), req(b, 'B', FALSE));
      case 'logic_negate':
        return { kind: 'unary', op: '!', operand: req(b, 'BOOL', FALSE) };
      case 'math_negate':
        return { kind: 'unary', op: '-', operand: req(b, 'A') };
      case 'cpp_raw_expr':
        return { kind: 'raw', text: String(b.extraState?.text ?? '') };
      case 'func_call_expr':
        return funcCall(b);
    }
    const call = catalogCall(b);
    if (call) return call;
    // A block we cannot read (should not happen): keep the program compiling.
    return ZERO;
  }

  function binary(op: BinaryOp, left: Expr, right: Expr): Expr {
    return { kind: 'binary', op, left, right };
  }

  function funcCall(b: BlockState): Expr {
    const count = Number(b.extraState?.args ?? 0);
    const args = Array.from({ length: count }, (_, i) => req(b, `ARG${i}`));
    return { kind: 'call', callee: toIdentifier(String(b.extraState?.name ?? 'doSomething')), args };
  }

  function catalogCall(b: BlockState): Expr | null {
    const spec = CALLS_BY_BLOCK.get(b.type);
    if (!spec) return null;
    const args: Expr[] = [];
    for (const a of spec.args) {
      if ('field' in a) {
        const v = field(b, a.field) || a.values[0]!;
        args.push(a.as === 'num' ? { kind: 'num', text: v } : { kind: 'ident', name: v });
      } else {
        const e = input(b, a.input, a.optional ? null : ZERO);
        if (e) args.push(e);
        else break; // optional trailing argument left empty
      }
    }
    const callee = spec.object ? `${varName(b.fields?.SERVO)}.${spec.callee}` : spec.callee;
    return { kind: 'call', callee, args };
  }

  // ── statements ──────────────────────────────────────────────
  function stack(first: BlockState | undefined): Stmt[] {
    const out: Stmt[] = [];
    for (let b = first; b; b = b.next?.block) out.push(stmt(b));
    return out;
  }
  const body = (b: BlockState, name: string) => stack(b.inputs?.[name]?.block);

  function varDecl(b: BlockState): VarDecl {
    const name = varName(b.fields?.VAR);
    declared.add(name);
    const init = input(b, 'VALUE', null);
    const d: VarDecl = { kind: 'var', type: valueType(field(b, 'TYPE')), name };
    if (init) d.init = init;
    return d;
  }

  function stmt(b: BlockState): Stmt {
    switch (b.type) {
      case 'var_declare':
        return varDecl(b);
      case 'var_set':
        return { kind: 'assign', target: varName(b.fields?.VAR), op: '=', value: req(b, 'VALUE') };
      case 'var_change':
        return { kind: 'assign', target: varName(b.fields?.VAR), op: '+=', value: req(b, 'VALUE') };
      case 'var_assign':
        return { kind: 'assign', target: varName(b.fields?.VAR), op: (field(b, 'OP') || '=') as AssignOp, value: req(b, 'VALUE') };
      case 'var_incr':
        return { kind: 'incr', target: varName(b.fields?.VAR), op: field(b, 'OP') === '--' ? '--' : '++' };
      case 'controls_if': {
        const elseIfs = Number(b.extraState?.elseIfCount ?? 0);
        const hasElse = Boolean(b.extraState?.hasElse);
        let tail: Stmt[] | undefined = hasElse ? body(b, 'ELSE') : undefined;
        for (let i = elseIfs; i >= 1; i--) {
          const s: Stmt = { kind: 'if', cond: req(b, `IF${i}`, FALSE), then: body(b, `DO${i}`) };
          if (tail) s.else = tail;
          tail = [s];
        }
        const s: Stmt = { kind: 'if', cond: req(b, 'IF0', FALSE), then: body(b, 'DO0') };
        if (tail) s.else = tail;
        return s;
      }
      case 'ctrl_while':
        return { kind: 'while', cond: req(b, 'COND', FALSE), body: body(b, 'DO') };
      case 'ctrl_count': {
        const v = varName(b.fields?.VAR);
        declared.add(v);
        return {
          kind: 'for',
          init: { kind: 'var', type: 'int', name: v, init: req(b, 'FROM') },
          cond: binary('<=', { kind: 'ident', name: v }, req(b, 'TO')),
          update: { kind: 'incr', target: v, op: '++' },
          body: body(b, 'DO'),
        };
      }
      case 'ctrl_for': {
        const v = varName(b.fields?.VAR);
        declared.add(v);
        const step = field(b, 'STEP');
        const update: Stmt =
          step === '+=' || step === '-='
            ? { kind: 'assign', target: v, op: step, value: req(b, 'BY', { kind: 'num', text: '1' }) }
            : { kind: 'incr', target: v, op: step === '--' ? '--' : '++' };
        return {
          kind: 'for',
          init: { kind: 'var', type: valueType(field(b, 'TYPE')), name: v, init: req(b, 'FROM') },
          cond: binary((field(b, 'CMP') || '<') as BinaryOp, { kind: 'ident', name: v }, req(b, 'TO')),
          update,
          body: body(b, 'DO'),
        };
      }
      case 'func_return': {
        const value = input(b, 'VALUE', null);
        return value ? { kind: 'return', value } : { kind: 'return' };
      }
      case 'func_call_stmt':
        return { kind: 'expr', expr: funcCall(b) };
      case 'cpp_raw_stmt':
        return { kind: 'raw', text: String(b.extraState?.text ?? '') };
      case 'cpp_include':
        return { kind: 'raw', text: `#include <${field(b, 'HEADER')}>` };
    }
    const call = catalogCall(b);
    if (call) return { kind: 'expr', expr: call };
    return { kind: 'raw', text: `// (unknown block: ${b.type})` };
  }

  // ── program ─────────────────────────────────────────────────
  const tops = [...(json.blocks?.blocks ?? [])].sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));

  const program: Program = { globals: [], functions: [], setup: [], loop: [] };
  const includes: Decl[] = [];
  const otherGlobals: Decl[] = [];

  for (const top of tops) {
    if (top.type === 'arduino_setup') program.setup.push(...body(top, 'STACK'));
    else if (top.type === 'arduino_loop') program.loop.push(...body(top, 'STACK'));
    else if (top.type === 'func_def') program.functions.push(funcDef(top));
    else if (GLOBAL_BLOCKS.has(top.type)) {
      for (let b: BlockState | undefined = top; b && GLOBAL_BLOCKS.has(b.type); b = b.next?.block) {
        if (b.type === 'cpp_include') includes.push({ kind: 'include', header: field(b, 'HEADER').trim() });
        else otherGlobals.push(stmt(b) as Decl);
      }
    }
  }

  function funcDef(b: BlockState): Func {
    const params = parseParams(field(b, 'PARAMS')) ?? [];
    for (const p of params) declared.add(p.name);
    const returnType = field(b, 'RETURN') as ReturnType;
    return {
      name: toIdentifier(field(b, 'NAME') || 'doSomething'),
      returnType: RETURN_TYPES.includes(returnType) ? returnType : 'void',
      params,
      body: body(b, 'DO'),
    };
  }

  const servos = [...vars.values()].filter((v) => v.type === 'Servo').map((v) => toIdentifier(v.name));
  if (servos.length > 0) program.globals.push({ kind: 'include', header: 'Servo.h' });
  program.globals.push(...includes.filter((d) => !(servos.length > 0 && d.kind === 'include' && d.header === 'Servo.h')));
  for (const name of servos) program.globals.push({ kind: 'object', className: 'Servo', name });
  // Variables used in blocks but never made with a "make" block: global ints, like MakeCode.
  for (const name of used) {
    if (!declared.has(name)) program.globals.push({ kind: 'var', type: 'int', name, init: { kind: 'num', text: '0' } });
  }
  program.globals.push(...otherGlobals);
  return program;
}

function valueType(t: string): ValueType {
  return (VALUE_TYPES as readonly string[]).includes(t) ? (t as ValueType) : 'int';
}
