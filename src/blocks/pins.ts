// Uno R3 pin names, as they appear in C++ and in block dropdowns.

export const DIGITAL_PINS: readonly string[] = [
  'LED_BUILTIN',
  ...Array.from({ length: 14 }, (_, i) => String(i)),
  'A0', 'A1', 'A2', 'A3', 'A4', 'A5',
];

/** Pins with hardware PWM on the ATmega328P (marked ~ on the board). */
export const PWM_PINS: readonly string[] = ['3', '5', '6', '9', '10', '11'];

export const ANALOG_PINS: readonly string[] = ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'];

export const LEVELS: readonly string[] = ['HIGH', 'LOW'];

export const PIN_MODES: readonly string[] = ['OUTPUT', 'INPUT', 'INPUT_PULLUP'];

export const BAUD_RATES: readonly string[] = ['9600', '19200', '38400', '57600', '115200'];

export const dropdown = (values: readonly string[], label: (v: string) => string = (v) => v) =>
  values.map((v) => [label(v), v] as [string, string]);

export const pinLabel = (p: string) => (p === 'LED_BUILTIN' ? 'built-in LED' : p);
