import { expect, test, type Page } from '@playwright/test';

type Circuit = { version: 1; parts: { id: string; type: string; x: number; y: number; props: object }[]; wires: { from: string; to: string; color: string }[] };
type Win = {
  blockduino: {
    sync: { load(p: unknown): void };
    simPanel: { canvas: { get(): Circuit; set(c: Circuit): void; settled(): Promise<unknown> } };
  };
};

/** Load a sketch whose setup/loop bodies are raw C++. */
async function sketch(page: Page, setup: string, loop: string, globals = '') {
  await page.evaluate(
    ({ setup, loop, globals }) =>
      (window as unknown as Win).blockduino.sync.load({
        globals: globals ? [{ kind: 'raw', text: globals }] : [],
        functions: [],
        setup: [{ kind: 'raw', text: setup }],
        loop: [{ kind: 'raw', text: loop }],
      }),
    { setup, loop, globals },
  );
}

async function setCircuit(page: Page, parts: [string, string, number, number][], wires: [string, string][]) {
  await page.evaluate(
    ({ parts, wires }) =>
      (window as unknown as Win).blockduino.simPanel.canvas.set({
        version: 1,
        parts: parts.map(([id, type, x, y]) => ({ id, type, x, y, props: {} })),
        wires: wires.map(([from, to]) => ({ from, to, color: '#1a9e3a' })),
      }),
    { parts, wires },
  );
}

async function clickPin(page: Page, ref: string) {
  const hit = page.locator(`g.pin[data-ref="${ref}"] .hit`);
  const b = (await hit.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

const prop = (page: Page, id: string, name: string) =>
  page.locator(`.part[data-id="${id}"] .part-el`).evaluate((e, n) => (e as unknown as Record<string, unknown>)[n], name);

async function run(page: Page) {
  await page.locator('#btn-run').click();
  await expect(page.locator('#sim-status')).toContainText('Running', { timeout: 90_000 });
}

test.describe('circuit simulator', () => {
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({ page }) => {
    await page.goto('./');
    await page.getByRole('tab', { name: 'Simulator' }).click();
  });

  test('wire an LED and resistor by clicking pins, then Run blinks it', async ({ page }) => {
    for (const part of ['led', 'resistor']) {
      await page.getByLabel('Add a part').selectOption(part);
      await page.evaluate(() => (window as unknown as Win).blockduino.simPanel.canvas.settled());
    }
    // Zoom in where the parts are (as a student would): pins are easier to hit.
    const at = (await page.locator('.part[data-id="r1"]').boundingBox())!;
    await page.mouse.move(at.x, at.y - 40);
    await page.mouse.wheel(0, -300);
    await expect(page.locator('g.pin[data-ref="led1:A"] .hit')).toBeInViewport();
    await clickPin(page, 'led1:A');
    // The Uno is out of view now: Fit keeps the half-drawn wire.
    await page.getByRole('button', { name: 'Fit the circuit in view' }).click();
    await clickPin(page, 'uno:13');
    await clickPin(page, 'led1:C');
    await clickPin(page, 'r1:1');
    await clickPin(page, 'r1:2');
    await clickPin(page, 'uno:GND.1');
    const wires = await page.evaluate(() => (window as unknown as Win).blockduino.simPanel.canvas.get().wires.map((w) => `${w.from}-${w.to}`));
    expect(wires).toEqual(['led1:A-uno:13', 'led1:C-r1:1', 'r1:2-uno:GND.1']);

    await run(page); // the starter program blinks pin 13
    await expect(page.locator('#sim-warnings')).toBeHidden();
    const seen = new Set<unknown>();
    for (let i = 0; i < 12 && seen.size < 2; i++) {
      seen.add(await prop(page, 'led1', 'value'));
      await page.waitForTimeout(250);
    }
    expect([...seen].sort()).toEqual([false, true]);

    // Wiring is locked while running; Stop unlocks it.
    await expect(page.getByLabel('Add a part')).toBeDisabled();
    await page.locator('#sim-stop').click();
    await expect(page.getByLabel('Add a part')).toBeEnabled();
  });

  test('pressing the simulated button is read by digitalRead (INPUT_PULLUP)', async ({ page }) => {
    await sketch(page, 'pinMode(2, INPUT_PULLUP);\npinMode(13, OUTPUT);', 'digitalWrite(13, digitalRead(2) == LOW ? HIGH : LOW);');
    await setCircuit(page, [['button1', 'pushbutton', 0, 230]], [['button1:1.l', 'uno:2'], ['button1:2.l', 'uno:GND.1']]);
    await run(page);
    const led13 = () => page.locator('#sim-uno').evaluate((e) => (e as HTMLElement & { led13: boolean }).led13);
    await page.waitForTimeout(300);
    expect(await led13()).toBe(false);
    const b = (await page.locator('.part[data-id="button1"] .part-el').boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await expect.poll(led13).toBe(true);
    await page.mouse.up();
    await expect.poll(led13).toBe(false);
  });

  test('the light slider reaches analogRead and the serial monitor', async ({ page }) => {
    await sketch(page, 'Serial.begin(9600);', 'Serial.println(analogRead(A0));\ndelay(100);');
    await setCircuit(page, [['light1', 'photoresistor', 0, 230]], [['light1:AO', 'uno:A0'], ['light1:VCC', 'uno:5V'], ['light1:GND', 'uno:GND.2']]);
    await run(page);
    await page.getByLabel('Light sensor light1 light').fill('100');
    await page.getByRole('tab', { name: 'Serial monitor' }).click();
    // Bright light: low reading (like the real module).
    await expect
      .poll(async () => {
        const lines = (await page.locator('#serial-log').innerText()).trim().split('\n');
        return Number(lines.at(-1));
      }, { timeout: 10_000 })
      .toBeLessThan(200);
  });

  test('a missing resistor is pointed out in plain words, and the run still starts', async ({ page }) => {
    await setCircuit(page, [['led1', 'led', 0, 230]], [['led1:A', 'uno:13'], ['led1:C', 'uno:GND.1']]);
    await run(page);
    await expect(page.locator('#sim-warnings')).toContainText('LED led1 has no resistor');
    await expect(page.locator('.part[data-id="led1"]')).toHaveClass(/warn/);
  });

  test('select a wire and delete it', async ({ page }) => {
    await setCircuit(page, [['led1', 'led', 0, 230]], [['led1:A', 'uno:13'], ['led1:C', 'uno:GND.1']]);
    const line = page.locator('g.wire').first().locator('.hit');
    const b = (await line.boundingBox())!;
    // Click the middle of the first wire.
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator('#sim-status')).toContainText('Wire from LED led1');
    await page.getByRole('button', { name: 'Delete' }).click();
    const n = await page.evaluate(() => (window as unknown as Win).blockduino.simPanel.canvas.get().wires.length);
    expect(n).toBe(1);
  });
});
