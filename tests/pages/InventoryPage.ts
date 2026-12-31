import { expect, type Page } from '@playwright/test';

export class InventoryPage {
  readonly searchInput;

  constructor(private readonly page: Page) {
    this.searchInput = page.getByPlaceholder('Search items...');
  }

  async goto() {
    await this.page.goto('/inventory');
    await expect(this.page.getByRole('heading', { name: 'Inventory Management' })).toBeVisible();
  }

  async expectLoaded() {
    await expect(this.page.getByText('Total Items', { exact: true })).toBeVisible();
    await expect(this.page.getByText('Total Value', { exact: true })).toBeVisible();
    await expect(this.page.getByText(/Failed to load|request failed/i)).toHaveCount(0);
  }
}
