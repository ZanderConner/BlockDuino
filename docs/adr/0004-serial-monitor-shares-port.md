# ADR-0004: Serial monitor and plotter share the flasher's port

Status: accepted (build step 6)

## Context

A Web Serial port can be open in only one place. The monitor wants it open
all the time, the flasher needs it exclusively (and at 115200), and the
acceptance test requires the monitor to reconnect on its own after a flash.

## Decision

1. One `SerialConnection` (`src/serial/connection.ts`) owns the monitor's
   port. Download reuses that port (no second picker), calls
   `release()` before flashing and `attach(port, baud)` afterwards.
2. The monitor's speed is **Auto** by default: the argument of
   `Serial.begin(...)` in the program, else 9600. Students rarely know what a
   baud rate is; a wrong one only produces garbage.
3. Unplugging shows "The board was unplugged…"; `navigator.serial`'s
   `connect` event for the same port reopens it without a click.
4. The plotter reads the Arduino IDE Serial Plotter format (numbers split by
   spaces, tabs or commas, optionally `label:value`), so lesson material
   written for the IDE works unchanged. Non-numeric lines appear only in the
   monitor.
5. The monitor takes bytes through `feed()`, so the simulated USART (step 7)
   plugs into the same panels.
