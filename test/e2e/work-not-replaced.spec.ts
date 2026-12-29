/**
 * Work is not replaced without a word: two projects of one name, two tabs on one project, text typed and not applied. And what
 * the app says without being asked: whether the model is saved, and what is wrong with it, by keyboard too.
 */
import { test, expect, type Page } from '@playwright/test';
import { captureErrors, findElementId, gotoApp, openTab, selectElementById, type SysmlSdk } from './fixtures';

interface Sdk extends SysmlSdk {
  create(eClass: string, opts: { declaredName?: string; ownerId?: string | null }): { id: string };
}

const partNames = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const api = (window as unknown as { sysml: Sdk }).sysml;
    return api.elementsOfType('PartDefinition').filter((e) => !e.id.startsWith('stdlib:')).map((e) => e.declaredName ?? '');
  });
const addPart = (page: Page, name: string): Promise<unknown> =>
  page.evaluate((n) => {
    const api = (window as unknown as { sysml: Sdk }).sysml;
    return api.create('PartDefinition', { declaredName: n, ownerId: api.elementsOfType('Package').find((p) => !p.id.startsWith('stdlib:'))!.id }).id;
  }, name);

test('two tabs on one project: the second Save asks before it puts its older copy over the first', async ({ context }) => {
  const [tab1, tab2] = [await context.newPage(), await context.newPage()];
  const errors = [captureErrors(tab1), captureErrors(tab2)];
  await gotoApp(tab1);
  await expect(tab1.getByTestId('save-state')).toHaveText('Not saved');
  await tab1.getByTestId('tb-save').click();
  await expect(tab1.getByTestId('save-state')).toHaveText('Saved in this browser');

  // The sample, saved from another tab that never opened the stored copy.
  await gotoApp(tab2);
  await addPart(tab2, 'FromTab2');
  await expect(tab2.getByTestId('save-state')).toHaveText('Unsaved changes');
  await tab2.getByTestId('tb-save').click();
  await expect(tab2.getByTestId('save-over-replace')).toBeVisible();
  await expect(tab2.getByTestId('save-state')).toHaveText('Unsaved changes');
  await tab2.getByTestId('save-over-replace').click();
  await expect(tab2.getByTestId('save-state')).toHaveText('Saved in this browser');

  await addPart(tab1, 'FromTab1');
  await tab1.getByTestId('tb-save').click();
  await expect(tab1.getByTestId('drive-strip')).toContainText('was saved from another tab or window');
  await tab1.getByTestId('save-over-rename').click();
  await expect(tab1.getByTestId('save-state')).toHaveText('Saved in this browser');
  for (const e of errors) expect(e).toEqual([]);
});

async function placePart(page: Page): Promise<void> {
  await page.locator('[data-testid="palette-tool"][data-kind="PartUsage"]').first().click();
  await page.locator('.react-flow__pane').click({ position: { x: 30, y: 30 } });
  await expect(page.getByTestId('tb-undo')).toBeEnabled();
}

test('text typed and not applied survives a box placed, and Undo gives it back with Redo', async ({ page }) => {
  await gotoApp(page);
  await placePart(page);
  await openTab(page, 'tab-text');
  const editor = page.getByTestId('text-editor');
  await expect(page.getByText('in sync with model')).toBeVisible();
  // The box placed is in the text before anything is typed.
  await expect.poll(async () => (await editor.inputValue()).match(/part (?!def)/g)?.length ?? 0).toBeGreaterThan(0);
  const text = await editor.inputValue();
  await editor.fill(`${text}\npackage Typed {\n    part def TypedPart;\n}\n`);
  await page.getByTestId('tb-undo').click();
  await expect(editor).toHaveValue(text);
  await expect(page.getByTestId('drive-strip')).toContainText('Redo brings it back');
  await page.getByTestId('tb-redo').click();
  await expect(editor).toHaveValue(/TypedPart/);

  await placePart(page);
  await expect.poll(() => partNames(page)).toContain('TypedPart');
  await expect(editor).toHaveValue(/TypedPart/);
});

test('a requirement made with the buttons is judged by its Formula, and its row is reached by keyboard', async ({ page }) => {
  const errors = captureErrors(page);
  await gotoApp(page);
  const root = await findElementId(page, 'Package', 'VehicleModel');
  const [m, c] = await page.evaluate((owner) => {
    const api = (window as unknown as { sysml: Sdk }).sysml;
    const r = api.create('RequirementUsage', { declaredName: 'lightReq', ownerId: owner });
    return [
      api.create('AttributeUsage', { declaredName: 'm', ownerId: r.id }).id,
      api.create('ConstraintUsage', { declaredName: 'limit', ownerId: r.id }).id,
    ];
  }, root);
  await selectElementById(page, m!);
  await page.getByLabel('Value', { exact: true }).fill('5.0');
  await selectElementById(page, c!);
  await expect(page.getByLabel('Value', { exact: true })).toHaveCount(0);
  await page.getByLabel('Formula').fill('m < 4.0');
  await page.getByLabel('Formula').press('Enter');
  await page.getByTestId('tb-validate').click();
  await openTab(page, 'tab-problems');
  const row = page.getByTestId('problem-row').filter({ hasText: 'm < 4.0' }).first();
  await expect(row).toBeVisible();
  await selectElementById(page, m!);
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Formula')).toHaveValue('m < 4.0');
  expect(errors).toEqual([]);
});
