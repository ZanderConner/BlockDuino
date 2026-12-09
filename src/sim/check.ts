// Circuit check (ARCHITECTURE.md "teaching feature"): spot the wiring mistakes
// students make on real breadboards and explain them in plain words. It never
// blocks a run.

import { PARTS, unoPinNumber, type PartType } from './parts/catalog';
import type { Circuit } from './sim';
import { Netlist } from './solve';

export type CircuitWarning = { message: string; parts: string[] };

const PIN_FUNCS = /\b(?:pinMode|digitalWrite|digitalRead|analogWrite|analogRead|tone|noTone|pulseIn|attach)\s*\(\s*([A-Za-z_]\w*|\d+)/g;

/** Arduino pin numbers (0-19) a sketch touches, through literals or simple constants. */
export function pinsUsedInCode(source: string): Set<number> {
  const constants = new Map<string, string>();
  for (const m of source.matchAll(/(?:\b(?:const\s+)?(?:int|byte|uint8_t|short|long)\s+([A-Za-z_]\w*)\s*=\s*(A[0-5]|\d+)\s*;)|(?:#define\s+([A-Za-z_]\w*)\s+(A[0-5]|\d+)\b)/g)) {
    constants.set((m[1] ?? m[3])!, (m[2] ?? m[4])!);
  }
  const used = new Set<number>();
  for (const m of source.matchAll(PIN_FUNCS)) {
    const word = constants.get(m[1]!) ?? m[1]!;
    const pin = unoPinNumber(word);
    if (pin !== undefined && pin < 20) used.add(pin);
  }
  return used;
}

const pinName = (n: number) => (n >= 14 ? `A${n - 14}` : String(n));

export function checkCircuit(circuit: Circuit, source: string): CircuitWarning[] {
  const warnings: CircuitWarning[] = [];
  const net = new Netlist(circuit, () => false);
  const unoPins = (n: string) =>
    net.members(n).filter((m) => m.startsWith('uno:')).map((m) => m.slice(4));
  const label = (id: string) => {
    const p = circuit.parts.find((x) => x.id === id);
    return `${PARTS[p?.type as PartType]?.label ?? 'Part'} ${id}`;
  };

  // Shorts between rails.
  const gnd = net.find('uno:GND');
  if (net.find('uno:5V') === gnd || net.find('uno:3.3V') === gnd) {
    warnings.push({ message: '5V is wired straight to GND. On a real board this is a short circuit: unplug it and remove that wire.', parts: [] });
  }

  // Pins straight to a rail, and pins wired to each other.
  const seen = new Set<string>();
  for (let pin = 0; pin < 20; pin++) {
    const n = net.find(`uno:${pinName(pin)}`);
    if (seen.has(n)) continue;
    seen.add(n);
    const members = unoPins(n);
    const rail = members.find((m) => m === 'GND' || m === '5V' || m === '3.3V');
    const pinsHere = members.map((m) => unoPinNumber(m)).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
    if (rail && pinsHere.length) {
      const bad = rail === 'GND' ? 'HIGH' : 'LOW';
      for (const p of pinsHere) {
        warnings.push({
          message: `Pin ${pinName(p)} is wired straight to ${rail}. If your program sets it ${bad}, that is a short circuit and can damage a real board.`,
          parts: [],
        });
      }
    } else if (pinsHere.length > 1) {
      const names = pinsHere.map(pinName);
      const list = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
      warnings.push({ message: `Pins ${list} are wired together. If one is HIGH and the other LOW they fight, which can damage a real board.`, parts: [] });
    }
  }

  // Parts: LEDs with no resistor, legs left unconnected.
  const isStrong = (n: string) => net.members(n).some((m) => m.startsWith('uno:'));
  for (const p of circuit.parts) {
    const def = PARTS[p.type as PartType];
    if (!def) continue;
    const legs = [...new Set(def.pins.map((x) => net.find(`${p.id}:${x.name}`)))];
    const connected = (n: string) => net.members(n).length > 1;

    if (p.type === 'led' || p.type === 'rgb-led') {
      const common = p.type === 'led' ? 'C' : 'COM';
      const sides = p.type === 'led' ? ['A'] : ['R', 'G', 'B'];
      const c = net.find(`${p.id}:${common}`);
      const direct = sides.some((s) => isStrong(net.find(`${p.id}:${s}`)) && isStrong(c));
      if (direct) {
        warnings.push({
          message: `${label(p.id)} has no resistor. On a real board too much current would flow and burn it out. Add a 220 Ω resistor in line with it.`,
          parts: [p.id],
        });
        continue;
      }
    }

    const wired = legs.filter(connected);
    if (wired.length > 0 && wired.length < legs.length && (p.type === 'led' || p.type === 'resistor' || p.type === 'buzzer')) {
      warnings.push({ message: `${label(p.id)} has a leg that is not connected, so no current can flow through it.`, parts: [p.id] });
    }
  }

  // Pins the program uses that nothing is wired to (only once a circuit exists).
  if (circuit.parts.length) {
    for (const pin of [...pinsUsedInCode(source)].sort((a, b) => a - b)) {
      if (pin === 13 || pin <= 1) continue; // on-board LED; serial pins
      const n = net.find(`uno:${pinName(pin)}`);
      if (net.members(n).length <= 1) warnings.push({ message: `Your program uses pin ${pinName(pin)}, but nothing is wired to it.`, parts: [] });
    }
  }

  return warnings;
}
