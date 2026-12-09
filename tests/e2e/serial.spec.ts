import { expect, test, type Page } from '@playwright/test';
import { installFakeSerial, type FakeSerialOptions } from './fake-serial';

type Win = {
  __fakeSerial: { state: { events: string[] }; unplug(): void; replug(): void };
  blockduino: { compilerReady(): boolean };
};

const LINES = ['Hello from the Uno', 'temp:21 light:300', 'temp:22 light:310'];
const outText = (page: Page) => page.locator('#output').evaluate((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
const log = (page: Page) => page.locator('#serial-log');

async function open(page: Page, opts: FakeSerialOptions = {}) {
  await page.addInitScript(installFakeSerial, { sketchLines: LINES, ...opts });
  await page.goto('./');
}

test.describe('serial monitor and plotter', () => {
  test.describe.configure({ timeout: 120_000 });

  test('reconnects on its own after a flash and shows what the board prints', async ({ page }) => {
    await open(page);
    await expect.poll(() => page.evaluate(() => (window as unknown as Win).blockduino.compilerReady()), { timeout: 90_000 }).toBe(true);
    await page.locator('#btn-download').click();
    await expect.poll(() => outText(page), { timeout: 90_000 }).toContain('Done! Your program is on the board.');
    await page.getByRole('tab', { name: 'Serial monitor' }).click();
    await expect(page.locator('#serial-status')).toHaveText('Connected to the board at 9600 baud');
    await expect(log(page)).toContainText('new program started');
    await expect(log(page)).toContainText('Hello from the Uno');

    await page.getByRole('tab', { name: 'Plotter' }).click();
    await expect(page.locator('#plot-legend')).toContainText('temp:');
    await expect(page.locator('#plot-legend')).toContainText('light:');
    await expect(page.locator('#plot-hint')).toBeHidden();
  });

  test('connects without flashing, and sends a message to the board', async ({ page }) => {
    await open(page, { sketchRunning: true });
    await page.getByRole('tab', { name: 'Serial monitor' }).click();
    await page.getByRole('button', { name: 'Connect to board' }).click();
    await expect(log(page)).toContainText('Hello from the Uno');
    await page.getByLabel('Message for the board').fill('on');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(log(page)).toContainText('got: on');
  });

  test('says when the board is unplugged, and carries on when it is plugged back in', async ({ page }) => {
    await open(page, { sketchRunning: true });
    await page.getByRole('tab', { name: 'Serial monitor' }).click();
    await page.getByRole('button', { name: 'Connect to board' }).click();
    await expect(log(page)).toContainText('Hello from the Uno');
    await page.evaluate(() => (window as unknown as Win).__fakeSerial.unplug());
    await expect(page.locator('#serial-status')).toContainText('unplugged');
    await page.getByRole('button', { name: 'Clear' }).click();
    await page.evaluate(() => (window as unknown as Win).__fakeSerial.replug());
    await expect(page.locator('#serial-status')).toHaveText('Connected to the board at 9600 baud');
    await expect(log(page)).toContainText('Hello from the Uno');
  });

  test('the tabs and controls fit 1366x768 with touch-sized targets', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Serial monitor' }).click();
    for (const sel of ['#tab-code', '#tab-serial', '#tab-plot', '#serial-connect', '#serial-clear', '#serial-baud', '.serial-send button']) {
      const box = (await page.locator(sel).boundingBox())!;
      expect(box.height, sel).toBeGreaterThanOrEqual(44);
    }
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    expect(size[0]).toBeLessThanOrEqual(1366);
    expect(size[1]).toBeLessThanOrEqual(768);
  });
});
