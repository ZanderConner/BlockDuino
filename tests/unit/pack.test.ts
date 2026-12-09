import { describe, expect, it } from 'vitest';
import { unpack } from '../../src/compile/pack';

function pack(entries: [string, string][]): Uint8Array {
  const enc = new TextEncoder();
  const index = enc.encode(JSON.stringify(entries.map(([p, s]) => [p, enc.encode(s).byteLength])));
  const body = entries.map(([, s]) => enc.encode(s));
  const out = new Uint8Array(4 + index.byteLength + body.reduce((n, b) => n + b.byteLength, 0));
  new DataView(out.buffer).setUint32(0, index.byteLength, true);
  out.set(index, 4);
  let at = 4 + index.byteLength;
  for (const b of body) {
    out.set(b, at);
    at += b.byteLength;
  }
  return out;
}

describe('unpack', () => {
  it('splits a pack back into files', () => {
    const files = unpack(pack([['/a/x.h', '#define X 1\n'], ['/b/empty.h', ''], ['/c/ü.h', 'ü']]));
    expect([...files.keys()]).toEqual(['/a/x.h', '/b/empty.h', '/c/ü.h']);
    expect(new TextDecoder().decode(files.get('/a/x.h'))).toBe('#define X 1\n');
    expect(files.get('/b/empty.h')!.byteLength).toBe(0);
    expect(new TextDecoder().decode(files.get('/c/ü.h'))).toBe('ü');
  });

  it('rejects a truncated pack', () => {
    const p = pack([['/a.h', 'abcdef']]);
    expect(() => unpack(p.slice(0, p.length - 2))).toThrow(/truncated/);
  });
});
