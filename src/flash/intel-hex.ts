// Intel HEX -> flat flash image. Record types 00 (data), 01 (end of file),
// 02 (extended segment address) and 04 (extended linear address) are enough
// for avr-objcopy output.

/** ATmega328P flash page size in bytes. */
export const PAGE_SIZE = 128;

export type FlashImage = {
  /** Bytes from address 0, padded with 0xFF to a whole number of pages. */
  data: Uint8Array;
  /** Highest address written + 1 (the program size). */
  size: number;
};

export function parseIntelHex(hex: string): FlashImage {
  const chunks: { addr: number; bytes: number[] }[] = [];
  let base = 0;
  let size = 0;
  let ended = false;

  const lines = hex.split(/\r?\n/);
  for (let i = 0; i < lines.length && !ended; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (!/^:([0-9A-Fa-f]{2})+$/.test(line) || line.length < 11) throw new Error(`Bad Intel HEX on line ${i + 1}`);
    const bytes: number[] = [];
    for (let j = 1; j < line.length; j += 2) bytes.push(parseInt(line.slice(j, j + 2), 16));
    const [count, hi, lo, type] = bytes as [number, number, number, number];
    if (bytes.length !== count + 5) throw new Error(`Bad Intel HEX record length on line ${i + 1}`);
    if ((bytes.reduce((a, b) => a + b, 0) & 0xff) !== 0) throw new Error(`Bad Intel HEX checksum on line ${i + 1}`);
    const data = bytes.slice(4, 4 + count);
    switch (type) {
      case 0x00: {
        const addr = base + ((hi << 8) | lo);
        chunks.push({ addr, bytes: data });
        size = Math.max(size, addr + count);
        break;
      }
      case 0x01:
        ended = true;
        break;
      case 0x02:
        base = ((data[0]! << 8) | data[1]!) * 16;
        break;
      case 0x04:
        base = ((data[0]! << 8) | data[1]!) * 0x10000;
        break;
      default:
        // 03/05 (start address) do not affect the flash contents.
        break;
    }
  }
  if (!ended) throw new Error('Intel HEX has no end-of-file record');

  const data = new Uint8Array(Math.ceil(size / PAGE_SIZE) * PAGE_SIZE).fill(0xff);
  for (const c of chunks) data.set(c.bytes, c.addr);
  return { data, size };
}
