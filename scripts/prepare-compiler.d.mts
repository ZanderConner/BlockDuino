export declare const LIBRARIES: Record<string, { header: string; objects: string[] }>;
export declare function prepareCompiler(options?: { quiet?: boolean }): import('../src/compile/build').CompilerManifest;
