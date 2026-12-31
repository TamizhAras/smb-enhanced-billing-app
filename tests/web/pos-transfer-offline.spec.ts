import { expect, test } from '../fixtures/auth';

async function clearTransferQueue(page: import('@playwright/test').Page) {
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('SMBDatabase');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('transferQueue')) {
          db.close();
          resolve();
          return;
        }
        const transaction = db.transaction('transferQueue', 'readwrite');
        transaction.objectStore('transferQueue').clear();
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
  });
}

async function readTransferQueue(page: import('@playwright/test').Page) {
  return page.evaluate(() => new Promise<Array<{ status: string; operation: string; body: { reason?: string }; lastError?: string }>>((resolve, reject) => {
    const request = indexedDB.open('SMBDatabase');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('transferQueue', 'readonly');
      const getAll = transaction.objectStore('transferQueue').getAll();
      getAll.onsuccess = () => { db.close(); resolve(getAll.result); };
      getAll.onerror = () => { db.close(); reject(getAll.error); };
    };
  }));
}

async function injectTransferQueueEntry(page: import('@playwright/test').Page, entry: Record<string, unknown>) {
  await page.evaluate((value) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('SMBDatabase');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('transferQueue', 'readwrite');
      transaction.objectStore('transferQueue').put(value);
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  }), entry);
}

test.describe('POS offline transfer queue', () => {
  test('persists a dispatch offline and replays it after reconnect', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const reason = `Offline transfer ${Date.now()}`;
    await page.context().setOffline(false);
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    const card = page.getByRole('heading', { name: 'Branch transfers' }).locator('..');
    await expect(card).toBeVisible();
    await clearTransferQueue(page);

    await card.locator('select').nth(0).selectOption({ index: 1 });
    await card.locator('select').nth(1).selectOption({ index: 1 });
    await card.getByPlaceholder('Quantity').fill('1');
    await card.getByPlaceholder('Dispatch reason').fill(reason);

    let allowReplay = false;
    await page.route('**/api/pos/branches/*/transfers', (route) => allowReplay
      ? route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'offline-replay', state: 'dispatched' })
      })
      : route.abort('failed'));
    try {
      await page.context().setOffline(true);
      await card.getByRole('button', { name: 'Dispatch stock' }).click();
      await expect(page.getByText('Transfer saved offline and will retry when connected.')).toBeVisible();

      const queued = await readTransferQueue(page);
      expect(queued).toEqual([expect.objectContaining({ status: 'pending', operation: 'dispatch', body: expect.objectContaining({ reason }) })]);

      // A browser reload represents the register being restarted while the transfer API is unavailable.
      // The dev server can still deliver the app shell, while IndexedDB must retain the queue.
      await page.context().setOffline(false);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Branch transfers' })).toBeVisible();
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(1);

      allowReplay = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(0);
    } finally {
      await page.context().setOffline(false);
      await clearTransferQueue(page).catch(() => undefined);
      await page.unroute('**/api/pos/branches/*/transfers').catch(() => undefined);
    }
  });

  test('surfaces a permanent replay failure and retries it explicitly', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    await page.context().setOffline(false);
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    const card = page.getByRole('heading', { name: 'Branch transfers' }).locator('..');
    await expect(card).toBeVisible();
    await clearTransferQueue(page);

    const reason = `Permanent transfer retry ${Date.now()}`;
    let allowRetry = false;
    await page.route('**/api/pos/branches/*/transfers', (route) => allowRetry
      ? route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'retry-success', state: 'dispatched' }) })
      : route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Transfer rejected for review' }) }));
    try {
      await card.locator('select').nth(0).selectOption({ index: 1 });
      await card.locator('select').nth(1).selectOption({ index: 1 });
      await card.getByPlaceholder('Quantity').fill('1');
      await card.getByPlaceholder('Dispatch reason').fill(reason);

      await page.context().setOffline(true);
      await card.getByRole('button', { name: 'Dispatch stock' }).click();
      await expect(page.getByText('Transfer saved offline and will retry when connected.')).toBeVisible();
      expect((await readTransferQueue(page))[0]).toEqual(expect.objectContaining({ status: 'pending', body: expect.objectContaining({ reason }) }));

      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(page.getByText(/Offline transfer queue: .*failed review/)).toBeVisible();
      expect((await readTransferQueue(page))[0]).toEqual(expect.objectContaining({ status: 'failed', body: expect.objectContaining({ reason }) }));

      allowRetry = true;
      await page.getByRole('button', { name: 'Retry failed transfers' }).click();
      await expect(page.getByText('Failed transfers were retried.')).toBeVisible();
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(0);
    } finally {
      await page.context().setOffline(false);
      await clearTransferQueue(page).catch(() => undefined);
      await page.unroute('**/api/pos/branches/*/transfers').catch(() => undefined);
    }
  });

  test('replays queued transfers in order and retains only the failed action', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    await page.context().setOffline(false);
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    const card = page.getByRole('heading', { name: 'Branch transfers' }).locator('..');
    await expect(card).toBeVisible();
    await clearTransferQueue(page);

    const firstReason = `Ordered transfer success ${Date.now()}`;
    const secondReason = `Ordered transfer failure ${Date.now()}`;
    let replayCalls = 0;
    let allowRetry = false;
    await page.route('**/api/pos/branches/*/transfers', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      replayCalls += 1;
      if (replayCalls === 1 || allowRetry) {
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'ordered-success', state: 'dispatched' }) });
      } else {
        await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Second transfer rejected for review' }) });
      }
    });
    try {
      await card.locator('select').nth(0).selectOption({ index: 1 });
      await card.locator('select').nth(1).selectOption({ index: 1 });
      await card.getByPlaceholder('Quantity').fill('1');
      await card.getByPlaceholder('Dispatch reason').fill(firstReason);

      await page.context().setOffline(true);
      await card.getByRole('button', { name: 'Dispatch stock' }).click();
      await expect(page.getByText('Transfer saved offline and will retry when connected.')).toBeVisible();
      await card.getByPlaceholder('Quantity').fill('1');
      await card.getByPlaceholder('Dispatch reason').fill(secondReason);
      await card.getByRole('button', { name: 'Dispatch stock' }).click();
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(2);

      await page.context().setOffline(false);
      await expect(page.getByText(/Offline transfer queue: .*failed review/)).toBeVisible();
      const remaining = await readTransferQueue(page);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]).toEqual(expect.objectContaining({
        status: 'failed',
        body: expect.objectContaining({ reason: secondReason })
      }));
      expect(replayCalls).toBe(2);

      allowRetry = true;
      await card.getByRole('button', { name: 'Retry failed transfers' }).click();
      await expect(page.getByText('Failed transfers were retried.')).toBeVisible();
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(0);
    } finally {
      await page.context().setOffline(false);
      await clearTransferQueue(page).catch(() => undefined);
      await page.unroute('**/api/pos/branches/*/transfers').catch(() => undefined);
    }
  });

  test('retains a server conflict for review instead of retrying it automatically', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    await page.context().setOffline(false);
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    const card = page.getByRole('heading', { name: 'Branch transfers' }).locator('..');
    await expect(card).toBeVisible();
    await clearTransferQueue(page);

    const reason = `Conflicting offline transfer ${Date.now()}`;
    let allowRetry = false;
    let replayCalls = 0;
    await page.route('**/api/pos/branches/*/transfers', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      replayCalls += 1;
      return route.fulfill(allowRetry
        ? { status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'conflict-retry', state: 'dispatched' }) }
        : { status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Transfer payload conflicts with an existing dispatch' }) });
    });
    try {
      await card.locator('select').nth(0).selectOption({ index: 1 });
      await card.locator('select').nth(1).selectOption({ index: 1 });
      await card.getByPlaceholder('Quantity').fill('1');
      await card.getByPlaceholder('Dispatch reason').fill(reason);
      await page.context().setOffline(true);
      await card.getByRole('button', { name: 'Dispatch stock' }).click();
      await expect(page.getByText('Transfer saved offline and will retry when connected.')).toBeVisible();

      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(page.getByText(/Offline transfer queue: .*failed review/)).toBeVisible();
      const conflicted = (await readTransferQueue(page))[0];
      expect(conflicted).toEqual(expect.objectContaining({
        status: 'failed',
        body: expect.objectContaining({ reason }),
        lastError: expect.stringContaining('Transfer payload conflicts')
      }));
      expect(replayCalls).toBe(1);

      allowRetry = true;
      await page.getByRole('button', { name: 'Retry failed transfers' }).click();
      await expect(page.getByText('Failed transfers were retried.')).toBeVisible();
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(0);
      expect(replayCalls).toBe(2);
    } finally {
      await page.context().setOffline(false);
      await clearTransferQueue(page).catch(() => undefined);
      await page.unroute('**/api/pos/branches/*/transfers').catch(() => undefined);
    }
  });

  test('keeps a transfer pending when connectivity drops during replay', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    await page.context().setOffline(false);
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    const card = page.getByRole('heading', { name: 'Branch transfers' }).locator('..');
    await expect(card).toBeVisible();
    await clearTransferQueue(page);

    const reason = `Transient replay outage ${Date.now()}`;
    let replayCalls = 0;
    let allowReplay = false;
    await page.route('**/api/pos/branches/*/transfers', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      replayCalls += 1;
      return allowReplay
        ? route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'transient-retry', state: 'dispatched' }) })
        : route.abort('failed');
    });
    try {
      await card.locator('select').nth(0).selectOption({ index: 1 });
      await card.locator('select').nth(1).selectOption({ index: 1 });
      await card.getByPlaceholder('Quantity').fill('1');
      await card.getByPlaceholder('Dispatch reason').fill(reason);
      await page.context().setOffline(true);
      await card.getByRole('button', { name: 'Dispatch stock' }).click();
      await expect(page.getByText('Transfer saved offline and will retry when connected.')).toBeVisible();

      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(async () => (await readTransferQueue(page))[0]?.status).toBe('pending');
      expect((await readTransferQueue(page))[0]).toEqual(expect.objectContaining({
        status: 'pending',
        body: expect.objectContaining({ reason })
      }));
      expect(replayCalls).toBe(1);

      allowReplay = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect.poll(async () => (await readTransferQueue(page)).length).toBe(0);
      expect(replayCalls).toBe(2);
    } finally {
      await page.context().setOffline(false);
      await clearTransferQueue(page).catch(() => undefined);
      await page.unroute('**/api/pos/branches/*/transfers').catch(() => undefined);
    }
  });

  test('quarantines a malformed persisted transfer instead of crashing replay', async ({ authenticatedPage: page }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    await page.context().setOffline(false);
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    await clearTransferQueue(page);
    try {
      await injectTransferQueueEntry(page, {
        id: `malformed-transfer-${Date.now()}`,
        tenantId: 'malformed-tenant',
        branchId: 'malformed-branch',
        operation: 'dispatch',
        endpoint: '',
        body: [],
        status: 'pending',
        attempts: 0,
        createdAt: new Date(),
        updatedAt: new Date()
      });

      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(page.getByText(/Offline transfer queue: .*failed review/)).toBeVisible();
      const quarantined = (await readTransferQueue(page))[0];
      expect(quarantined).toEqual(expect.objectContaining({
        status: 'failed',
        lastError: expect.stringContaining('Invalid offline transfer record')
      }));
    } finally {
      await clearTransferQueue(page).catch(() => undefined);
    }
  });
});
