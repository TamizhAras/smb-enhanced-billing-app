import { expect, test } from '../fixtures/auth';

test.describe('Branch Management UI mutation workflow', () => {
  test('creates, edits, and deletes an isolated branch fixture', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const initialName = `UI branch ${suffix}`;
    const editedName = `UI branch edited ${suffix}`;
    let branchId: string | undefined;

    await page.goto('/branches');
    await expect(page.getByRole('heading', { name: 'Branch Management' })).toBeVisible();
    try {
      await page.locator('#branch-name').fill(initialName);
      await page.locator('#branch-type').selectOption('retail');
      const createResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().includes('/api/branches')
      );
      await page.getByRole('button', { name: 'Create Branch', exact: true }).click();
      const createdResponse = await createResponse;
      const createdBody = await createdResponse.json();
      expect(createdResponse.status()).toBe(201);
      branchId = createdBody.id;
      await expect(page.getByText(`Branch "${initialName}" created successfully!`)).toBeVisible();

      const branchRow = page.getByRole('row').filter({ hasText: initialName });
      await expect(branchRow).toBeVisible();
      await branchRow.getByTitle('Edit branch').click();
      const editingRow = page.getByRole('row').filter({ has: page.locator('input[placeholder="Branch type"]') });
      await editingRow.locator('input[type="text"]').first().fill(editedName);
      await editingRow.locator('input[placeholder="Branch type"]').fill('warehouse');
      await editingRow.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('row').filter({ hasText: editedName })).toBeVisible();

      page.once('dialog', (dialog) => void dialog.accept());
      await page.getByRole('row').filter({ hasText: editedName }).getByTitle('Delete branch').click();
      await expect(page.getByRole('row').filter({ hasText: editedName })).toHaveCount(0);
      branchId = undefined;
    } finally {
      if (branchId) {
        const token = await page.evaluate(() => {
          const raw = sessionStorage.getItem('smb_session');
          return raw ? atob(JSON.parse(atob(raw))._t) : null;
        });
        await request.delete(`/api/branches/${branchId}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          failOnStatusCode: false
        }).catch(() => undefined);
      }
    }
  });
});
