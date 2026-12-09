import type { BinaryOp, Decl, Expr, Func, Program, Stmt, VarDecl } from './types';

// Canonical C++ printer. The text is always regenerated from the AST, so the
// same Program always prints the same way. Layout (see docs/adr/0001):
//   includes · other globals · user functions · setup() · loop()

const INDENT = '  ';

/** Higher number binds tighter. */
const PRECEDENCE: Record<BinaryOp, number> = {
  '||': 1,
  '&&': 2,
  '==': 3, '!=': 3,
  '<': 4, '<=': 4, '>': 4, '>=': 4,
  '+': 5, '-': 5,
  '*': 6, '/': 6, '%': 6,
};
const UNARY_PRECEDENCE = 7;
const ATOM = 8;

export function astToCpp(p: Program): string {
  const sections: string[] = [];

  if (p.globals.length > 0) sections.push(printGlobals(p.globals));
  for (const f of p.functions) sections.push(printFunc(f));
  sections.push(printFunc({ name: 'setup', returnType: 'void', params: [], body: p.setup }));
  sections.push(printFunc({ name: 'loop', returnType: 'void', params: [], body: p.loop }));

  return sections.join('\n\n') + '\n';
}

function printGlobals(globals: Decl[]): string {
  let out = '';
  let prevInclude: boolean | undefined;
  for (const d of globals) {
    const isInclude = d.kind === 'include';
    if (prevInclude !== undefined) out += prevInclude && !isInclude ? '\n\n' : '\n';
    out += printDecl(d);
    prevInclude = isInclude;
  }
  return out;
}

function printDecl(d: Decl): string {
  switch (d.kind) {
    case 'include':
      return `#include <${d.header}>`;
    case 'object':
      return `${d.className} ${d.name};`;
    case 'var':
      return printVarDecl(d) + ';';
    case 'raw':
      return d.text;
  }
}

function printFunc(f: Func): string {
  const params = f.params.map((p) => `${p.type} ${p.name}`).join(', ');
  return `${f.returnType} ${f.name}(${params}) {\n${printBlock(f.body, 1)}}`;
}

function printBlock(body: Stmt[], depth: number): string {
  return body.map((s) => printStmt(s, depth)).join('');
}

/** Prints one statement, indented, with a trailing newline. */
function printStmt(s: Stmt, depth: number): string {
  const pad = INDENT.repeat(depth);
  switch (s.kind) {
    case 'if':
      return pad + printIf(s, depth) + '\n';
    case 'while':
      return `${pad}while (${printExpr(s.cond)}) {\n${printBlock(s.body, depth + 1)}${pad}}\n`;
    case 'for': {
      const init = s.init ? printSimple(s.init) : '';
      const cond = s.cond ? ' ' + printExpr(s.cond) : '';
      const update = s.update ? ' ' + printSimple(s.update) : '';
      return `${pad}for (${init};${cond};${update}) {\n${printBlock(s.body, depth + 1)}${pad}}\n`;
    }
    case 'raw':
      // Raw text is stored dedented; indent each line to the current depth.
      return s.text.split('\n').map((line) => (line ? pad + line : line)).join('\n') + '\n';
    default:
      return pad + printSimple(s) + ';\n';
  }
}

function printIf(s: Extract<Stmt, { kind: 'if' }>, depth: number): string {
  const pad = INDENT.repeat(depth);
  let out = `if (${printExpr(s.cond)}) {\n${printBlock(s.then, depth + 1)}${pad}}`;
  if (s.else) {
    const only = s.else.length === 1 ? s.else[0] : undefined;
    if (only?.kind === 'if') out += ' else ' + printIf(only, depth);
    else out += ` else {\n${printBlock(s.else, depth + 1)}${pad}}`;
  }
  return out;
}

/** Statements that fit in a for-header: no trailing semicolon. */
function printSimple(s: Stmt): string {
  switch (s.kind) {
    case 'var':
      return printVarDecl(s);
    case 'assign':
      return `${s.target} ${s.op} ${printExpr(s.value)}`;
    case 'incr':
      return s.target + s.op;
    case 'expr':
      return printExpr(s.expr);
    case 'return':
      return s.value ? `return ${printExpr(s.value)}` : 'return';
    case 'raw':
      return s.text;
    case 'if':
    case 'while':
    case 'for':
      throw new Error(`'${s.kind}' cannot appear in a for-loop header`);
  }
}

function printVarDecl(d: VarDecl): string {
  return d.init ? `${d.type} ${d.name} = ${printExpr(d.init)}` : `${d.type} ${d.name}`;
}

export function printExpr(e: Expr): string {
  switch (e.kind) {
    case 'num':
      return e.text;
    case 'bool':
      return e.value ? 'true' : 'false';
    case 'str':
      return quote(e.value);
    case 'ident':
      return e.name;
    case 'call':
      return `${e.callee}(${e.args.map(printExpr).join(', ')})`;
    case 'raw':
      return e.text;
    case 'unary': {
      const inner = e.operand;
      const needsParens =
        precedenceOf(inner) < UNARY_PRECEDENCE ||
        inner.kind === 'unary' ||
        (inner.kind === 'num' && inner.text.startsWith('-'));
      return e.op + wrap(inner, needsParens);
    }
    case 'binary': {
      const p = PRECEDENCE[e.op];
      // Left-associative: the left child may share our precedence, the right may not.
      const left = wrap(e.left, precedenceOf(e.left) < p);
      const right = wrap(e.right, precedenceOf(e.right) <= p);
      return `${left} ${e.op} ${right}`;
    }
  }
}

function precedenceOf(e: Expr): number {
  switch (e.kind) {
    case 'binary':
      return PRECEDENCE[e.op];
    case 'unary':
      return UNARY_PRECEDENCE;
    case 'raw':
      // Unknown contents: parenthesize inside an operator, unless it is a single word.
      return /^\w+$/.test(e.text.trim()) ? ATOM : 0;
    default:
      return ATOM;
  }
}

function wrap(e: Expr, parens: boolean): string {
  const s = printExpr(e);
  return parens ? `(${s})` : s;
}

function quote(s: string): string {
  const escaped = s.replace(/[\\"\n\r\t]/g, (c) => {
    switch (c) {
      case '\n': return '\\n';
      case '\r': return '\\r';
      case '\t': return '\\t';
      default: return '\\' + c;
    }
  });
  return `"${escaped}"`;
}
