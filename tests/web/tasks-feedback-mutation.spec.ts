import { expect, test } from '../fixtures/auth';

async function deleteIndexedRecords(page: import('@playwright/test').Page, storeName: string, field: string, value: string) {
  await page.evaluate(({ storeName, field, value }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('SMBDatabase');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const cursorRequest = store.openCursor();
      cursorRequest.onerror = () => reject(cursorRequest.error);
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        if (cursor.value?.[field] === value) cursor.delete();
        cursor.continue();
      };
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => reject(transaction.error);
    };
  }), { storeName, field, value });
}

test.describe('Local WebApp task and feedback workflows', () => {
  test('creates, transitions, and persists a task in IndexedDB', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const title = `E2E task ${Date.now()}`;
    try {
      await page.goto('/tasks');
      await expect(page.getByRole('heading', { name: 'Task Management' })).toBeVisible();
      await page.getByRole('button', { name: 'New Task' }).click();
      await page.getByPlaceholder('Task title').fill(title);
      await page.getByPlaceholder('Description (optional)').fill('Automation persistence check');
      await page.getByRole('button', { name: 'Create Task' }).click();
      await expect(page.getByText(title, { exact: true })).toBeVisible();

      const taskCard = page.locator('div').filter({ hasText: title }).filter({ has: page.locator('select') }).first();
      await taskCard.locator('select').last().selectOption('in-progress');
      await expect(taskCard.getByText('in progress').first()).toBeVisible();
      await page.reload();
      await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
      await expect(page.getByText('in progress').first()).toBeVisible();
    } finally {
      await deleteIndexedRecords(page, 'tasks', 'title', title);
    }
  });

  test('creates, searches, and marks feedback as responded in IndexedDB', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const customerName = `E2E feedback ${Date.now()}`;
    try {
      await page.goto('/feedback');
      await expect(page.getByRole('heading', { name: 'Customer Feedback' })).toBeVisible();
      await page.getByRole('button', { name: 'Add Feedback' }).first().click();
      await page.getByPlaceholder('Enter customer name').fill(customerName);
      await page.getByPlaceholder("Customer's feedback comment...").fill('Automation feedback persistence check');
      await page.getByRole('button', { name: 'Add Feedback' }).last().click();
      await expect(page.getByText(customerName, { exact: true }).first()).toBeVisible();

      await page.getByPlaceholder('Search feedback by customer name, phone, or comment...').fill(customerName);
      await expect(page.getByText('Automation feedback persistence check').first()).toBeVisible();
      await page.getByRole('button', { name: 'Mark Responded' }).first().click();
      await expect(page.getByText('Responded').first()).toBeVisible();
    } finally {
      await deleteIndexedRecords(page, 'feedbacks', 'customerName', customerName);
    }
  });
});
