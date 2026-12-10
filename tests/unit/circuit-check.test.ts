import { describe, expect, it } from 'vitest';
import { checkCircuit, pinsUsedInCode } from '../../src/sim/check';
import type { Circuit } from '../../src/sim/sim';

function circuit(parts: [string, string][], wires: [string, string][]): Circuit {
  return {
    version: 1,
    parts: parts.map(([id, type]) => ({ id, type, x: 0, y: 0, props: {} })),
    wires: wires.map(([from, to]) => ({ from, to, color: 'green' })),
  };
}
const messages = (c: Circuit, code = '') => checkCircuit(c, code).map((w) => w.message);

describe('pinsUsedInCode', () => {
  it('finds pin numbers, A0-A5 and simple constants', () => {
    const code = [
      'const int ledPin = 9;',
      'int button = 2;',
      '#define SENSOR A0',
      'void setup() { pinMode(ledPin, OUTPUT); pinMode(button, INPUT_PULLUP); pinMode(4, OUTPUT); }',
      'void loop() { analogWrite(ledPin, analogRead(SENSOR) / 4); digitalWrite(4, digitalRead(button)); analogRead(A3); tone(8, 440); }',
    ].join('\n');
    expect([...pinsUsedInCode(code)].sort((a, b) => a - b)).toEqual([2, 4, 8, 9, 14, 17]);
  });
});

describe('checkCircuit', () => {
  it('is quiet for a correct circuit', () => {
    const c = circuit([['led1', 'led'], ['r1', 'resistor']], [['led1:A', 'uno:9'], ['led1:C', 'r1:1'], ['r1:2', 'uno:GND.1']]);
    expect(messages(c, 'void setup() { pinMode(9, OUTPUT); }')).toEqual([]);
  });

  it('warns about an LED with no resistor', () => {
    const c = circuit([['led1', 'led']], [['led1:A', 'uno:9'], ['led1:C', 'uno:GND.1']]);
    expect(messages(c)).toEqual(['LED led1 has no resistor. On a real board too much current would flow and burn it out. Add a 220 Ω resistor in line with it.']);
    const w = checkCircuit(c, '')[0]!;
    expect(w.parts).toEqual(['led1']);
  });

  it('warns about a pin wired straight to GND or 5V', () => {
    expect(messages(circuit([], [['uno:7', 'uno:GND.2']]))).toEqual([
      'Pin 7 is wired straight to GND. If your program sets it HIGH, that is a short circuit and can damage a real board.',
    ]);
    expect(messages(circuit([], [['uno:A0', 'uno:5V']]))).toEqual([
      'Pin A0 is wired straight to 5V. If your program sets it LOW, that is a short circuit and can damage a real board.',
    ]);
  });

  it('does not count a button as a straight wire', () => {
    const c = circuit([['b1', 'pushbutton']], [['b1:1.l', 'uno:2'], ['b1:2.l', 'uno:GND.1']]);
    expect(messages(c, 'void setup() { pinMode(2, INPUT_PULLUP); }')).toEqual([]);
  });

  it('warns about 5V wired to GND', () => {
    expect(messages(circuit([], [['uno:5V', 'uno:GND.1']]))).toEqual([
      '5V is wired straight to GND. On a real board this is a short circuit: unplug it and remove that wire.',
    ]);
  });

  it('warns about two pins wired together', () => {
    expect(messages(circuit([], [['uno:3', 'uno:5']]))).toEqual([
      'Pins 3 and 5 are wired together. If one is HIGH and the other LOW they fight, which can damage a real board.',
    ]);
  });

  it('warns about a pin the program uses that nothing is wired to', () => {
    const c = circuit([['led1', 'led'], ['r1', 'resistor']], [['led1:A', 'uno:9'], ['led1:C', 'r1:1'], ['r1:2', 'uno:GND.1']]);
    expect(messages(c, 'void setup() { pinMode(9, OUTPUT); pinMode(4, OUTPUT); }')).toEqual([
      'Your program uses pin 4, but nothing is wired to it.',
    ]);
  });

  it('does not nag about pin 13 (the board has its own LED) or an empty circuit', () => {
    const c = circuit([['led1', 'led'], ['r1', 'resistor']], [['led1:A', 'uno:9'], ['led1:C', 'r1:1'], ['r1:2', 'uno:GND.1']]);
    expect(messages(c, 'void setup() { pinMode(13, OUTPUT); pinMode(9, OUTPUT); }')).toEqual([]);
    expect(messages(circuit([], []), 'void setup() { pinMode(4, OUTPUT); }')).toEqual([]);
  });

  it('warns about a part with a leg not connected to anything', () => {
    const c = circuit([['led1', 'led'], ['r1', 'resistor']], [['led1:A', 'uno:9'], ['led1:C', 'r1:1']]);
    expect(messages(c, 'void setup() { pinMode(9, OUTPUT); }')).toEqual([
      'Resistor r1 has a leg that is not connected, so no current can flow through it.',
    ]);
  });
});
