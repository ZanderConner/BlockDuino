import { describe, expect, it, vi } from 'vitest';
import { createSerialConnection, type ConnectionStatus } from '../../src/serial/connection';

/** A Web Serial port double: push bytes with `emit`, break it with `unplug`. */
class TestPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  written: string[] = [];
  opens: number[] = [];
  closes = 0;
  async open({ baudRate }: { baudRate: number }) {
    if (this.readable) throw new Error('already open');
    this.opens.push(baudRate);
    this.readable = new ReadableStream({ start: (c) => void (this.ctrl = c) });
    this.writable = new WritableStream({ write: (c) => void this.written.push(new TextDecoder().decode(c)) });
  }
  async close() {
    this.closes++;
    this.readable = null;
    this.writable = null;
  }
  emit(s: string) {
    this.ctrl!.enqueue(new TextEncoder().encode(s));
  }
  unplug() {
    this.ctrl!.error(new Error('The device has been lost.'));
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5));

function setup() {
  const data: string[] = [];
  const statuses: ConnectionStatus[] = [];
  const conn = createSerialConnection({
    onData: (b) => data.push(new TextDecoder().decode(b)),
    onStatus: (s) => statuses.push(s),
  });
  return { conn, data, statuses, port: new TestPort() };
}

describe('serial connection', () => {
  it('opens the port at the sketch baud rate and passes data through', async () => {
    const { conn, data, statuses, port } = setup();
    await conn.attach(port as unknown as SerialPort, 9600);
    port.emit('Hello\n');
    await tick();
    expect(port.opens).toEqual([9600]);
    expect(data.join('')).toBe('Hello\n');
    expect(statuses.at(-1)).toBe('connected');
  });

  it('sends a line of text to the board', async () => {
    const { conn, port } = setup();
    await conn.attach(port as unknown as SerialPort, 9600);
    await conn.send('on');
    expect(port.written).toEqual(['on\n']);
  });

  it('releases the port (so the flasher can use it) and reattaches afterwards', async () => {
    const { conn, statuses, port } = setup();
    await conn.attach(port as unknown as SerialPort, 9600);
    await conn.release();
    expect(port.closes).toBe(1);
    expect(port.readable).toBeNull();
    expect(statuses.at(-1)).toBe('disconnected');
    await conn.attach(port as unknown as SerialPort, 115200);
    expect(port.opens).toEqual([9600, 115200]);
  });

  it('reports a lost board and reconnects when it is plugged back in', async () => {
    const { conn, statuses, port } = setup();
    await conn.attach(port as unknown as SerialPort, 9600);
    port.unplug();
    await tick();
    expect(statuses.at(-1)).toBe('lost');
    await port.close(); // the browser closes a lost port
    await conn.reconnected(port as unknown as SerialPort);
    expect(port.opens).toEqual([9600, 9600]);
    expect(statuses.at(-1)).toBe('connected');
  });

  it('ignores a reconnect for a different port', async () => {
    const { conn, port } = setup();
    await conn.attach(port as unknown as SerialPort, 9600);
    const other = new TestPort();
    await conn.reconnected(other as unknown as SerialPort);
    expect(other.opens).toEqual([]);
  });

  it('changes baud rate by reopening', async () => {
    const { conn, port } = setup();
    await conn.attach(port as unknown as SerialPort, 9600);
    await conn.setBaud(115200);
    expect(port.opens).toEqual([9600, 115200]);
    expect(conn.baud).toBe(115200);
  });

  it('reports a port that is busy (e.g. open in another tab)', async () => {
    const { conn, statuses } = setup();
    const busy = { open: vi.fn(async () => Promise.reject(new DOMException('Failed to open serial port.', 'NetworkError'))) };
    await conn.attach(busy as unknown as SerialPort, 9600);
    expect(statuses.at(-1)).toBe('busy');
  });
});
