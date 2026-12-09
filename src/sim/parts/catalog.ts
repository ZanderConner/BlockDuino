// The v1 parts (ARCHITECTURE.md "Parts for v1"): which wokwi element draws
// each one, its pins, and what a student can do with it.

export type PartType =
  | 'led' | 'rgb-led' | 'pushbutton' | 'potentiometer' | 'photoresistor'
  | 'servo' | 'buzzer' | 'ultrasonic' | '7segment' | 'resistor';

export type PinDef = { name: string; label: string };

export type PartDef = {
  type: PartType;
  /** Name shown to students. */
  label: string;
  /** Custom element that draws it (@wokwi/elements). */
  tag: string;
  pins: PinDef[];
  defaults: Record<string, string | number | boolean>;
  /** What the student controls while the simulation runs. */
  input?: { label: string; min: number; max: number; step: number; initial: number; unit?: string };
};

export const PARTS: Record<PartType, PartDef> = {
  led: {
    type: 'led', label: 'LED', tag: 'wokwi-led',
    pins: [{ name: 'A', label: 'long leg (+)' }, { name: 'C', label: 'short leg (−)' }],
    defaults: { color: 'red' },
  },
  'rgb-led': {
    type: 'rgb-led', label: 'RGB LED', tag: 'wokwi-rgb-led',
    pins: [{ name: 'R', label: 'red' }, { name: 'COM', label: 'common (−)' }, { name: 'G', label: 'green' }, { name: 'B', label: 'blue' }],
    defaults: { common: 'cathode' },
  },
  pushbutton: {
    type: 'pushbutton', label: 'Pushbutton', tag: 'wokwi-pushbutton',
    pins: [{ name: '1.l', label: 'leg 1' }, { name: '2.l', label: 'leg 2' }, { name: '1.r', label: 'leg 1 (other side)' }, { name: '2.r', label: 'leg 2 (other side)' }],
    defaults: { color: 'red' },
    input: { label: 'pressed', min: 0, max: 1, step: 1, initial: 0 },
  },
  potentiometer: {
    type: 'potentiometer', label: 'Potentiometer', tag: 'wokwi-potentiometer',
    pins: [{ name: 'GND', label: 'GND' }, { name: 'SIG', label: 'middle (signal)' }, { name: 'VCC', label: '5V' }],
    defaults: {},
    input: { label: 'knob', min: 0, max: 1023, step: 1, initial: 512 },
  },
  photoresistor: {
    type: 'photoresistor', label: 'Light sensor', tag: 'wokwi-photoresistor-sensor',
    pins: [{ name: 'VCC', label: 'VCC (5V)' }, { name: 'GND', label: 'GND' }, { name: 'DO', label: 'DO (digital)' }, { name: 'AO', label: 'AO (analog)' }],
    defaults: {},
    input: { label: 'light', min: 0, max: 100, step: 1, initial: 50, unit: '%' },
  },
  servo: {
    type: 'servo', label: 'Servo', tag: 'wokwi-servo',
    pins: [{ name: 'GND', label: 'brown (GND)' }, { name: 'V+', label: 'red (5V)' }, { name: 'PWM', label: 'orange (signal)' }],
    defaults: {},
  },
  buzzer: {
    type: 'buzzer', label: 'Buzzer', tag: 'wokwi-buzzer',
    pins: [{ name: '1', label: '− leg' }, { name: '2', label: '+ leg' }],
    defaults: {},
  },
  ultrasonic: {
    type: 'ultrasonic', label: 'Distance sensor', tag: 'wokwi-hc-sr04',
    pins: [{ name: 'VCC', label: 'VCC (5V)' }, { name: 'TRIG', label: 'TRIG' }, { name: 'ECHO', label: 'ECHO' }, { name: 'GND', label: 'GND' }],
    defaults: {},
    input: { label: 'distance', min: 2, max: 400, step: 1, initial: 100, unit: 'cm' },
  },
  '7segment': {
    type: '7segment', label: '7-segment display', tag: 'wokwi-7segment',
    pins: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'].map((s) => ({ name: s, label: `segment ${s}` })).concat([{ name: 'COM', label: 'common (−)' }]),
    defaults: { common: 'cathode', color: 'red' },
  },
  resistor: {
    type: 'resistor', label: 'Resistor', tag: 'wokwi-resistor',
    pins: [{ name: '1', label: 'leg 1' }, { name: '2', label: 'leg 2' }],
    defaults: { value: 220 },
  },
};

/** Uno header pins students can wire to, in board order. */
export const UNO_PINS: string[] = [
  ...Array.from({ length: 14 }, (_, i) => String(i)),
  'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'GND', '5V', '3.3V',
];

/** Arduino pin number (0-19) of an Uno header name, or undefined for power pins. */
export function unoPinNumber(name: string): number | undefined {
  if (/^\d+$/.test(name)) return Number(name);
  const a = /^A([0-5])$/.exec(name);
  return a ? 14 + Number(a[1]) : undefined;
}

/** Fold the element's duplicate header names (GND.1, A4.2, …) into one. */
export function canonicalUnoPin(name: string): string {
  if (name.startsWith('GND')) return 'GND';
  const dup = /^(A[45])\.2$/.exec(name);
  return dup ? dup[1]! : name;
}
