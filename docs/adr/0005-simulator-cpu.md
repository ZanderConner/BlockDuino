# ADR-0005: Simulator CPU and how it reaches the UI

Status: accepted (build step 7, part a: CPU)

## Decision

1. **`UnoMachine`** (`src/sim/uno.ts`) wraps avr8js: ATmega328P core,
   timers 0-2, ports B/C/D, USART0 and ADC at 16 MHz, addressed with Arduino
   pin numbers (A0-A5 = 14-19). It has no DOM, so integration tests compile
   real sketches with the WebAssembly toolchain and run them on it (blink
   timing within 5 ms, Serial in/out, INPUT_PULLUP, analogRead, PWM duty).
   This is the check that the simulator runs the *same .hex* as the board.
2. **Unconnected pins follow their pull-up.** avr8js reads an undriven input
   as LOW; a real Uno with `INPUT_PULLUP` reads HIGH. `setInput(pin, null)`
   means "nothing connected" and the pin tracks its pull-up.
3. **Worker time slicing** (`cpu.worker.ts`): run as many cycles as real time
   has passed (capped per 10 ms slice), report pins, PWM duty (20 ms window)
   and serial bytes ~30 times a second. Speed is smoothed over recent
   reports; the UI mentions it only when below 90 %.
4. **Serial pane source.** Run releases the board's port and the serial
   monitor shows the simulated USART ("Showing the simulator"); typing goes
   to the simulated sketch. Download or Connect stops the simulator.
5. **The virtual Uno** is `@wokwi/elements`' `<wokwi-arduino-uno>` (only that
   element is imported), zoomed to fit because the elements are drawn in mm.

## Next (7b, 7c)

Parts, wiring and `setInput(partId, value)` through the circuit netlist, then
the kid-friendly circuit check.
