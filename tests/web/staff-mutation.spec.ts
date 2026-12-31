import { expect, test } from '../fixtures/auth';

async function deleteIndexedStaff(page: import('@playwright/test').Page, email: string) {
  await page.evaluate((email) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('SMBDatabase');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction('staff', 'readwrite');
      const store = transaction.objectStore('staff');
      const cursorRequest = store.openCursor();
      cursorRequest.onerror = () => reject(cursorRequest.error);
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        if (cursor.value?.email === email) cursor.delete();
        cursor.continue();
      };
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
  }), email);
}

test.describe('Staff UI mutation workflow', () => {
  test('creates, deactivates, reactivates, and persists a staff member', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const name = `E2E staff ${Date.now()}`;
    const email = `e2e-staff-${Date.now()}@example.invalid`;
    try {
      await page.goto('/staff');
      await expect(page.getByRole('heading', { name: 'Staff Management' })).toBeVisible();
      await page.getByRole('button', { name: 'Add Staff Member' }).click();
      await page.getByPlaceholder('Enter full name').fill(name);
      await page.getByPlaceholder('Enter email address').fill(email);
      await page.getByPlaceholder('Enter phone number').fill(`902${Date.now().toString().slice(-7)}`);
      await page.getByRole('combobox').selectOption('manager');
      await page.getByRole('button', { name: 'Add Staff', exact: true }).click();

      const card = page.locator('div.border.border-gray-200.rounded-lg.p-4').filter({ hasText: name }).first();
      await expect(card).toContainText(email);
      await expect(card).toContainText('Manager');

      await card.getByRole('button').nth(1).click();
      await expect(page.getByText(name, { exact: true }).last()).toBeVisible();
      const inactiveSection = page.locator('div').filter({ has: page.getByText('Inactive Staff', { exact: false }) }).first();
      await expect(inactiveSection).toContainText(email);
      await page.getByRole('button', { name: 'Reactivate' }).click();
      // The page handler persists the IndexedDB update asynchronously; wait
      // for the active list to reflect it before exercising reload persistence.
      await expect(page.getByRole('heading', { name: /Active Staff \(1\)/ })).toBeVisible();

      await page.reload();
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
      await expect(page.locator('div.border.border-gray-200.rounded-lg.p-4').filter({ hasText: name }).first()).toContainText('Manager');
    } finally {
      await deleteIndexedStaff(page, email);
    }
  });
});
