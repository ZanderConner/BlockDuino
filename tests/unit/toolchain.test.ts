import { describe, expect, it } from 'vitest';
import {
  FLASH_BUDGET, countHexDataBytes, elfMemoryUse, friendlyMessage, parseDiagnostics, wrapSource,
} from '../../src/compile/toolchain';

describe('wrapSource', () => {
  it('adds Arduino.h and keeps the user line numbers', () => {
    const out = wrapSource('void setup() {}\nvoid loop() {}\n');
    expect(out.split('\n').slice(0, 2)).toEqual(['#include <Arduino.h>', '#line 1 "sketch.ino"']);
    expect(out).toContain('void setup() {}\nvoid loop() {}\n');
  });
});

describe('parseDiagnostics', () => {
  const stderr = [
    "[cc1plus] sketch.ino: In function 'void loop()':",
    "[cc1plus] sketch.ino:7:3: error: 'digitalWrit' was not declared in this scope",
    '[cc1plus] sketch.ino:9:1: error: expected \';\' before \'}\' token',
    '[cc1plus] sketch.ino:3:7: warning: unused variable \'x\' [-Wunused-variable]',
    '[cc1plus] /arduino/core/Arduino.h:100:2: note: declared here',
  ];

  it('returns errors with user line and column, skipping warnings and notes', () => {
    expect(parseDiagnostics(stderr)).toEqual([
      { line: 7, col: 3, message: "'digitalWrit' was not declared in this scope" },
      { line: 9, col: 1, message: "expected ';' before '}' token" },
    ]);
  });

  it('reports linker errors at line 0', () => {
    expect(parseDiagnostics(["[avr-ld] sketch.o: in function `loop':", "[avr-ld] sketch.cpp:(.text.loop+0x2): undefined reference to `blinkTimes(int)'"])).toEqual([
      { line: 0, col: 0, message: "undefined reference to `blinkTimes(int)'" },
    ]);
  });
});

describe('friendlyMessage', () => {
  it('rewrites common GCC errors in plain words', () => {
    expect(friendlyMessage("'digitalWrit' was not declared in this scope")).toMatch(/I don't know what "digitalWrit" is/);
    expect(friendlyMessage("expected ';' before '}' token")).toMatch(/semicolon/);
    expect(friendlyMessage("expected '}' at end of input")).toMatch(/closing \}/);
    expect(friendlyMessage("undefined reference to `blinkTimes(int)'")).toMatch(/"blinkTimes" is used but never made/);
    expect(friendlyMessage('Adafruit_NeoPixel.h: No such file or directory')).toMatch(/"Adafruit_NeoPixel" library is not available.*Servo, Wire/);
  });

  it('keeps messages it does not know', () => {
    expect(friendlyMessage('something odd')).toBe('something odd');
  });
});

describe('countHexDataBytes', () => {
  it('counts data bytes in type-00 records only', () => {
    const hex = ':100000000C9434000C9446000C9446000C9446006A\n:02001000FFFFF0\n:00000001FF\n';
    expect(countHexDataBytes(hex)).toBe(18);
  });
});

describe('elfMemoryUse', () => {
  it('sums .text+.data for flash and .data+.bss+.noinit for RAM', () => {
    const elf = makeElf([
      ['', 0], ['.text', 924], ['.data', 10], ['.bss', 9], ['.noinit', 2], ['.comment', 50],
    ]);
    expect(elfMemoryUse(elf)).toEqual({ flashBytes: 934, ramBytes: 21 });
  });
});

it('the flash budget is 32 KB minus the 512-byte bootloader', () => {
  expect(FLASH_BUDGET).toBe(32256);
});

/** A minimal little-endian ELF32 with only section headers + a name table. */
function makeElf(sections: [string, number][]): Uint8Array {
  const names = ['', ...sections.map(([n]) => n), '.shstrtab'];
  let strtab = '';
  const nameOffsets = names.map((n) => {
    const at = strtab.length;
    strtab += n + '\0';
    return at;
  });
  const all: [string, number, number][] = [...sections.map(([n, s], i) => [n, s, nameOffsets[i + 1]!] as [string, number, number]), ['.shstrtab', strtab.length, nameOffsets.at(-1)!]];
  const shoff = 52;
  const strOff = shoff + all.length * 40;
  const buf = new Uint8Array(strOff + strtab.length);
  const dv = new DataView(buf.buffer);
  buf.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
  dv.setUint32(0x20, shoff, true);
  dv.setUint16(0x2e, 40, true);
  dv.setUint16(0x30, all.length, true);
  dv.setUint16(0x32, all.length - 1, true);
  all.forEach(([, size, nameOff], i) => {
    const h = shoff + i * 40;
    dv.setUint32(h, nameOff, true);
    dv.setUint32(h + 16, i === all.length - 1 ? strOff : 0, true);
    dv.setUint32(h + 20, size, true);
  });
  for (let i = 0; i < strtab.length; i++) buf[strOff + i] = strtab.charCodeAt(i);
  return buf;
}
