import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, parseIntelHex } from '../../src/flash/intel-hex';

/** Build one Intel HEX record with a correct checksum. */
function rec(type: number, address: number, data: number[]): string {
  const bytes = [data.length, (address >> 8) & 0xff, address & 0xff, type, ...data];
  const sum = (0x100 - (bytes.reduce((a, b) => a + b, 0) & 0xff)) & 0xff;
  return ':' + [...bytes, sum].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}
const EOF = ':00000001FF';

describe('parseIntelHex', () => {
  it('reads data records into a flat image padded to a full page with 0xFF', () => {
    const hex = [rec(0, 0, [1, 2, 3, 4]), rec(0, 4, [5, 6]), EOF].join('\r\n');
    const img = parseIntelHex(hex);
    expect(img.size).toBe(6);
    expect(img.data.length).toBe(PAGE_SIZE);
    expect([...img.data.subarray(0, 7)]).toEqual([1, 2, 3, 4, 5, 6, 0xff]);
    expect(img.data[PAGE_SIZE - 1]).toBe(0xff);
  });

  it('pads gaps between records with 0xFF', () => {
    const img = parseIntelHex([rec(0, 0, [0xaa]), rec(0, 130, [0xbb]), EOF].join('\n'));
    expect(img.size).toBe(131);
    expect(img.data.length).toBe(2 * PAGE_SIZE);
    expect(img.data[1]).toBe(0xff);
    expect(img.data[130]).toBe(0xbb);
  });

  it('applies extended segment (02) and linear (04) address records', () => {
    const seg = parseIntelHex([rec(2, 0, [0x00, 0x10]), rec(0, 0, [7]), EOF].join('\n'));
    expect(seg.data[0x100]).toBe(7);
    const lin = parseIntelHex([rec(4, 0, [0x00, 0x00]), rec(0, 0x20, [9]), EOF].join('\n'));
    expect(lin.data[0x20]).toBe(9);
  });

  it('stops at the end-of-file record', () => {
    const img = parseIntelHex([rec(0, 0, [1]), EOF, rec(0, 1, [2])].join('\n'));
    expect(img.size).toBe(1);
  });

  it('rejects a bad checksum', () => {
    const bad = rec(0, 0, [1, 2]).slice(0, -2) + '00';
    expect(() => parseIntelHex(bad + '\n' + EOF)).toThrow(/checksum/i);
  });

  it('rejects lines that are not records', () => {
    expect(() => parseIntelHex('hello\n' + EOF)).toThrow(/line 1/);
  });

  it('rejects a file with no end record', () => {
    expect(() => parseIntelHex(rec(0, 0, [1]))).toThrow(/end/i);
  });
});
