// Choosing the board's serial port.

/** USB vendor IDs: Arduino, WCH (CH340 clones), FTDI. Same list as the district policy. */
export const USB_FILTERS: SerialPortFilter[] = [{ usbVendorId: 0x2341 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }];

/**
 * Uno R4 Minima / WiFi (RA4M1, different bootloader), app and bootloader
 * product IDs. Not supported in v1.
 */
const UNO_R4_PRODUCT_IDS = new Set([0x0069, 0x0369, 0x1002, 0x006d]);

type Info = { usbVendorId?: number; usbProductId?: number };

export function isUnoR4(info: Info): boolean {
  return info.usbVendorId === 0x2341 && info.usbProductId !== undefined && UNO_R4_PRODUCT_IDS.has(info.usbProductId);
}

const supported = (info: Info) => USB_FILTERS.some((f) => f.usbVendorId === info.usbVendorId);

/** The one already-allowed board port, if there is exactly one; else ask. */
export function pickGrantedPort<P extends { getInfo(): Info }>(ports: P[]): P | undefined {
  const boards = ports.filter((p) => supported(p.getInfo()));
  return boards.length === 1 ? boards[0] : undefined;
}

export class UnsupportedBoardError extends Error {
  constructor() {
    super('This looks like an Arduino Uno R4. BlockDuino works with the Uno R3 and its clones, not the R4 yet.');
    this.name = 'UnsupportedBoardError';
  }
}

/**
 * The port to flash: a previously allowed board, or the browser's port
 * picker (must run inside a click handler). Returns null if the student
 * closed the picker.
 */
export async function choosePort(serial: Serial, forcePicker = false): Promise<SerialPort | null> {
  let port: SerialPort | undefined = forcePicker ? undefined : pickGrantedPort(await serial.getPorts());
  if (!port) {
    try {
      port = await serial.requestPort({ filters: USB_FILTERS });
    } catch {
      return null; // picker cancelled (NotFoundError)
    }
  }
  if (isUnoR4(port.getInfo())) throw new UnsupportedBoardError();
  return port;
}
