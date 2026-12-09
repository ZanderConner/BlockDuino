import { defineConfig, devices } from '@playwright/test';

// e2e runs against the production build (run `npm run build` first), served
// like GitHub Pages: under /BlockDuino/, with 404.html for unknown paths.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // Each test downloads the ~25 MB compiler; too many at once starves the server.
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  // Headless Chromium under WSL sometimes reports ERR_NETWORK_CHANGED mid-load.
  retries: 1,
  reporter: 'list',
  // Several browsers compiling 14 MB of WebAssembly at once make first paint slow.
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://localhost:4173/BlockDuino/',
    viewport: { width: 1366, height: 768 }, // classroom Chromebook
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } } }],
  webServer: {
    command: 'node scripts/serve-dist.mjs 4173',
    url: 'http://localhost:4173/BlockDuino/',
    reuseExistingServer: !process.env.CI,
    env: { BASE_PATH: '/BlockDuino/' },
  },
});
