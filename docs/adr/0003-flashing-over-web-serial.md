# ADR-0003: Flashing the Uno from the browser

Status: accepted (build step 5)

## Context

ARCHITECTURE.md specifies STK500v1 over Web Serial at 115200 baud (57600 once
for old clones), a DTR/RTS reset pulse, 128-byte pages at word addresses,
read-back verification, and `FlashError` codes. It leaves the UI flow and the
testing strategy open.

## Decision

1. **Layers** (`src/flash/`): `intel-hex.ts` (pure), `stk500v1.ts` (protocol
   over an injected `Transport`), `serial.ts` (Web Serial transport and reset
   pulse), `flash.ts` (`flash()` / `flashWith()`: size check, baud fallback,
   always closes the port), `ports.ts` (vendor filters, Uno R4 refusal) and
   `download.ts` (button flow and messages).
2. **Port first, then compile.** `requestPort()` needs a recent user
   gesture, and a cold compile can take longer than the browser allows, so
   Download picks (or reuses) the port before compiling.
3. **Error mapping.** Transport failures other than read timeouts (unplugged
   cable, port gone) map to `NO_PORT`; a silent bootloader maps to `TIMEOUT`;
   every code has a student-readable message, with the technical detail in
   a collapsed "Details for your teacher". `TOO_LARGE` is checked before the
   port is opened.
4. **"Press reset now" mode** (offered after `NO_SYNC`): no DTR pulse, and
   GET_SYNC every 200 ms for about 8 s while the student presses reset. This
   covers clones whose auto-reset capacitor is missing.
5. **Uno R4** (USB PIDs 0x0069, 0x0369, 0x1002, 0x006D under 0x2341) is
   refused with a plain message.
6. **No Web Serial** (Firefox, Safari, mobile): Download compiles and offers
   the `.hex` file; Verify also offers "Save .hex file".
7. **Testing without hardware:** unit tests run the protocol against a
   byte-level fake Optiboot with fault injection; e2e tests inject a fake
   `navigator.serial` with an Optiboot emulator behind it, so the real
   `serial.ts` and UI are exercised in Chromium. Real-board testing is still
   required (tracked as a ready-for-human issue).
