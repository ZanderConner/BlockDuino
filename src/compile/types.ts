// Result types of compile(), as specified in ARCHITECTURE.md.

export type CompileOk = { ok: true; hex: string; flashBytes: number; ramBytes: number; log: string };
export type CompileErr = { ok: false; errors: { line: number; col: number; message: string }[]; log: string };
export type CompileResult = CompileOk | CompileErr;
