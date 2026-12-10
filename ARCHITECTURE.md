# BlockDuino Web IDE — System Architecture

Dec 9, 2026 · @z

## Overview

BlockDuino (working name) is a browser IDE for the Arduino Uno R3 that works like the micro:bit MakeCode editor: drag blocks, see the equivalent Arduino C++ side by side, edit either one, then press Download and the sketch is compiled and flashed over USB from the browser.

The one real difference from micro:bit: MakeCode flashes a micro:bit through WebUSB to its DAPLink chip, which mounts as a drive. An Uno has no such chip. It is flashed through its serial bootloader (Optiboot, STK500v1 protocol), so this IDE uses the Web Serial API and speaks that protocol itself.

This doc is the system architecture the coding model builds from: the stack, module interfaces, data formats, hard constraints, subsystem details and deployment. The whole tool is static files on GitHub Pages, at $0, with no server.

Target: Uno R3 (ATmega328P, 16 MHz) and common clones with CH340 or FTDI USB chips. Browsers: desktop Chrome and Edge, because Web Serial only exists in Chromium.

## Architecture

A single static web app. Two Web Workers handle the heavy work (the compiler and the simulator CPU), and Web Serial reaches the board. Nothing runs on a server.

### Stack

| Layer | Choice |
| --- | --- |
| Language / build | TypeScript (strict) + Vite, plain DOM, no UI framework |
| Block editor | Blockly |
| Text editor | Monaco Editor |
| C++ parser (text to blocks) | web-tree-sitter + tree-sitter-cpp (WASM) |
| Compiler | @horang-corp/avr-gcc-wasm in a Web Worker, files self-hosted |
| Flasher | In-repo STK500v1 over the Web Serial API |
| Simulator CPU | avr8js in a Web Worker |
| Simulator parts | @wokwi/elements web components |
| Storage | None for student work: an ephemeral IDE (ADR-0007). The service worker caches the app and compiler |
| Tests | Vitest (unit), Playwright (e2e, Chromium) |
| Hosting | GitHub Pages, deployed by GitHub Actions |

### Repo layout

```text
/src/blocks/      block definitions + toolbox JSON (beginner + advanced)
/src/ast/         AST types, blocks<->AST, AST<->C++
/src/editor/      Monaco setup, split view, sync controller
/src/compile/     compiler worker + asset loader
/src/flash/       serial transport, stk500v1.ts, intel-hex.ts
/src/sim/         cpu.worker.ts, circuit model, parts/ controllers, canvas
/src/serial/      serial monitor + plotter (real port or simulator)
/src/project/     the starter program shown on load
/src/sw.ts        service worker (app shell + compiler cache)
/public/avr/      compiler tools/ + assets/ (copied at build)
/tests/           unit + e2e; fixtures/ (sketches, hex, circuits)
/.github/workflows/deploy.yml
```

### Module interfaces

```ts
// src/ast: the single source of truth for blocks and text
type Program = { globals: Decl[]; functions: Func[]; setup: Stmt[]; loop: Stmt[] };
// Stmt / Expr are tagged unions; every node has range?: [start, end].
// RawCpp { kind: 'raw'; text: string } holds code outside the subset, verbatim.
blocksToAst(ws: Workspace): Program
astToBlocks(p: Program, ws: Workspace): void
astToCpp(p: Program): string
cppToAst(src: string): { program: Program; unsupported: Range[] }

// src/compile (runs in a worker)
compile(src: string): Promise<CompileOk | CompileErr>
type CompileOk  = { ok: true;  hex: string; flashBytes: number; ramBytes: number; log: string }
type CompileErr = { ok: false; errors: { line: number; col: number; message: string }[]; log: string }

// src/flash
flash(port: SerialPort, hex: string,
      onProgress: (phase: 'write' | 'verify', pct: number) => void): Promise<void>
// throws FlashError { code: 'NO_PORT' | 'NO_SYNC' | 'TIMEOUT' | 'VERIFY_MISMATCH' | 'TOO_LARGE' }

// src/sim
startSim(hex: string, circuit: Circuit): SimHandle
// SimHandle { stop(); reset(); onSerial(cb); setInput(partId, value); speed(): number }
interface PartController {
  attach(pins: PinMap): void; onPinChange(pin: string, level: number): void;
  tick(dtNs: number): void; reset(): void;
}

// Held in memory for the life of the tab only; nothing is saved (ADR-0007).
type Circuit = { version: 1;
  parts: { id: string; type: string; x: number; y: number; props: object }[];
  wires: { from: string /* "part:pin" */; to: string; color: string }[] };
```

### Data flow

1. An edit in blocks or text updates the shared AST. The other view is regenerated from it: blocks to text at once, text to blocks 500 ms after typing stops.
2. Verify, Download and Run all compile the C++ shown in the text view (which is `astToCpp` of the AST after any blocks edit; see ADR-0008), through the compiler worker, which returns one `.hex`.
3. **Download** sends the `.hex` through the flasher, over Web Serial, to the Uno. **Run** loads the same `.hex` into the simulator worker.
4. The serial pane reads from whichever is active: the real port or the simulated USART.

### Hard constraints

- Blocks and text sync only through the AST, never by diffing strings.
- Code outside the supported subset becomes a raw C++ block. No character of user code is ever lost or rewritten.
- The board and the simulator get the same compiled `.hex`. Nothing interprets C++ or blocks directly.
- Every flash is verified by reading the pages back.
- Static site only: no server, no accounts, no analytics, no third-party origins. Every asset is self-hosted.
- The compiler and the simulator run in workers; the main thread only renders.
- Limits: 64 KB source, 30 s compile timeout, 32,256-byte flash budget.
- Classroom: 1366×768 screens and touch, tap targets ≥ 44 px, error messages a 6th grader can read, beginner toolbox by default (`?mode=advanced` unlocks the rest), autosave plus a Save to file button.

### Build order

1. Scaffold and Pages deploy
2. Blocks and the C++ generator
3. Split editor
4. Compiler
5. Flasher
6. Serial monitor and plotter
7. Simulator: CPU, then parts and wiring, then the circuit check
8. Text-to-blocks decompiler
9. ~~Projects and sharing~~ dropped: the site is an ephemeral IDE (ADR-0007)
10. Hardening (offline, accessibility, unsupported-browser screen)

## Subsystem details

Everything runs on the student's Chromebook. GitHub Pages only serves the files. These are the facts each subsystem has to get exactly right.

&#91;embedded content: architecture · all in the browser, Pages as host\]

Blocks and text both go through the shared AST. GitHub Pages only serves the files once. Compiling, flashing and simulating all run on the Chromebook.

### Flashing the Uno over Web Serial

- Web Serial only works in desktop Chromium. It needs HTTPS or localhost, and `navigator.serial.requestPort()` must be triggered by a user click. Filter ports by USB vendor ID: Arduino `0x2341`, CH340 `0x1A86`, FTDI `0x0403`.
- Open the port at **115200 baud**, 8N1. That is the Uno R3's Optiboot rate. Some old clones run 57600 baud, so retry at that rate once if sync fails.
- Reset into the bootloader by pulsing DTR/RTS low with `port.setSignals()`, then send sync within about 300 ms. Optiboot only waits briefly before it starts the sketch.
- Usable flash is **32,256 bytes** (32 KB minus the 512-byte bootloader). The page size is **128 bytes**. Addresses sent to `STK_LOAD_ADDRESS` are **word** addresses (bytes ÷ 2), little-endian.

STK500v1 sequence. Every command ends with `0x20` (CRC\_EOP), and every reply is `0x14` (INSYNC) … `0x10` (OK):

1. `0x30 0x20` GET\_SYNC. Send up to 5 times, about 50 ms apart, until the reply is `0x14 0x10`.
2. `0x50 0x20` ENTER\_PROGMODE.
3. For each 128-byte page: `0x55 lo hi 0x20` LOAD\_ADDRESS, then `0x64 0x00 0x80 0x46 <128 bytes> 0x20` PROG\_PAGE.
4. Verify: for each page, LOAD\_ADDRESS, then `0x74 0x00 0x80 0x46 0x20` READ\_PAGE, and compare the bytes.
5. `0x51 0x20` LEAVE\_PROGMODE. The sketch starts.

Parse Intel HEX yourself (record types 00, 01, 02, 04 are enough) and pad the last page with `0xFF`. Show progress for both the write and the verify.

### Compiling

Compiling happens in the browser. The compiler is [@horang-corp/avr-gcc-wasm](https://www.npmjs.com/package/@horang-corp/avr-gcc-wasm): GCC, the assembler, the linker and objcopy built for WebAssembly, with the Arduino core already compiled. It runs in a Web Worker and outputs the Intel HEX that both the flasher and the simulator take.

- **Pinned and self-hosted:** the package's `tools/` (about 16 MB) and `assets/` (about 38 MB) are copied to `public/avr/` at build time and loaded with `assetsBase` relative to Vite's `base` path.
- **Cached once:** the service worker caches the compiler cache-first, keyed by package version. Each Chromebook downloads it once, and compiling works offline after that. Prefetch it after page load, with a "Getting the compiler ready…" bar.
- **Libraries:** Servo and Wire to start. Any other library has to be precompiled into the assets, so the allowlist is fixed when the site is built.
- **Headers:** Pages can't set COOP/COEP or CSP headers. The CSP goes in a `<meta>` tag allowing `'wasm-unsafe-eval'`. If the compiler needs `SharedArrayBuffer`, add the `coi-serviceworker` shim.
- **Early package (v0.2.0):** it sits behind `compile()`, so if it breaks, the toolchain can be rebuilt from the same upstream sources without touching app code.
- **Licence:** BlockDuino's own code is MIT. GCC is GPL and ships as separate downloaded programs; the repo stays public and open source, and an About page carries the package's third-party notices.

### Converting between blocks and C++

MakeCode makes round-trips work by limiting the language. Do the same here: define a **BlockDuino subset** of Arduino C++.

- Supported: `setup()`/`loop()`; globals and locals of type `int`, `long`, `float`, `bool`, `String`; `if/else`, `for`, `while`; arithmetic, comparison and logic operators; user functions with those parameter types; calls to an allowlisted API (`pinMode`, `digitalWrite/Read`, `analogWrite/Read`, `delay`, `millis`, `tone`, `map`, `Serial.begin/print/println/available/read`, and the `Servo` methods).
- Parse with tree-sitter-cpp (WASM) into the shared AST. Any node outside the subset becomes one grey **raw C++** block that holds the exact text, like MakeCode's grey blocks.
- Code is formatted the same way every time: the text is always regenerated from the AST, so a round trip only changes whitespace, and only once.
- Sync: an edit to blocks regenerates the text immediately. An edit to text re-parses 500 ms after typing stops. If the parse fails, the blocks stay where they were and a banner says why.

## Circuit simulator

The simulator runs the **same compiled .hex** that gets flashed to the board, on an emulated ATmega328P inside the browser. Code that works in the simulator should therefore behave the same on the real Uno. Students drag parts onto a canvas, wire them to the virtual Uno's pins, press **Run**, and watch LEDs, servos and the serial monitor react. When it works, they press **Download** to put it on the real board.

### How it works

- **CPU:** [avr8js](https://github.com/wokwi/avr8js) (MIT). It emulates the ATmega328P core plus its timers, GPIO ports, USART and ADC. It is the engine behind Wokwi. Run it in a Web Worker in time slices, so the UI stays smooth on low-end Chromebooks.
- **Parts:** [@wokwi/elements](https://github.com/wokwi/wokwi-elements) (MIT), a set of web components that draw an Uno, LEDs, buttons, servos and more. They only draw the parts; the logic that drives each one from pin states is ours to write.
- **Circuit model:** a simple netlist (part pin to Uno pin), not SPICE. Digital pins drive or read logic levels; analog parts inject a value into the ADC; PWM duty is measured from the timer registers.
- **Same serial pane:** the simulated USART feeds the existing serial monitor and plotter, so `Serial.println` works the same in both modes.
- **Not saved:** like the program, the circuit lives only as long as the browser tab (ADR-0007).

### Parts for v1

| Part | Student interaction | Driven by |
| --- | --- | --- |
| LED (red/green/yellow/blue) | none | digital or PWM pin |
| RGB LED | none | 3 PWM pins |
| Pushbutton | click or hold | digital input (internal pull-up supported) |
| Potentiometer | drag the knob | analog pin, 0–1023 |
| Photoresistor | light slider | analog pin |
| Servo (SG90) | none | Servo library PWM, 0–180° |
| Piezo buzzer | none (plays audio) | `tone()` |
| HC-SR04 ultrasonic | distance slider | trigger/echo pulse timing |
| 7-segment display | none | 7 digital pins |
| Resistor | set value | passive, used by the circuit check |

### Circuit check (teaching feature)

Before running, check the wiring and warn in kid-friendly words, without blocking the run: an LED with no resistor ("this would burn out a real LED"), a pin wired straight to GND or 5V, a pin used in code but not wired, an output-to-output short. These are the same mistakes students make on real breadboards.

- [ ] The same sketch run in the simulator and on a real Uno gives the same LED timing and serial output.

## School Chromebook deployment

Chromebooks suit this design. Chrome on ChromeOS has Web Serial, so students install nothing; they open a URL and plug in the board. Three things will stop it working: the district's admin policy, the web filter, and cables.

### What district IT has to do

Ask for these in the Google Admin console (Chrome user and browser settings). Send the IT request early, because it is usually the slowest step.

1. **Don't block serial.** `DefaultSerialGuardSetting` must be "ask" (3), not "block" (2). A narrower option: leave the default and add your site to `SerialAskForUrls`.
2. **Optional, smoother for kids:** `SerialAllowUsbDevicesForUrls` with `https://blockduino.app` and vendor IDs `0x2341` (Arduino), `0x1A86` (CH340), `0x0403` (FTDI). The site gets permission to those boards without the port-picker prompt. Only the origin (scheme, host, port) counts.
3. **Allow the domain in the web filter** (GoGuardian, Securly, Lightspeed, etc.) for `blockduino.app`.

### Hosting

- **GitHub Pages, $0:** a public repo, and Settings → Pages → Source = GitHub Actions. On every push to `main`, the workflow runs `npm ci`, `npm test` and `npm run build`, then `actions/upload-pages-artifact` and `actions/deploy-pages`.
- **URL:** `https://blockduino.app` (custom domain on GitHub Pages, DNS at Cloudflare; ADR-0009) over HTTPS, which Web Serial requires. Vite's `base` is `/`. Add a `404.html` that redirects to `index.html`, because Pages has no single-page-app routing.
- **Limits:** Pages sites are capped at 1 GB, with a soft limit of 100 GB of bandwidth a month. About 60 MB of compiler plus the app, cached, is well inside both for a club.
- **Custom domain:** `blockduino.app` also avoids district filters that block `*.github.io`.

### Classroom hardware

- Many Chromebooks only have USB-C ports. Buy USB-C to USB-B cables for the Unos, not adapters, because adapters get lost.
- Test every clone board model on a real school Chromebook before the first session. CH340 and FTDI chips generally work without drivers on ChromeOS, but check your actual boards.

* [ ] Before launch, flash a sketch on one real club Chromebook signed in with a **student** account under district policy.

## Acceptance tests and risks

The tool counts as finished when these end-to-end checks pass on real hardware. They go beyond the per-phase checks.

- [ ] Build Blink in blocks, click Download, and the Uno's LED blinks. No install, under 15 s total.
- [ ] Paste a hand-written sketch into C++. The blocks appear, and anything unsupported shows as grey raw blocks.
- [ ] Unplug the board mid-flash. You get a plain-language error, and the next flash succeeds.
- [ ] Serial monitor and plotter reconnect on their own after a flash.
- [ ] A sketch over 32,256 bytes is rejected before flashing, with the size shown.

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Clone boards with odd bootloaders or baud rates | Flash fails with NO\_SYNC | 57600 fallback; publish a tested-board list; offer a "press reset now" manual mode |
| Round-trip loses or mangles user code | Users lose trust fast | Raw C++ blocks plus a zero-lost-characters test on every fixture |
| In-browser compiler package is early (v0.2.0) | Compile fails after an update | Pin the version; keep it behind compile(); rebuild the toolchain from upstream if needed |
| Web Serial is Chromium-only | Firefox/Safari users blocked | Clear unsupported-browser screen; .hex export as fallback |
| Uno R4 bought by mistake (RA4M1, different bootloader) | Flash fails | Detect by USB product ID and say R4 is not supported in v1 |
| 60 MB first load on school Wi-Fi | Slow first session | Prefetch on page load; have students open the site once before the first class |

## Sources

- [SerialAllowUsbDevicesForUrls policy](https://developer.samsung.com/browser/policy/serial-allow-usb-devices-for-urls.html)
- [DefaultSerialGuardSetting policy](https://learn.microsoft.com/en-us/DeployEdge/microsoft-edge-browser-policies/defaultserialguardsetting)
- [Use Arduino with Chromebook (Arduino support)](https://support.arduino.cc/hc/en-us/articles/360016495639-Use-Arduino-with-Chromebook)
- [Cloud Editor not detecting Uno on Chromebook (Arduino forum)](https://forum.arduino.cc/t/cloud-editor-not-able-to-connect-detect-uno-on-chromebook/1256642)
- [@horang-corp/avr-gcc-wasm](https://www.jsdelivr.com/package/npm/@horang-corp/avr-gcc-wasm)
- [avr8js](https://github.com/wokwi/avr8js)
- [wokwi-elements](https://github.com/wokwi/wokwi-elements)
