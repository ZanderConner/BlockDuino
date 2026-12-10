import { expect, test, type Page } from '@playwright/test';

type Debug = {
  blockduino: {
    sync: { load(p: unknown): void };
    lastBuild(): { result: { hex: string; flashBytes: number } } | undefined;
  };
};

const thirdParty = (page: Page) => {
  const seen: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) seen.push(r.url());
  });
  return seen;
};

test.describe('compiler', () => {
  test.describe.configure({ timeout: 90_000 });

  test('gets ready after page load, then Verify builds Blink in the browser', async ({ page }) => {
    const outside = thirdParty(page);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const started = Date.now();
    await page.goto('./');
    await expect(page.locator('#output-text')).toContainText('Getting the compiler ready');
    await page.locator('#btn-verify').click();
    await expect.poll(() => page.locator('#output').evaluate((e) => e.textContent ?? ''), { timeout: 60_000 }).toMatch(/Done! Your program uses [\d,]+ of 32,256 bytes/);
    const cold = Date.now() - started;
    // Second build: compiler already downloaded and compiled.
    const warmStart = Date.now();
    await page.locator('#btn-verify').click();
    await expect(page.locator('#output-text')).toContainText('Checking');
    await expect(page.locator('#output-text')).toContainText('Done!', { timeout: 30_000 });
    const warm = Date.now() - warmStart;
    console.log(`compile: first ${cold} ms (download + build), warm ${warm} ms`);
    const build = await page.evaluate(() => (window as unknown as Debug).blockduino.lastBuild());
    expect(build!.result.hex.trimEnd().endsWith(':00000001FF')).toBe(true);
    expect(build!.result.flashBytes).toBeLessThan(1100);
    // Acceptance target is Blink flashed in under 15 s; leave room for the flash.
    // (Timings are loose here because several test browsers share one CPU.)
    expect(warm).toBeLessThan(10_000);
    expect(cold).toBeLessThan(40_000);
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('shows a plain-language error with a jump-to-line button and a squiggle', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() =>
      (window as unknown as Debug).blockduino.sync.load({
        globals: [],
        functions: [],
        setup: [],
        loop: [{ kind: 'raw', text: 'digitalWrit(13, HIGH);' }],
      }),
    );
    await page.locator('#btn-verify').click();
    await expect.poll(() => page.locator('#output').evaluate((e) => e.textContent ?? ''), { timeout: 60_000 }).toContain(`I don't know what "digitalWrit" is`);
    await expect(page.locator('#output-errors button')).toHaveText('Line 5');
    await expect(page.locator('.code .squiggly-error')).toHaveCount(1);
  });

  test('the service worker caches the compiler so it downloads once', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-verify').click();
    await expect.poll(() => page.locator('#output').evaluate((e) => e.textContent ?? ''), { timeout: 60_000 }).toContain('Done!');
    await expect
      .poll(() => page.evaluate(async () => {
        const keys = await caches.keys();
        const avr = keys.find((k) => k.startsWith('avr-'));
        return avr ? (await (await caches.open(avr)).keys()).length : 0;
      }), { timeout: 20_000 })
      .toBeGreaterThanOrEqual(20);
  });

  test('a failed compiler download is explained, not reported as a mistake in the program', async ({ page }) => {
    test.setTimeout(90_000);
    // Block the compiler files (no service worker yet in a fresh context, so this reaches the network).
    await page.context().route('**/avr/**', (route) => route.abort('internetdisconnected'));
    await page.goto('./');
    await page.locator('#btn-verify').click();
    await expect(page.locator('#output-text')).toContainText('could not download the compiler', { timeout: 60_000 });
    await expect(page.locator('#output-text')).not.toContainText('problem in the program');
    await expect(page.locator('#output-errors li:not(.output-log)')).toHaveCount(0);
    await expect(page.locator('#output-errors summary')).toHaveText('Details for your teacher');
  });
});
