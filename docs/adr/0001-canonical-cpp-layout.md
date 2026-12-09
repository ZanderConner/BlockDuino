# ADR-0001: Canonical C++ layout and how raw C++ is kept

Status: accepted (build step 2)

## Context

ARCHITECTURE.md says the text is always regenerated from the AST, so a round
trip "only changes whitespace, and only once", and that no character of user
code outside the subset is ever lost. `Program` keeps globals, functions,
setup and loop in separate lists, so the generator has to pick one order.

## Decision

1. `astToCpp` prints, in this order: `#include`s, other globals, user
   functions, `setup()`, `loop()`. Functions come before `setup()` so the file
   compiles as plain C++ without the Arduino IDE's prototype generation.
   Two-space indent, `} else if (…) {` chains, one blank line between sections.
2. Parentheses are printed only where operator precedence needs them. A raw
   C++ expression inside an operator is always parenthesized unless it is a
   single word.
3. Raw C++ statements are stored dedented (relative indentation kept) and
   re-indented to the depth they are printed at. This is a whitespace-only
   change, so it is allowed, and it makes re-indentation idempotent.
4. Blocks have no block for `#include <Servo.h>` or `Servo x;`: they are
   derived from the Servo variables. Variables used in blocks but never
   declared with a "make" block become `int name = 0;` globals (MakeCode
   behaviour). The invariant tested is AST -> blocks -> AST is the identity
   for every fixture in `tests/fixtures/programs.ts`.
5. AST nodes that have no block shape (e.g. a `for` that is not a simple
   counter, a call outside the allowlist, an unknown identifier) become grey
   raw blocks holding the exact text `astToCpp` would print for them.

## Open question for build step 8 (text to blocks)

Redundant parentheses the user typed (`(a * b) + c`) have no AST node, so
today they would be dropped on the first round trip. That is not a
whitespace-only change. Options: add a `paren` expression node (and keep it in
block extraState), or accept it as part of "formatted once". Decide when
`cppToAst` lands, with the zero-lost-characters fixture test.
