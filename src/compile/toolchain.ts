// Pure helpers for the in-browser AVR toolchain: no I/O, so they run in
// node tests, in the compiler worker and on the main thread alike.

/** Usable flash on an Uno R3: 32 KB minus the 512-byte Optiboot bootloader. */
export const FLASH_BUDGET = 32256;
/** ATmega328P SRAM. */
export const RAM_BYTES = 2048;
/** ARCHITECTURE.md limits. */
export const MAX_SOURCE_BYTES = 64 * 1024;
export const COMPILE_TIMEOUT_MS = 30_000;
/** A first compile may have to download the compiler (~25 MB) first; give a stalled download up after this. */
export const DOWNLOAD_TIMEOUT_MS = 180_000;

/** Virtual file names inside the compiler's in-memory filesystem. */
export const SKETCH_NAME = 'sketch.ino';

/** Libraries compiled into the site. Header -> library name. */
export const LIBRARY_HEADERS: Readonly<Record<string, string>> = {
  'Servo.h': 'Servo',
  'Wire.h': 'Wire',
};

export type Diagnostic = { line: number; col: number; message: string };

/**
 * The compiler sees plain C++, so add what the Arduino IDE adds. `#line`
 * keeps error line numbers matching what the student sees.
 */
export function wrapSource(src: string): string {
  return `#include <Arduino.h>\n#line 1 "${SKETCH_NAME}"\n${src}`;
}

/**
 * Errors from tool stderr lines such as
 *   "[cc1plus] sketch.ino:7:3: error: 'x' was not declared in this scope"
 *   "[avr-ld] sketch.cpp:(.text.loop+0x2): undefined reference to `f()'"
 */
export function parseDiagnostics(stderr: string[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const raw of stderr) {
    const line = raw.replace(/^\[[\w-]+\]\s*/, '');
    const cc = /^(.*?):(\d+):(\d+): (?:fatal )?error: (.*)$/.exec(line);
    if (cc) {
      const inSketch = cc[1] === SKETCH_NAME;
      out.push({ line: inSketch ? Number(cc[2]) : 0, col: inSketch ? Number(cc[3]) : 0, message: cc[4]! });
      continue;
    }
    const ld = /(undefined reference to .*|multiple definition of .*|region `\w+' overflowed.*)$/.exec(line);
    if (ld) out.push({ line: 0, col: 0, message: ld[1]! });
  }
  return out;
}

const available = () => Object.values(LIBRARY_HEADERS).join(', ');

/** Plain-language versions of the GCC errors students hit most. */
export function friendlyMessage(message: string): string {
  const rules: [RegExp, (m: RegExpExecArray) => string][] = [
    [/^'(\w+)' was not declared in this scope/, (m) => `I don't know what "${m[1]}" is. Check the spelling, or make it before you use it.`],
    [/^expected ';' before/, () => 'A semicolon ; is missing at the end of a line.'],
    [/^expected '\}' at end of input/, () => 'A closing } is missing.'],
    [/^expected '\)' before/, () => 'A closing ) is missing.'],
    [/^expected primary-expression before/, () => 'Something is missing here, like a number or a name.'],
    [/^undefined reference to `(\w+)/, (m) => `"${m[1]}" is used but never made. Make a function called ${m[1]}.`],
    [/^(\w+)\.h: No such file or directory/, (m) => `The "${m[1]}" library is not available in BlockDuino. You can use: ${available()}.`],
    [/^redefinition of '(.+?)'/, (m) => `"${m[1]}" is made twice. Give one of them a different name.`],
    [/^'(\w+)' does not name a type/, (m) => `"${m[1]}" is not a type of variable here. Check the spelling.`],
  ];
  for (const [re, say] of rules) {
    const m = re.exec(message);
    if (m) return say(m);
  }
  return message;
}

/** Number of program bytes in an Intel HEX file (data records only). */
export function countHexDataBytes(hex: string): number {
  let total = 0;
  for (const line of hex.split(/\r?\n/)) {
    if (!line) continue;
    if (line[0] !== ':' || line.length < 11) throw new Error(`Bad Intel HEX line: ${line}`);
    if (line.slice(7, 9) === '00') total += parseInt(line.slice(1, 3), 16);
  }
  return total;
}

/** Global symbols an ELF object defines and needs (weak references pull nothing in). */
export function elfSymbols(elf: Uint8Array): { defines: Set<string>; needs: Set<string> } {
  const dv = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  if (dv.getUint32(0) !== 0x7f454c46) throw new Error('Not an ELF file');
  const shoff = dv.getUint32(0x20, true);
  const shentsize = dv.getUint16(0x2e, true);
  const shnum = dv.getUint16(0x30, true);
  const sh = (i: number) => {
    const h = shoff + i * shentsize;
    return { type: dv.getUint32(h + 4, true), offset: dv.getUint32(h + 16, true), size: dv.getUint32(h + 20, true), link: dv.getUint32(h + 24, true) };
  };
  const defines = new Set<string>();
  const needs = new Set<string>();
  for (let i = 0; i < shnum; i++) {
    const symtab = sh(i);
    if (symtab.type !== 2 /* SHT_SYMTAB */) continue;
    const strtab = sh(symtab.link).offset;
    for (let s = symtab.offset; s + 16 <= symtab.offset + symtab.size; s += 16) {
      const bind = elf[s + 12]! >> 4; // 0 local, 1 global, 2 weak
      if (bind === 0) continue;
      let name = '';
      for (let c = strtab + dv.getUint32(s, true); elf[c] !== 0; c++) name += String.fromCharCode(elf[c]!);
      if (!name) continue;
      const shndx = dv.getUint16(s + 14, true);
      if (shndx !== 0) defines.add(name);
      else if (bind === 1) needs.add(name);
    }
  }
  for (const d of defines) needs.delete(d);
  return { defines, needs };
}

/**
 * Pick the objects an archive link would pull in: starting from `roots`,
 * add any candidate that defines a symbol still needed, until nothing changes.
 * This keeps Blink as small as in the Arduino IDE (no Serial unless used).
 */
export function selectObjects(roots: Uint8Array[], candidates: [path: string, bytes: Uint8Array][]): string[] {
  const parsed = candidates.map(([path, bytes]) => ({ path, ...elfSymbols(bytes) }));
  const defined = new Set<string>();
  const needed = new Set<string>();
  const add = (s: { defines: Set<string>; needs: Set<string> }) => {
    for (const d of s.defines) {
      defined.add(d);
      needed.delete(d);
    }
    for (const n of s.needs) if (!defined.has(n)) needed.add(n);
  };
  roots.forEach((r) => add(elfSymbols(r)));
  const chosen = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const c of parsed) {
      if (chosen.has(c.path) || ![...c.defines].some((d) => needed.has(d))) continue;
      chosen.add(c.path);
      add(c);
      changed = true;
    }
  }
  return candidates.map(([p]) => p).filter((p) => chosen.has(p));
}

/** Flash and RAM use, read from the linked ELF's section headers. */
export function elfMemoryUse(elf: Uint8Array): { flashBytes: number; ramBytes: number } {
  const dv = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  if (dv.getUint32(0) !== 0x7f454c46) throw new Error('Not an ELF file');
  const shoff = dv.getUint32(0x20, true);
  const shentsize = dv.getUint16(0x2e, true);
  const shnum = dv.getUint16(0x30, true);
  const shstrndx = dv.getUint16(0x32, true);
  const header = (i: number) => {
    const h = shoff + i * shentsize;
    return { name: dv.getUint32(h, true), offset: dv.getUint32(h + 16, true), size: dv.getUint32(h + 20, true) };
  };
  const strtab = header(shstrndx).offset;
  const nameAt = (off: number) => {
    let s = '';
    for (let i = strtab + off; elf[i] !== 0 && i < elf.length; i++) s += String.fromCharCode(elf[i]!);
    return s;
  };
  const sizes: Record<string, number> = {};
  for (let i = 0; i < shnum; i++) {
    const h = header(i);
    const name = nameAt(h.name);
    sizes[name] = (sizes[name] ?? 0) + h.size;
  }
  const s = (n: string) => sizes[n] ?? 0;
  return { flashBytes: s('.text') + s('.data'), ramBytes: s('.data') + s('.bss') + s('.noinit') };
}
