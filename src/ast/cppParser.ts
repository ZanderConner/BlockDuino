// Loads tree-sitter and the C++ grammar (both WebAssembly, self-hosted) and
// returns the text-to-AST parser used by the sync controller.

import { Language, Parser } from 'web-tree-sitter';
import type { CppParser } from '../editor/sync';
import { cppToAst } from './cppToAst';

let init: Promise<void> | undefined;

export async function loadCppParser(opts: {
  /** tree-sitter-cpp.wasm: a URL in the browser, a file path in node. */
  grammar: string | URL | Uint8Array;
  /** web-tree-sitter.wasm URL (browser). In node it is found next to the module. */
  runtime?: string;
}): Promise<CppParser> {
  init ??= Parser.init(opts.runtime ? { locateFile: () => opts.runtime! } : undefined);
  // Forget a failed start (e.g. the network dropped) so the next call tries again.
  init.catch(() => (init = undefined));
  await init;
  const language = await Language.load(opts.grammar instanceof URL ? opts.grammar.href : opts.grammar);
  const parser = new Parser();
  parser.setLanguage(language);
  return (src: string) => {
    const tree = parser.parse(src);
    if (!tree) throw new Error('The C++ reader stopped unexpectedly.');
    try {
      return cppToAst(tree.rootNode);
    } finally {
      tree.delete();
    }
  };
}
