/**
 * The Problems tab's filter by class: a duplicate name (language) and a violated
 * requirement (design) are listed with their class, one class can be hidden from
 * the keyboard, and what is hidden is said, an error by name.
 */

import { test, expect } from '@playwright/test';
import { captureErrors, gotoApp, openTab, shot } from './fixtures';

const MODEL = `package Filtered {
  part def A { attribute m : ScalarValues::Real = 30.0; }
  part def Twice;
  part def Twice;
  requirement heavy { subject x : A; require constraint { x.m <= 25.0 } }
  part broken : ;
}`;

test('Problems are filtered by class, and what is hidden is said', async ({ page }) => {
  const errors = captureErrors(page);
  await gotoApp(page);
  await openTab(page, 'tab-text');
  await page.getByTestId('text-editor').fill(MODEL);
  await page.getByTestId('text-apply').click();
  await openTab(page, 'tab-problems');

  const rows = page.getByTestId('problem-row');
  const language = page.getByRole('button', { name: /^language \d+ finding/ });
  const design = page.getByRole('button', { name: /^design \d+ finding/ });
  const hidden = page.getByTestId('problems-hidden');
  await expect(rows.filter({ hasText: 'constraint-violation' })).toHaveAttribute('data-concern', 'design');
  await expect(rows.filter({ hasText: 'Duplicate name' }).first().getByTestId('problem-concern')).toHaveText('language');
  await expect(hidden).toHaveText('');
  const total = await rows.count();
  const tabLabel = `Problems (${total})`;
  await expect(page.getByTestId('tab-problems')).toHaveText(tabLabel);

  // Hidden from the keyboard: only the design is listed, and the errors left out are named.
  await language.focus();
  await page.keyboard.press('Space');
  await expect(language).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-testid="problem-row"][data-concern="language"]')).toHaveCount(0);
  const left = await rows.count();
  expect(left).toBeGreaterThan(0);
  await expect(hidden).toContainText(`${total - left} of ${total} findings hidden by the filter`);
  await expect(page.getByTestId('problems-hidden-errors')).toContainText('(language)');
  await expect(page.getByTestId('tab-problems')).toHaveText(tabLabel);
  await shot(page, 'problems-filter-light');
  await page.getByTestId('tb-theme').click();
  await shot(page, 'problems-filter-dark');

  // Another tab and back keeps the filter; with every class off the list says so.
  await openTab(page, 'tab-checks');
  await openTab(page, 'tab-problems');
  await expect(language).toHaveAttribute('aria-pressed', 'false');
  for (const c of ['method', 'design', 'tool']) await page.locator(`[data-testid="problems-filter-toggle"][data-concern="${c}"]`).click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId('problems-all-hidden')).toContainText(`${total} findings, all hidden`);
  await expect(page.getByText('No problems detected.')).toHaveCount(0);

  await page.getByTestId('problems-show-all').click();
  await expect(rows).toHaveCount(total);
  await expect(language).toBeFocused();

  // A reload lists everything again.
  await design.click();
  await expect(design).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await openTab(page, 'tab-problems');
  await expect(design).toHaveAttribute('aria-pressed', 'true');

  expect(errors, `console errors:\n${errors.join('\n')}`).toEqual([]);
});
