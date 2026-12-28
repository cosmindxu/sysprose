/**
 * Apply over a syntax error makes the parser's partial reading the model, as the guide says. The page must go on saying
 * so: Validate used to take the parse error away, and Save then stored the reading over the good copy with no word, as
 * Export wrote it.
 */

import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { captureErrors, gotoApp, openTab, shot } from './fixtures';

const GOOD =
  'package Plant {\n    part def Valve {\n        attribute maxPressure = 16;\n    }\n    part def Vessel;\n    part vessel : Vessel;\n}\n';
/** A number changed, and the brace that closes Valve gone: Vessel is read inside Valve. */
const BAD = GOOD.replace('= 16;\n    }', '= 25;');

/** The name of what owns the part definition `Vessel`. */
const vesselOwner = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => {
    const api = (window as unknown as {
      sysml: {
        elementsOfType: (t: string) => { declaredName?: string; ownerId: string | null }[];
        getElement: (id: string) => { declaredName?: string } | undefined;
      };
    }).sysml;
    const vessel = api.elementsOfType('PartDefinition').find((e) => e.declaredName === 'Vessel');
    return vessel?.ownerId ? api.getElement(vessel.ownerId)?.declaredName : undefined;
  });

test('a text with a syntax error applied: the error stays through Validate, Save keeps the good copy, and Save and Export say why', async ({
  page,
}) => {
  const errors = captureErrors(page);
  await gotoApp(page);
  const strip = page.getByTestId('drive-strip');
  const editor = page.getByTestId('text-editor');
  const underEditor = page.locator('.text-editor-diag.error');
  await page.getByTestId('tb-new').click();
  await openTab(page, 'tab-text');
  await editor.fill(GOOD);
  await page.getByTestId('text-apply').click();
  await expect.poll(() => vesselOwner(page)).toBe('Plant');
  await page.getByTestId('tb-save').click();
  await expect(strip).toHaveCount(0);

  // ── Applied over a syntax error: the partial reading is the model, and the error is listed ──
  await editor.fill(BAD);
  await page.getByTestId('text-apply').click();
  await expect.poll(() => vesselOwner(page)).toBe('Valve');
  await expect(underEditor).not.toHaveCount(0);
  const message = (await underEditor.first().innerText()).replace(/^error\s*/i, '');

  // ── Validate and Check leave it, under the editor and in Problems ──
  for (const button of ['tb-validate', 'tb-check']) {
    await page.getByTestId(button).click();
    await openTab(page, 'tab-problems');
    await expect(page.locator('.problems-list')).toContainText(message);
    await openTab(page, 'tab-text');
    await expect(underEditor.first()).toContainText(message);
  }

  // ── Save stores nothing and says why; Export writes the reading and says what it is ──
  await page.getByTestId('tb-save').click();
  await expect(strip).toHaveAttribute('data-status', 'info');
  await expect(strip).toContainText(
    /Not saved in this browser: the model is only what could be read of a text with a syntax error at line \d+\./,
  );
  await shot(page, 'partial-reading-not-saved');
  const download = page.waitForEvent('download');
  await page.getByTestId('tb-export').click();
  await page.getByTestId('tb-export-sysml').click();
  expect(readFileSync((await (await download).path())!, 'utf8')).toContain('part def Vessel;');
  await expect(strip).toContainText(
    /Exported, but the model is only what could be read of a text with a syntax error at line \d+\./,
  );

  // ── The page asks before it goes, and the browser still holds the good model ──
  let asked = 0;
  page.on('dialog', (d) => {
    asked++;
    void d.accept();
  });
  await page.reload();
  expect(asked, 'the work is not saved').toBe(1);
  await expect(page.getByTestId('explorer')).toBeVisible();
  await page.getByTestId('tb-open').click();
  await page.locator('[data-testid="project-pick"][data-name="Plant"]').click();
  await expect.poll(() => vesselOwner(page)).toBe('Plant');

  expect(errors, `console/page errors: ${errors.join(' | ')}`).toHaveLength(0);
});
