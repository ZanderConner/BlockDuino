# ADR-0006: Parts, wiring and the circuit check

Status: accepted (build step 7, parts b and c)

## Decision

1. **One netlist solver instead of per-part controllers.** ARCHITECTURE.md
   sketches a `PartController` per part (`attach`, `onPinChange`, `tick`).
   We use a single pure function, `solve(circuit, partInputs, pins)` in
   `src/sim/solve.ts`, instead. A resistor between an LED and a pin, or a
   pull-down on a button, means a part's state depends on the whole net, not
   on one pin. Union-find builds the nets; a net is driven by an Uno output,
   a rail or a sensor output, and a resistor passes a level through as a weak
   drive. That is enough for every v1 part, and it is unit-testable
   without a browser. **This conflicts with the architecture's interface**;
   the architecture's goal (parts driven by pin states, not SPICE) is kept.
2. **Timing-critical parts live in the CPU worker.** The HC-SR04 echo must
   be accurate to microseconds for `pulseIn()`, so `UnoMachine` schedules it
   with avr8js clock events. The solver only tells the worker which pins it
   is on. Buzzer pitch is measured from pin edges (`tone()` toggles a pin).
3. **Pins joined inside a part** follow the wokwi convention (same name
   before a dot: button `1.l`/`1.r`, 7-segment `COM.1`/`COM.2`) and are
   folded in `nodeId()`.
4. **The circuit is locked while running.** Editing while running would
   make clicks ambiguous (drag the button, or press it?). Stop unlocks it.
5. **The circuit check** (`src/sim/check.ts`) runs on Run and warns
   without blocking: LED with no resistor, pin straight to GND/5V, 5V to GND,
   pins wired together, a leg left unconnected, a pin the code uses but
   nothing is wired to. Pin 13 (on-board LED) and pins 0/1 are not nagged.
   Pins used in code are found with a regex over the C++ (literals,
   `A0`-`A5`, simple `const int`/`#define` constants).
