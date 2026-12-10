// C++ text → the shared AST (ARCHITECTURE.md "Converting between blocks and C++").
//
// Walks a tree-sitter-cpp syntax tree and maps the BlockDuino subset onto the
// AST. Everything else becomes raw C++ holding its exact text.
//
// The no-lost-characters guarantee: after converting a statement, declaration,
// function or expression, we print it back with astToCpp. If that differs from
// the source by anything but whitespace, the node becomes raw instead. So what
// the AST cannot reproduce exactly is never rewritten.

import type { Node } from 'web-tree-sitter';
import { astToCpp, printExpr } from './astToCpp';
import {
  emptyProgram,
  RETURN_TYPES,
  VALUE_TYPES,
  type AssignOp,
  type BinaryOp,
  type Decl,
  type Expr,
  type Func,
  type Param,
  type Program,
  type Range,
  type RawCpp,
  type ReturnType,
  type Stmt,
  type ValueType,
  type VarDecl,
} from './types';

export type ParseResult = { program: Program; unsupported: Range[] };

const BINARY_OPS = new Set<string>(['+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', '&&', '||']);
const ASSIGN_OPS = new Set<string>(['=', '+=', '-=', '*=', '/=', '%=']);
const ESCAPES: Record<string, string> = { '\\n': '\n', '\\r': '\r', '\\t': '\t', '\\\\': '\\', '\\"': '"' };

/** Source with whitespace removed outside string and char literals. */
export function ink(s: string): string {
  return (s.match(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\S/g) ?? []).join('');
}

const EMPTY = ink(astToCpp(emptyProgram()));
/** Whitespace-free C++ for a program fragment, without the always-printed setup/loop. */
function printed(p: Partial<Program>): string {
  const all = ink(astToCpp({ ...emptyProgram(), ...p }));
  return p.setup || p.loop ? all : all.slice(0, all.length - EMPTY.length);
}
const STMT_WRAP = ink('void setup() {\n}\n\nvoid loop() {\n');

export class CppSyntaxError extends Error {
  constructor(message: string, readonly line: number) {
    super(message);
  }
}

export function cppToAst(root: Node): ParseResult {
  if (root.hasError) throw firstMistake(root);

  const program = emptyProgram();
  let seenSetup = false;
  let seenLoop = false;

  for (const node of root.namedChildren) {
    if (!node) continue;
    if (node.type === 'function_definition') {
      const f = func(node);
      if (f && f.name === 'setup' && f.returnType === 'void' && f.params.length === 0 && !seenSetup) {
        seenSetup = true;
        program.setup = f.body;
      } else if (f && f.name === 'loop' && f.returnType === 'void' && f.params.length === 0 && !seenLoop) {
        seenLoop = true;
        program.loop = f.body;
      } else if (f && f.name !== 'setup' && f.name !== 'loop') {
        program.functions.push(f);
      } else {
        program.globals.push(raw(node));
      }
      continue;
    }
    program.globals.push(decl(node));
  }

  return { program, unsupported: rawRanges(program) };
}

// ── top level ──────────────────────────────────────────────────

function decl(node: Node): Decl {
  let d: Decl | undefined;
  if (node.type === 'preproc_include') {
    const path = node.childForFieldName('path');
    if (path?.type === 'system_lib_string') d = { kind: 'include', header: path.text.slice(1, -1), range: rangeOf(node) };
  } else if (node.type === 'declaration') {
    const type = node.childForFieldName('type');
    const parts = node.namedChildren;
    const declarator = parts[1];
    if (type?.type === 'type_identifier' && type.text === 'Servo' && parts.length === 2 && declarator?.type === 'identifier') {
      d = { kind: 'object', className: 'Servo', name: declarator.text, range: rangeOf(node) };
    } else {
      d = varDecl(node);
    }
  }
  if (!d) return raw(node);
  return printed({ globals: [d] }) === ink(node.text) ? d : raw(node);
}

function func(node: Node): Func | undefined {
  const type = node.childForFieldName('type')?.text;
  const declarator = node.childForFieldName('declarator');
  const body = node.childForFieldName('body');
  if (!type || !RETURN_TYPES.includes(type as ReturnType) || declarator?.type !== 'function_declarator' || body?.type !== 'compound_statement') return undefined;
  const name = declarator.childForFieldName('declarator');
  const list = declarator.childForFieldName('parameters');
  if (name?.type !== 'identifier' || !list) return undefined;
  const params: Param[] = [];
  for (const p of list.namedChildren) {
    if (!p) continue;
    const pt = p.childForFieldName('type')?.text;
    const pn = p.childForFieldName('declarator');
    if (p.type !== 'parameter_declaration' || p.namedChildren.length !== 2 || !VALUE_TYPES.includes(pt as ValueType) || pn?.type !== 'identifier') return undefined;
    params.push({ type: pt as ValueType, name: pn.text });
  }
  const f: Func = { name: name.text, returnType: type as ReturnType, params, body: block(body), range: rangeOf(node) };
  // setup() and loop() print in their own sections; other functions on their own.
  const src = ink(node.text);
  if (f.name === 'setup') return printed({ setup: f.body }) === src + ink('void loop() {\n}') ? f : undefined;
  if (f.name === 'loop') return printed({ loop: f.body }) === ink('void setup() {\n}') + src ? f : undefined;
  return printed({ functions: [f] }) === src ? f : undefined;
}

// ── statements ─────────────────────────────────────────────────

function block(compound: Node): Stmt[] {
  return compound.namedChildren.filter((n): n is Node => !!n).map(stmt);
}

function stmt(node: Node): Stmt {
  const s = convertStmt(node);
  if (!s || s.kind === 'raw') return raw(node);
  return printed({ loop: [s] }) === STMT_WRAP + ink(node.text) + '}' ? s : raw(node);
}

function convertStmt(node: Node): Stmt | undefined {
  const range = rangeOf(node);
  switch (node.type) {
    case 'declaration':
      return varDecl(node);
    case 'expression_statement': {
      const inner = node.namedChildren[0];
      if (!inner || node.namedChildren.length !== 1) return undefined;
      const s = simple(inner);
      return s && { ...s, range };
    }
    case 'if_statement': {
      const cond = condition(node);
      const then = node.childForFieldName('consequence');
      if (!cond || then?.type !== 'compound_statement') return undefined;
      const s: Stmt = { kind: 'if', cond, then: block(then), range };
      const alt = node.childForFieldName('alternative');
      if (alt) {
        const body = alt.namedChildren[0];
        if (!body || alt.namedChildren.length !== 1) return undefined;
        if (body.type === 'compound_statement') s.else = block(body);
        else if (body.type === 'if_statement') s.else = [stmt(body)];
        else return undefined;
      }
      return s;
    }
    case 'while_statement': {
      const cond = condition(node);
      const body = node.childForFieldName('body');
      if (!cond || body?.type !== 'compound_statement') return undefined;
      return { kind: 'while', cond, body: block(body), range };
    }
    case 'for_statement': {
      const body = node.childForFieldName('body');
      if (body?.type !== 'compound_statement') return undefined;
      const initNode = node.childForFieldName('initializer');
      const condNode = node.childForFieldName('condition');
      const updateNode = node.childForFieldName('update');
      const init = initNode ? (initNode.type === 'declaration' ? varDecl(initNode) : simple(initNode)) : undefined;
      const update = updateNode ? simple(updateNode) : undefined;
      if ((initNode && !init) || (updateNode && !update)) return undefined;
      const s: Stmt = { kind: 'for', body: block(body), range };
      if (init) s.init = init;
      if (condNode) s.cond = expr(condNode);
      if (update) s.update = update;
      return s;
    }
    case 'return_statement': {
      const value = node.namedChildren[0];
      if (node.namedChildren.length > 1) return undefined;
      return value ? { kind: 'return', value: expr(value), range } : { kind: 'return', range };
    }
    default:
      return undefined;
  }
}

/** Statements that also fit in a for-loop header: assignment, x++, a call. */
function simple(node: Node): Stmt | undefined {
  const range = rangeOf(node);
  if (node.type === 'assignment_expression') {
    const left = node.childForFieldName('left');
    const op = node.childForFieldName('operator')?.type;
    const right = node.childForFieldName('right');
    if (left?.type !== 'identifier' || !op || !ASSIGN_OPS.has(op) || !right) return undefined;
    return { kind: 'assign', target: left.text, op: op as AssignOp, value: expr(right), range };
  }
  if (node.type === 'update_expression') {
    const arg = node.childForFieldName('argument');
    const op = node.childForFieldName('operator')?.type;
    // Only postfix (x++): ++x would print differently.
    if (arg?.type !== 'identifier' || (op !== '++' && op !== '--') || node.firstChild?.type !== 'identifier') return undefined;
    return { kind: 'incr', target: arg.text, op, range };
  }
  const e = expr(node);
  return e.kind === 'raw' ? undefined : { kind: 'expr', expr: e, range };
}

function varDecl(node: Node): VarDecl | undefined {
  const type = node.childForFieldName('type')?.text;
  const parts = node.namedChildren;
  const d = parts[1];
  if (!VALUE_TYPES.includes(type as ValueType) || parts.length !== 2 || !d) return undefined;
  if (d.type === 'identifier') return { kind: 'var', type: type as ValueType, name: d.text, range: rangeOf(node) };
  if (d.type !== 'init_declarator') return undefined;
  const name = d.childForFieldName('declarator');
  const value = d.childForFieldName('value');
  if (name?.type !== 'identifier' || !value || value.type === 'initializer_list' || value.type === 'argument_list') return undefined;
  return { kind: 'var', type: type as ValueType, name: name.text, init: expr(value), range: rangeOf(node) };
}

function condition(node: Node): Expr | undefined {
  const clause = node.childForFieldName('condition');
  const value = clause?.childForFieldName('value');
  if (!clause || !value || clause.namedChildren.length !== 1) return undefined;
  return expr(value);
}

// ── expressions ────────────────────────────────────────────────

function expr(node: Node): Expr {
  // Brackets are not stored: the printer adds the ones it needs, and the
  // parent's check makes it raw if the student's brackets were different.
  if (node.type === 'parenthesized_expression' && node.namedChildren.length === 1) return expr(node.namedChildren[0]!);
  const e = convertExpr(node);
  if (!e || e.kind === 'raw') return raw(node);
  return ink(printExpr(e)) === ink(node.text) ? e : raw(node);
}

function convertExpr(node: Node): Expr | undefined {
  const range = rangeOf(node);
  switch (node.type) {
    case 'number_literal':
      return { kind: 'num', text: node.text, range };
    case 'true':
    case 'false':
      return { kind: 'bool', value: node.type === 'true', range };
    case 'identifier':
      return { kind: 'ident', name: node.text, range };
    case 'string_literal': {
      let value = '';
      for (const part of node.namedChildren) {
        if (!part) continue;
        if (part.type === 'string_content') value += part.text;
        else if (part.type === 'escape_sequence' && part.text in ESCAPES) value += ESCAPES[part.text];
        else return undefined;
      }
      return { kind: 'str', value, range };
    }
    case 'binary_expression': {
      const op = node.childForFieldName('operator')?.type;
      const left = node.childForFieldName('left');
      const right = node.childForFieldName('right');
      if (!op || !BINARY_OPS.has(op) || !left || !right) return undefined;
      return { kind: 'binary', op: op as BinaryOp, left: expr(left), right: expr(right), range };
    }
    case 'unary_expression': {
      const op = node.childForFieldName('operator')?.type;
      const arg = node.childForFieldName('argument');
      if ((op !== '!' && op !== '-') || !arg) return undefined;
      return { kind: 'unary', op, operand: expr(arg), range };
    }
    case 'call_expression': {
      const fn = node.childForFieldName('function');
      const args = node.childForFieldName('arguments');
      if (!fn || !args) return undefined;
      let callee: string | undefined;
      if (fn.type === 'identifier') callee = fn.text;
      else if (fn.type === 'field_expression') {
        const obj = fn.childForFieldName('argument');
        const field = fn.childForFieldName('field');
        if (obj?.type === 'identifier' && field?.type === 'field_identifier' && fn.childForFieldName('operator')?.type === '.') callee = `${obj.text}.${field.text}`;
      }
      if (!callee) return undefined;
      return { kind: 'call', callee, args: args.namedChildren.filter((n): n is Node => !!n).map(expr), range };
    }
    default:
      return undefined;
  }
}

// ── raw C++ and errors ─────────────────────────────────────────

/** Exact source text; lines after the first lose the node's own indent (stored dedented). */
function raw(node: Node): RawCpp {
  const col = node.startPosition.column;
  const [first = '', ...rest] = node.text.replace(/\s+$/, '').split('\n');
  const lines = rest.map((line) => {
    let i = 0;
    while (i < col && (line[i] === ' ' || line[i] === '\t')) i++;
    return line.slice(i).replace(/\r$/, '');
  });
  return { kind: 'raw', text: [first.replace(/\r$/, ''), ...lines].join('\n'), range: rangeOf(node) };
}

function rangeOf(node: Node): Range {
  return [node.startIndex, node.endIndex - (node.text.length - node.text.replace(/\s+$/, '').length)];
}

/** Ranges of the raw C++ left in the final program (for greying out in the editor). */
function rawRanges(p: Program): Range[] {
  const out: Range[] = [];
  const visit = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(visit);
    const o = x as { kind?: string; range?: Range };
    if (o.kind === 'raw') {
      if (o.range) out.push(o.range);
      return;
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'range') visit(v);
  };
  visit(p);
  return out.sort((a, b) => a[0] - b[0]);
}

function firstMistake(root: Node): CppSyntaxError {
  let found: Node | undefined;
  const walk = (n: Node) => {
    if (found) return;
    if (n.isMissing || n.isError) {
      found = n;
      return;
    }
    for (const c of n.children) if (c && (c.hasError || c.isMissing)) walk(c);
  };
  walk(root);
  let line = (found?.startPosition.row ?? 0) + 1;
  if (found?.isMissing) {
    // A missing ";" belongs at the end of the code before it, not where the reader noticed.
    const leaves: Node[] = [];
    const collect = (n: Node) => {
      if (n.startIndex >= found!.startIndex) return;
      if (n.childCount === 0) leaves.push(n);
      else for (const c of n.children) if (c) collect(c);
    };
    collect(root);
    const prev = leaves.filter((n) => n.type !== '}' && !n.isMissing && n.type !== 'comment').at(-1);
    if (prev) line = prev.endPosition.row + 1;
    const what = found.type;
    return new CppSyntaxError(`Line ${line}: ${/^\W+$/.test(what) ? `a "${what}" is missing` : `something is missing`}.`, line);
  }
  return new CppSyntaxError(`Line ${line}: this doesn't look like C++. Check for a missing ( ) { } or ;`, line);
}
