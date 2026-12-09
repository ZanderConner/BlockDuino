import { expect, test, type Page } from '@playwright/test';
import { installFakeSerial, type FakeSerialOptions } from './fake-serial';

type FakeState = { flash: number[]; events: string[]; requestFilters: { usbVendorId: number }[] };
type Win = {
  __fakeSerial: { state: FakeState; replug(): void; pressReset(): void };
  blockduino: { lastBuild(): { result: { hex: string } } | undefined };
};

const text = (page: Page) => page.locator('#output').evaluate((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
const fake = (page: Page) => page.evaluate(() => (window as unknown as Win).__fakeSerial.state);

/** Open the app with a fake board plugged in, and let the compiler finish loading. */
async function open(page: Page, opts: FakeSerialOptions = {}) {
  await page.addInitScript(installFakeSerial, opts);
  await page.goto('./');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { blockduino: { compilerReady(): boolean } }).blockduino.compilerReady()), { timeout: 90_000 })
    .toBe(true);
}

/** First bytes of the compiled program, from the app's last build. */
async function hexStart(page: Page): Promise<number[]> {
  const hex = await page.evaluate(() => (window as unknown as Win).blockduino.lastBuild()!.result.hex);
  const first = hex.split(/\r?\n/)[0]!;
  return first.slice(9, -2).match(/../g)!.map((b) => parseInt(b, 16));
}

test.describe('Download to the board (fake Web Serial)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('flashes Blink, verifies it and starts the sketch', async ({ page }) => {
    await open(page);
    await page.locator('#btn-download').click();
    await expect.poll(() => text(page), { timeout: 90_000 }).toContain('Done! Your program is on the board.');
    const s = await fake(page);
    expect(s.requestFilters.map((f) => f.usbVendorId)).toEqual([0x2341, 0x1a86, 0x0403]);
    // …then the serial monitor reopens the port at the sketch's speed.
    expect(s.events).toEqual(['picker', 'open 115200', 'reset', 'started', 'close', 'open 9600']);
    const start = await hexStart(page);
    expect(s.flash.slice(0, start.length)).toEqual(start);
  });

  test('works with an old clone at 57600 baud', async ({ page }) => {
    await open(page, { baud: 57600 });
    await page.locator('#btn-download').click();
    await expect.poll(() => text(page), { timeout: 90_000 }).toContain('Done! Your program is on the board.');
    expect((await fake(page)).events).toEqual(['picker', 'open 115200', 'reset', 'close', 'open 57600', 'reset', 'started', 'close', 'open 9600']);
  });

  test('unplugged mid-flash: plain-language error, and the next try works', async ({ page }) => {
    await open(page, { unplugAfterPages: 2 });
    await page.locator('#btn-download').click();
    await expect.poll(() => text(page), { timeout: 90_000 }).toContain('The connection to the board was lost');
    expect(await text(page)).not.toMatch(/STK|0x|NetworkError/);
    await page.evaluate(() => (window as unknown as Win).__fakeSerial.replug());
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => text(page), { timeout: 60_000 }).toContain('Done! Your program is on the board.');
  });

  test('when auto-reset fails, "I\'ll press reset" mode waits for the reset button', async ({ page }) => {
    await open(page, { autoReset: false });
    await page.locator('#btn-download').click();
    await expect.poll(() => text(page), { timeout: 90_000 }).toContain('The board did not answer');
    await page.getByRole('button', { name: "Try again — I'll press reset" }).click();
    await expect.poll(() => text(page)).toContain('Press the reset button');
    await page.evaluate(() => (window as unknown as Win).__fakeSerial.pressReset());
    await expect.poll(() => text(page), { timeout: 60_000 }).toContain('Done! Your program is on the board.');
  });

  test('refuses an Uno R4', async ({ page }) => {
    await open(page, { productId: 0x0069 });
    await page.locator('#btn-download').click();
    await expect.poll(() => text(page)).toContain('Uno R4');
    expect((await fake(page)).events).toEqual(['picker']);
  });

  test('without Web Serial, offers the .hex file instead', async ({ page }) => {
    await page.addInitScript(() => {
      delete (Navigator.prototype as unknown as Record<string, unknown>).serial;
    });
    await page.goto('./');
    await page.locator('#btn-download').click();
    await expect.poll(() => text(page), { timeout: 90_000 }).toContain('needs Chrome or Edge');
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save .hex file' }).click();
    expect((await saved).suggestedFilename()).toBe('blockduino.hex');
  });
});
