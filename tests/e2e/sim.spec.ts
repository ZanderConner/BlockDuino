import { expect, test, type Page } from '@playwright/test';

type Win = {
  blockduino: {
    sync: { load(p: unknown): void };
    simPanel: { handle?: { speed(): number; millis: number } };
  };
};

const led13 = (page: Page) => page.locator('#sim-uno').evaluate((e) => (e as HTMLElement & { led13: boolean }).led13);

test.describe('simulator', () => {
  test.describe.configure({ timeout: 120_000 });

  test('Run blinks the virtual Uno with the real timing', async ({ page }) => {
    const outside: string[] = [];
    page.on('request', (r) => {
      if (!new URL(r.url()).hostname.match(/^(localhost|127\.0\.0\.1)$/) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url());
    });
    await page.goto('./');
    await page.locator('#btn-run').click();
    await expect(page.getByRole('tab', { name: 'Simulator' })).toHaveAttribute('aria-selected', 'true', { timeout: 90_000 });
    await expect(page.locator('#sim-status')).toContainText('Running');

    // Blink: 1 s on, 1 s off. Sample the LED for 3.5 s and see both states.
    const seen = new Set<boolean>();
    for (let i = 0; i < 14; i++) {
      seen.add(await led13(page));
      await page.waitForTimeout(250);
    }
    expect([...seen].sort()).toEqual([false, true]);
    const speed = await page.evaluate(() => (window as unknown as Win).blockduino.simPanel.handle!.speed());
    console.log(`simulator speed: ${(speed * 100).toFixed(0)}% of a real Uno`);
    // Measures the test machine as much as the app (other test browsers compile at the same
    // time): this only guards against a gross slowdown. Alone it runs at about 100%.
    expect(speed).toBeGreaterThan(0.1);
    expect(outside).toEqual([]);

    await page.locator('#sim-stop').click();
    await expect(page.locator('#sim-status')).toContainText('Stopped');
  });

  test('Serial.println from the simulator shows in the serial monitor, and typing reaches it', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() =>
      (window as unknown as Win).blockduino.sync.load({
        globals: [],
        functions: [],
        setup: [{ kind: 'expr', expr: { kind: 'call', callee: 'Serial.begin', args: [{ kind: 'num', text: '9600' }] } }],
        loop: [
          { kind: 'expr', expr: { kind: 'call', callee: 'Serial.println', args: [{ kind: 'str', value: 'tick' }] } },
          { kind: 'raw', text: 'if (Serial.available() > 0) { Serial.print("you said "); Serial.println(Serial.readString()); }' },
          { kind: 'expr', expr: { kind: 'call', callee: 'delay', args: [{ kind: 'num', text: '200' }] } },
        ],
      }),
    );
    await page.locator('#btn-run').click();
    await expect(page.locator('#sim-status')).toContainText('Running', { timeout: 90_000 });
    await page.getByRole('tab', { name: 'Serial monitor' }).click();
    await expect(page.locator('#serial-status')).toHaveText('Showing the simulator');
    await expect(page.locator('#serial-log')).toContainText('tick');
    await page.getByLabel('Message for the board').fill('hello');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('#serial-log')).toContainText('you said hello', { timeout: 10_000 });
  });
});
