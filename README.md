# BlockDuino

A browser IDE for the Arduino Uno R3 that works like the micro:bit MakeCode
editor: drag blocks, see the matching Arduino C++ side by side, and (in later
build steps) compile and flash the board over USB from Chrome. The whole tool
is static files on GitHub Pages: $0, no server, no accounts, no third-party
origins.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and
[docs/adr/](docs/adr/) for decisions made while building it.

## Status

Build order from ARCHITECTURE.md:

- [x] 1. Scaffold and Pages deploy
- [x] 2. Blocks and the C++ generator
- [x] 3. Split editor: blocks and C++ stay in sync both ways
- [x] 4. Compiler: Verify builds the sketch in the browser (GCC as WebAssembly), cached offline
- [x] 5. Flasher: Download puts the program on an Uno over Web Serial (STK500v1, verified read-back). Needs a real-board test.
- [x] 6. Serial monitor and plotter: reconnect on their own after a flash; plotter reads the Arduino IDE format
- [x] 7. Simulator: Run executes the same .hex on avr8js; drag in parts, wire them, circuit check warns about wiring mistakes
- [x] 8. Text to blocks: type or paste C++ and the blocks follow; code with no block becomes grey raw C++, no characters lost
- ~~9. Projects and sharing~~ dropped: an ephemeral IDE, nothing is saved (ADR-0007)
- [ ] 10. Hardening

## Develop

Needs Node 20+ (CI uses 24).

```sh
npm install
npm run dev          # http://localhost:5173/
npm test             # unit tests (Vitest)
npm run build        # type-check + production build into dist/
npm run test:e2e     # Playwright e2e against dist/ (run build first)
npm run test:e2e:isolated  # the same, shielded from host network changes (Linux)
node scripts/prepare-compiler.mjs   # copy the pruned compiler into public/avr/ (dev/build do this)
node scripts/serve-dist.mjs   # serve dist/ the way GitHub Pages does
```

On a Linux machine running Docker, containers starting and stopping make
Chromium cancel downloads (`net::ERR_NETWORK_CHANGED`), which can fail e2e
tests at random. `npm run test:e2e:isolated` runs them in a private network
namespace (loopback only, no root needed) where that cannot happen.

`?mode=advanced` unlocks the full toolbox; beginners get the short one.

## Deploy: GitHub Pages at https://blockduino.app (free)

GitHub Pages hosts the site; the domain's DNS is at Cloudflare (ADR-0009).

1. **Cloudflare** (zone `blockduino.app` → DNS → Records), all **DNS only**
   (grey cloud, not proxied):
   - four `A` records for `@`: `185.199.108.153`, `185.199.109.153`,
     `185.199.110.153`, `185.199.111.153`
   - four `AAAA` records for `@`: `2606:50c0:8000::153`, `2606:50c0:8001::153`,
     `2606:50c0:8002::153`, `2606:50c0:8003::153`
   - `CNAME` `www` → `zanderconner.github.io`
2. **GitHub**: `gh auth login`, push this repo (public), then run
   `scripts/setup-pages-domain.sh`. It sets Pages to build from GitHub Actions,
   sets the custom domain and checks the DNS. (By hand: Settings → Pages →
   Source = GitHub Actions, Custom domain = `blockduino.app`.)
3. Push to `main`. `.github/workflows/deploy.yml` runs `npm ci`, `npm test`
   and `npm run build`, then publishes `dist/`.
4. When GitHub has issued the certificate (minutes to an hour), run
   `scripts/setup-pages-domain.sh https` (or tick **Enforce HTTPS**).

Optional but recommended: verify the domain under your GitHub account
(Settings → Pages → Add a domain; add the TXT record it shows in Cloudflare),
so no one else can point a Pages site at it.

To host at `https://<user>.github.io/<repo>/` instead, build with
`BASE_PATH=/<repo>/`.

## Layout

```text
src/ast/       AST types, blocks<->AST, AST->C++
src/blocks/    block definitions, pins, toolbox (beginner + advanced)
src/editor/    Blockly + Monaco setup, split view, sync controller, output strip
src/compile/   compile(): worker, pipeline, diagnostics, header pack
src/flash/     Intel HEX, STK500v1, Web Serial transport, port choice, Download flow
src/serial/    serial monitor, plotter, port connection
src/sim/       UnoMachine (avr8js), CPU worker, startSim(), Simulator tab
src/sw.ts      service worker (caches the compiler)
scripts/       prepare-compiler (build-time), serve-dist (Pages-like server)
src/project/   the starter program (Blink) shown on load
tests/unit/    Vitest
tests/integration/ the real WebAssembly toolchain, in node
tests/e2e/     Playwright (Chromium)
tests/fixtures/ programs used by the round-trip tests
```

## Contributing

Contributions are welcome: bug reports, block ideas, tested clone boards,
translations and code. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, how
we work (tests first, one branch per change, ADRs for decisions) and the rules
the code keeps for students on school Chromebooks.

## Licence

BlockDuino's own code is released under the [MIT licence](LICENSE).

It runs third-party software under its own licences: the compiler (GCC and
GNU binutils, GPL-3.0-or-later, via `@horang-corp/avr-gcc-wasm`), avr-libc,
and the Arduino AVR core with the Servo and Wire libraries (LGPL), all
downloaded as separate files and listed in the app's About dialog; Blockly
(Apache-2.0); Monaco, avr8js, @wokwi/elements and tree-sitter (MIT).
