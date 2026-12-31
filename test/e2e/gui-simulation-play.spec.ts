/**
 * Play goes from the end of one wait to the end of the next: the clock stops where a state is left, and nowhere between.
 */
import { test, expect } from '@playwright/test';
import { captureErrors, gotoApp, openTab } from './fixtures';

const MACHINE = `package Demo {
  state def Lights {
    entry; then red;
    state red;
    state green;
    state blue;
    transition first red accept after 20 [s] then green;
    transition first green accept after 30 [s] then blue;
  }
}
`;

test('Play goes from wait to wait, and stops where there is none', async ({ page }) => {
  const errors = captureErrors(page);
  await gotoApp(page);
  await openTab(page, 'tab-text');
  await page.getByTestId('text-editor').fill(MACHINE);
  await page.getByTestId('text-apply').click();

  await openTab(page, 'tab-simulation');
  await page.getByTestId('sim-start').click();
  await expect(page.getByTestId('sim-active')).toContainText('red');
  await expect(page.getByTestId('sim-clock-step')).toBeVisible();
  await expect(page.getByTestId('sim-next-wait')).toBeVisible();

  await page.getByTestId('sim-play').click();
  await expect(page.getByTestId('sim-active')).toContainText('blue');
  await expect(page.getByTestId('sim-play')).toContainText('Play');
  await expect(page.getByTestId('sim-next-wait')).toHaveCount(0);

  // The start and the end of each wait: far fewer samples than the 50 s would have ticks of a second.
  await expect(page.getByTestId('sim-index')).toHaveText('2');
  expect(errors).toEqual([]);
});
