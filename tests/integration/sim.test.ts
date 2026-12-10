// The simulator runs the same .hex the board gets. These tests compile real
// sketches with the WebAssembly toolchain and run them on avr8js.
import { beforeAll, describe, expect, it } from 'vitest';
import type { ToolchainEnv } from '../../src/compile/build';
import { UnoMachine } from '../../src/sim/uno';
import { compileOrThrow, nodeToolchain } from './toolchain-env';

let env: ToolchainEnv;
beforeAll(() => {
  env = nodeToolchain();
}, 300_000);

const ms = (n: number) => n * 16_000; // CPU cycles at 16 MHz

describe('UnoMachine (avr8js running compiled sketches)', { timeout: 120_000 }, () => {
  it('blinks the built-in LED with the timing in the code', async () => {
    const { hex } = await compileOrThrow(
      env,
      'void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() { digitalWrite(LED_BUILTIN, HIGH); delay(100); digitalWrite(LED_BUILTIN, LOW); delay(100); }\n',
    );
    const uno = new UnoMachine(hex);
    const changes: [number, boolean][] = [];
    uno.onPinChange((pin, high) => {
      if (pin === 13) changes.push([uno.millis, high]);
    });
    uno.run(ms(450));
    const rising = changes.filter(([, h]) => h).map(([t]) => t);
    expect(rising.length).toBeGreaterThanOrEqual(2);
    // delay(100) + delay(100) = one rising edge every 200 ms
    expect(rising[1]! - rising[0]!).toBeGreaterThan(195);
    expect(rising[1]! - rising[0]!).toBeLessThan(205);
  });

  it('sends Serial.println output to the serial monitor', async () => {
    const { hex } = await compileOrThrow(env, 'void setup() { Serial.begin(9600); Serial.println("hi"); }\nvoid loop() {}\n');
    const uno = new UnoMachine(hex);
    let out = '';
    uno.onSerial((b) => (out += String.fromCharCode(b)));
    uno.run(ms(20));
    expect(out).toBe('hi\r\n');
  });

  it('reads a pressed button (INPUT_PULLUP pulled low)', async () => {
    const { hex } = await compileOrThrow(
      env,
      'void setup() { pinMode(2, INPUT_PULLUP); pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, digitalRead(2) == LOW); }\n',
    );
    const uno = new UnoMachine(hex);
    uno.run(ms(5));
    expect(uno.pinMode(2)).toBe('input-pullup');
    expect(uno.isHigh(13)).toBe(false);
    uno.setInput(2, false); // pressed: shorted to GND
    uno.run(ms(5));
    expect(uno.isHigh(13)).toBe(true);
  });

  it('reads a voltage on an analog pin', async () => {
    const { hex } = await compileOrThrow(env, 'void setup() { Serial.begin(9600); }\nvoid loop() { Serial.println(analogRead(A0)); delay(10); }\n');
    const uno = new UnoMachine(hex);
    let out = '';
    uno.onSerial((b) => (out += String.fromCharCode(b)));
    uno.setAnalog(0, 2.5);
    uno.run(ms(30));
    const first = Number(out.split('\r\n')[0]);
    expect(first).toBeGreaterThanOrEqual(510);
    expect(first).toBeLessThanOrEqual(513);
  });

  it('receives bytes the student types into the monitor', async () => {
    const { hex } = await compileOrThrow(
      env,
      'void setup() { Serial.begin(9600); }\nvoid loop() { if (Serial.available() > 0) { Serial.write(Serial.read() + 1); } }\n',
    );
    const uno = new UnoMachine(hex);
    let out = '';
    uno.onSerial((b) => (out += String.fromCharCode(b)));
    uno.run(ms(5));
    uno.serialInput(new TextEncoder().encode('abc'));
    uno.run(ms(20));
    expect(out).toBe('bcd');
  });

  it('measures PWM duty from analogWrite', async () => {
    const { hex } = await compileOrThrow(env, 'void setup() { pinMode(9, OUTPUT); analogWrite(9, 64); }\nvoid loop() {}\n');
    const uno = new UnoMachine(hex);
    uno.run(ms(50));
    const duty = uno.duty(9, ms(20));
    expect(duty).toBeGreaterThan(0.22);
    expect(duty).toBeLessThan(0.28);
  });

  it('measures the tone() frequency (for the buzzer)', async () => {
    const { hex } = await compileOrThrow(env, 'void setup() { tone(8, 440); }\nvoid loop() {}\n');
    const uno = new UnoMachine(hex);
    uno.run(ms(100));
    expect(uno.frequency(8, ms(50))).toBeGreaterThan(430);
    expect(uno.frequency(8, ms(50))).toBeLessThan(450);
  });

  it('answers an HC-SR04 trigger with an echo as long as the distance', async () => {
    const { hex } = await compileOrThrow(
      env,
      [
        'void setup() { Serial.begin(9600); pinMode(9, OUTPUT); pinMode(10, INPUT); }',
        'void loop() {',
        '  digitalWrite(9, LOW); delayMicroseconds(2);',
        '  digitalWrite(9, HIGH); delayMicroseconds(10); digitalWrite(9, LOW);',
        '  long us = pulseIn(10, HIGH);',
        '  Serial.println(us / 58);',
        '  delay(50);',
        '}',
      ].join('\n'),
    );
    const uno = new UnoMachine(hex);
    let distance = 42;
    uno.setUltrasonic([{ trig: 9, echo: 10, cm: () => distance }]);
    let out = '';
    uno.onSerial((b) => (out += String.fromCharCode(b)));
    uno.run(ms(60));
    distance = 150;
    uno.run(ms(120));
    const readings = out.trim().split(/\r\n/).map(Number);
    expect(readings[0]).toBeGreaterThanOrEqual(41);
    expect(readings[0]).toBeLessThanOrEqual(43);
    expect(readings.at(-1)).toBeGreaterThanOrEqual(149);
    expect(readings.at(-1)).toBeLessThanOrEqual(151);
  });
});
