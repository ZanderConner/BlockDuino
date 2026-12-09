// Reads the header pack written by scripts/prepare-compiler.mjs:
//   u32 LE index length | JSON [[path, bytes], ...] | file bytes in index order

export function unpack(pack: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  const indexLength = dv.getUint32(0, true);
  const index = JSON.parse(new TextDecoder().decode(pack.subarray(4, 4 + indexLength))) as [string, number][];
  const files = new Map<string, Uint8Array>();
  let at = 4 + indexLength;
  for (const [path, size] of index) {
    if (at + size > pack.byteLength) throw new Error(`Header pack is truncated at ${path}`);
    files.set(path, pack.subarray(at, at + size));
    at += size;
  }
  return files;
}
