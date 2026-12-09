import type { Program } from '../ast/types';

/** The program a new project starts with: Blink, the "hello world" of Arduino. */
export function starterProgram(): Program {
  const call = (callee: string, ...args: string[]) => ({
    kind: 'expr' as const,
    expr: {
      kind: 'call' as const,
      callee,
      args: args.map((a) => (/^\d/.test(a) ? { kind: 'num' as const, text: a } : { kind: 'ident' as const, name: a })),
    },
  });
  return {
    globals: [],
    functions: [],
    setup: [call('pinMode', 'LED_BUILTIN', 'OUTPUT')],
    loop: [
      call('digitalWrite', 'LED_BUILTIN', 'HIGH'),
      call('delay', '1000'),
      call('digitalWrite', 'LED_BUILTIN', 'LOW'),
      call('delay', '1000'),
    ],
  };
}
