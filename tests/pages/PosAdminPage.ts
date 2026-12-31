import { expect, type Page } from '@playwright/test';

export class PosAdminPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto('/pos-admin');
    await expect(this.page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
  }

  async expectLoaded() {
    await expect(this.page.getByRole('heading', { name: 'Checkout policies' })).toBeVisible();
    await expect(this.page.getByRole('heading', { name: 'Registers' })).toBeVisible();
    await expect(this.page.getByText(/Failed to load POS data|Could not load/i)).toHaveCount(0);
  }
}
