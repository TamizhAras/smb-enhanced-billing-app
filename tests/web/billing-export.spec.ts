import { expect, test } from '../fixtures/auth';

test.describe('Billing export and PDF UI contracts', () => {
  test('exports the loaded invoice list as CSV', async ({ authenticatedPage: page }) => {
    test.setTimeout(60_000);
    await page.goto('/enhanced-billing');
    await expect(page.getByRole('heading', { name: 'Enhanced Billing' })).toBeVisible({ timeout: 15_000 });
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export', exact: true }).first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('invoices.csv');
  });

  test('downloads a PDF from an invoice row when one is available', async ({ authenticatedPage: page }) => {
    test.setTimeout(60_000);
    await page.goto('/enhanced-billing');
    await expect(page.getByRole('heading', { name: 'Enhanced Billing' })).toBeVisible({ timeout: 15_000 });
    const pdfButton = page.getByTitle('Download PDF').first();
    if (!(await pdfButton.count())) {
      test.info().annotations.push({ type: 'skip', description: 'No invoice is present in the shared fixture.' });
      return;
    }
    const downloadPromise = page.waitForEvent('download');
    await pdfButton.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  });
});
