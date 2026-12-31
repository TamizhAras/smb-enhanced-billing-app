import { expect, type Page } from '@playwright/test';

export class BillingPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto('/enhanced-billing');
    await expect(this.page.getByRole('heading', { name: 'Enhanced Billing' })).toBeVisible();
  }

  async expectLoaded() {
    await expect(this.page.getByText(/Failed to load|request failed/i)).toHaveCount(0);
  }

  async expectInvoicesTab() {
    await expect(this.page.getByText('Total Invoices', { exact: true }).first()).toBeVisible();
  }

  async expectPaymentsTab() {
    await expect(this.page.getByRole('heading', { name: 'Recent Payments' })).toBeVisible();
  }

  async expectAnalyticsTab() {
    await expect(this.page.getByRole('heading', { name: 'Monthly Revenue' })).toBeVisible();
  }

  async openTab(name: 'Invoices' | 'Payments' | 'Analytics' | 'Settings') {
    await this.page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  }
}
