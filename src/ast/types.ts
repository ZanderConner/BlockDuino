// The shared AST: the single source of truth for blocks and text.
// Blocks and C++ never talk to each other directly; both go through Program.
//
// Every node may carry `range?: [start, end]` — character offsets into the C++
// source it was parsed from (set by cppToAst, ignored by generators).

export type Range = [start: number, end: number];

/** Value types in the BlockDuino subset. */
export type ValueType = 'int' | 'long' | 'float' | 'bool' | 'String';
export type ReturnType = ValueType | 'void';

export const VALUE_TYPES: readonly ValueType[] = ['int', 'long', 'float', 'bool', 'String'];
export const RETURN_TYPES: readonly ReturnType[] = ['void', ...VALUE_TYPES];

/** Code outside the subset, kept verbatim. Never reformatted, never lost. */
export type RawCpp = { kind: 'raw'; text: string; range?: Range };

export type BinaryOp =
  | '+' | '-' | '*' | '/' | '%'
  | '==' | '!=' | '<' | '<=' | '>' | '>='
  | '&&' | '||';
export type UnaryOp = '!' | '-';

export type Expr =
  /** Numeric literal; `text` keeps the exact spelling (e.g. "0x1F", "3.50", "9600L"). */
  | { kind: 'num'; text: string; range?: Range }
  | { kind: 'bool'; value: boolean; range?: Range }
  /** String literal; `value` is the decoded text (no quotes, no escapes). */
  | { kind: 'str'; value: string; range?: Range }
  /** Variable reference, or an Arduino constant such as HIGH, OUTPUT, A0, LED_BUILTIN. */
  | { kind: 'ident'; name: string; range?: Range }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr; range?: Range }
  | { kind: 'unary'; op: UnaryOp; operand: Expr; range?: Range }
  /**
   * Function call. `callee` is a plain name (`digitalRead`, `myFunc`) or a
   * method on an object (`Serial.print`, `servo1.write`).
   */
  | { kind: 'call'; callee: string; args: Expr[]; range?: Range }
  | RawCpp;

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=' | '%=';

export type VarDecl = {
  kind: 'var';
  type: ValueType;
  name: string;
  init?: Expr;
  range?: Range;
};

export type Stmt =
  | VarDecl
  | { kind: 'assign'; target: string; op: AssignOp; value: Expr; range?: Range }
  | { kind: 'incr'; target: string; op: '++' | '--'; range?: Range }
  | { kind: 'expr'; expr: Expr; range?: Range }
  /** `else` holding exactly one `if` prints as `else if`. */
  | { kind: 'if'; cond: Expr; then: Stmt[]; else?: Stmt[]; range?: Range }
  | { kind: 'while'; cond: Expr; body: Stmt[]; range?: Range }
  /** C `for (init; cond; update)`. Any part may be absent. */
  | { kind: 'for'; init?: Stmt; cond?: Expr; update?: Stmt; body: Stmt[]; range?: Range }
  | { kind: 'return'; value?: Expr; range?: Range }
  | RawCpp;

/** Top-level declarations other than functions. */
export type Decl =
  | { kind: 'include'; header: string; range?: Range }
  /** An object of an allowlisted library class, e.g. `Servo myServo;`. */
  | { kind: 'object'; className: 'Servo'; name: string; range?: Range }
  | VarDecl
  | RawCpp;

export type Param = { type: ValueType; name: string };

export type Func = {
  name: string;
  returnType: ReturnType;
  params: Param[];
  body: Stmt[];
  range?: Range;
};

export type Program = {
  globals: Decl[];
  functions: Func[];
  setup: Stmt[];
  loop: Stmt[];
};

export function emptyProgram(): Program {
  return { globals: [], functions: [], setup: [], loop: [] };
}
