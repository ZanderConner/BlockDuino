# ADR-0002: How the in-browser compiler is wrapped and shipped

Status: accepted (build step 4)

## Context

ARCHITECTURE.md picks `@horang-corp/avr-gcc-wasm` 0.2.0, kept behind
`compile()`, with its `tools/` (~16 MB) and `assets/` (~38 MB) self-hosted under
`public/avr/`, cached by the service worker, and only Servo and Wire as
libraries. The package's own `compile()` is built for one product firmware: it
always links Firmata, DHT, BMP085, BusIO, SPI, Servo and Wire, takes
OLED/TOF sensor flags, and returns neither diagnostics nor RAM use.

## Decision

1. **Use the package's four WebAssembly tools, but drive them ourselves**
   (`src/compile/build.ts`): cc1plus -> avr-as -> avr-ld -> avr-objcopy, with
   the same flags as the package minus its sensor defines. I/O is injected,
   so the identical pipeline runs in the browser worker and in a node
   integration test (`tests/integration/compile.test.ts`) against the real
   WASM. If the package breaks, only `build.ts` and the prepare script change.
2. **Prune at build time** (`scripts/prepare-compiler.mjs`): keep only
   `avr/io.h` + `avr/iom328p.h` of the 300+ per-chip register headers, the
   Arduino core, Servo, Wire and avr-libc. 55 MB becomes ~25 MB (14 MB of that
   is `cc1plus.wasm`). The library allowlist is fixed here.
3. **One header pack** instead of ~370 header requests (`headers.pack`, read
   by `src/compile/pack.ts`). Hundreds of parallel small requests failed under
   load in testing, and school Wi-Fi is worse.
4. **Link like an archive.** Object files on an `ld` command line are always
   linked, so Blink came out at 2,246 bytes (Serial and its ISRs included). We
   read each object's ELF symbol table and link only objects that resolve a
   still-undefined symbol (`selectObjects`), as `ld` does for `core.a` in the
   Arduino IDE. Blink is now 1,064 bytes (IDE: 924 with LTO).
5. **Sketch preamble.** `#include <Arduino.h>` plus `#line 1 "sketch.ino"` is
   prepended, so diagnostics carry the student's line numbers. No `.ino`
   prototype generation: astToCpp prints functions before `setup()` (ADR-0001).
6. **A persistent worker**, not one per build: the 14 MB cc1plus module is
   compiled once (`instantiateWasm` hook), so a warm Verify takes about a
   second. `compile()` on the main thread enforces 64 KB / 30 s and kills
   and replaces the worker on timeout.
7. **Service worker** (`src/sw.ts`, cache-first, cache `avr-<version>`). The
   compiler worker is started only after the service worker controls the
   page; otherwise the first visit's 25 MB is not cached. Cache writes happen
   in `waitUntil`, never inside `respondWith` (awaiting them there made
   responses fail).

## Consequences

- Blink cold (download + build) is a few seconds on a fast connection; warm
  builds ~1 s. Measured in e2e on localhost.
- RAM use is read from the ELF (`.data + .bss + .noinit`).
- `#include` of anything outside the allowlist fails with a plain message
  listing the available libraries.
