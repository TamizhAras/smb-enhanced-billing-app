import { expect, type Page } from '@playwright/test';

export class CatalogPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto('/catalog');
    await expect(this.page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();
  }

  async expectLoaded() {
    await expect(this.page.getByText('Catalog request failed')).toHaveCount(0);
    await expect(this.page.getByRole('heading', { name: 'Catalog prices' })).toBeVisible();
  }
}
