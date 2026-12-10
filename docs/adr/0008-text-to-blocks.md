# ADR-0008: Text to blocks

Status: accepted (build step 8)

## Decision

1. **tree-sitter-cpp in the main thread.** `web-tree-sitter` 0.27.2 and
   `tree-sitter-cpp` 0.23.4 (both MIT, pinned) load after the page as
   self-hosted WebAssembly (about 3.6 MB, 370 KB gzipped). Parsing a sketch
   takes milliseconds, so there is no worker. The C++ view stays read-only
   until the parser has loaded.
2. **The print-back check.** `cppToAst` maps the BlockDuino subset onto the
   AST, then prints every converted statement, declaration, function and
   expression back with `astToCpp`. If that differs from the source by more
   than whitespace, the node becomes raw C++ holding its exact text. This one
   rule is what guarantees no character is lost or rewritten. It covers extra
   brackets, `++i`, `if` without braces, escapes the printer would write
   differently, and anything else not anticipated.
3. **Comments become raw lines.** A trailing `// comment` moves onto its own
   line: only whitespace changes. Top-level comments become raw globals.
4. **`-2` is read as the number `-2`**, not as minus applied to `2`. Both print
   the same; the number is the natural block for a student.
5. **Verify compiles the C++ as shown, not a re-print of the AST.** This
   **conflicts with ARCHITECTURE.md's data flow** ("Verify, Download and Run
   all call `astToCpp`"). After a blocks edit, the text *is* `astToCpp(ast)`.
   After a C++ edit, the student's layout is kept (it is never reformatted
   while typing), so compiling the text keeps compiler error lines on the
   lines the student sees. When the C++ has a mistake the blocks can't
   follow, GCC still reports it where it is. The single-`.hex` guarantee is
   unchanged: Download and Run use the same build.
6. **The C++ is never overwritten by out-of-date blocks.** If the student
   edits blocks while the C++ has edits the blocks don't show yet (within the
   500 ms pause, or after a syntax mistake), the C++ is parsed first and wins.
   If it has a mistake, the block edit is undone and the banner says to fix
   the C++ first.
7. **Syntax mistakes** are reported by line in plain words ("Line 2: a ";"
   is missing."). A missing token is reported where it belongs (the end of
   the code before it), not where the parser noticed it.
8. **Raw C++ is greyed** in the C++ view, with a hover saying it has no block
   but still runs.

## Known limits

- Declarations are re-ordered into the canonical layout (ADR-0001) when the
  text is regenerated from blocks: includes and Servo objects first.
- `const int` and `unsigned long` globals are raw (outside the subset's
  types), so they show as grey blocks.
