// A byte-level fake of the Uno's Optiboot bootloader (STK500v1 subset), used
// to test the flasher without hardware. Faults can be switched on per test.

import { ReadTimeout, type Transport } from '../../src/flash/stk500v1';

export type OptibootFaults = {
  /** Ignore this many GET_SYNC commands before answering. */
  ignoreSyncs?: number;
  /** Never answer anything (wrong baud rate, no bootloader). */
  silent?: boolean;
  /** Stop answering ("unplugged") after this many pages have been written. */
  unplugAfterPages?: number;
  /** Flip a bit in this byte address when it is read back. */
  corruptReadAt?: number;
};

export class FakeOptiboot implements Transport {
  readonly flash = new Uint8Array(32 * 1024).fill(0xff);
  readonly log: string[] = [];
  private rx: number[] = []; // bytes the host will read
  private cmd: number[] = []; // bytes received for the current command
  private address = 0; // byte address
  private syncsSeen = 0;
  private pagesWritten = 0;
  private unplugged = false;
  inProgmode = false;
  left = false;

  constructor(private faults: OptibootFaults = {}) {}

  async write(bytes: Uint8Array): Promise<void> {
    if (this.unplugged) throw new Error('The device has been lost.');
    for (const b of bytes) {
      this.cmd.push(b);
      this.tryCommand();
    }
  }

  async read(n: number, _ms: number): Promise<Uint8Array> {
    if (this.unplugged) throw new Error('The device has been lost.');
    if (this.rx.length < n) {
      this.rx = [];
      throw new ReadTimeout();
    }
    return new Uint8Array(this.rx.splice(0, n));
  }

  discard(): void {
    this.rx = [];
  }

  private reply(...bytes: number[]) {
    if (!this.faults.silent) this.rx.push(...bytes);
  }

  /** Parse a complete command once enough bytes have arrived. */
  private tryCommand() {
    const c = this.cmd;
    const op = c[0]!;
    const need: Record<number, number> = { 0x30: 2, 0x50: 2, 0x51: 2, 0x55: 4, 0x74: 5 };
    let len = need[op];
    if (op === 0x64) len = c.length >= 3 ? 5 + ((c[1]! << 8) | c[2]!) : Infinity;
    if (len === undefined) {
      this.cmd = []; // garbage byte: Optiboot would ignore it
      return;
    }
    if (c.length < len) return;
    this.cmd = [];
    if (c[len - 1] !== 0x20) return; // missing CRC_EOP: no reply
    switch (op) {
      case 0x30:
        this.log.push('sync');
        if (this.syncsSeen++ >= (this.faults.ignoreSyncs ?? 0)) this.reply(0x14, 0x10);
        break;
      case 0x50:
        this.inProgmode = true;
        this.reply(0x14, 0x10);
        break;
      case 0x51:
        this.inProgmode = false;
        this.left = true;
        this.reply(0x14, 0x10);
        break;
      case 0x55:
        this.address = (c[1]! | (c[2]! << 8)) * 2; // word address, little-endian
        this.reply(0x14, 0x10);
        break;
      case 0x64: {
        const size = (c[1]! << 8) | c[2]!;
        if (c[3] !== 0x46) return;
        this.flash.set(c.slice(4, 4 + size), this.address);
        this.log.push(`write ${this.address}`);
        this.pagesWritten++;
        this.reply(0x14, 0x10);
        if (this.faults.unplugAfterPages !== undefined && this.pagesWritten >= this.faults.unplugAfterPages) this.unplugged = true;
        break;
      }
      case 0x74: {
        const size = (c[1]! << 8) | c[2]!;
        const data = [...this.flash.subarray(this.address, this.address + size)];
        const bad = this.faults.corruptReadAt;
        if (bad !== undefined && bad >= this.address && bad < this.address + size) data[bad - this.address]! ^= 0x01;
        this.log.push(`read ${this.address}`);
        this.reply(0x14, ...data, 0x10);
        break;
      }
    }
  }
}
