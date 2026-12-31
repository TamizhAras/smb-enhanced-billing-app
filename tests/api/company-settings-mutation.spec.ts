import { expect, test } from '@playwright/test';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Company settings contracts', () => {
  test('persists owner company and communication settings with tenant scope', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const beforeResponse = await request.get('/api/company/settings', { headers });
    expect(beforeResponse.ok(), await beforeResponse.text()).toBeTruthy();
    const before = (await beforeResponse.json()).data;
    const changedName = uniqueRunName('Automation settings');
    const changedCommunication = {
      ...(before.communicationSettings || {}),
      enableEmailNotifications: true,
      enableWhatsAppManual: false,
      automationMarker: changedName
    };
    try {
      const updated = await request.put('/api/company/settings', {
        headers,
        data: { companyName: changedName, companyAddress: 'Automation address', communicationSettings: changedCommunication }
      });
      expect(updated.ok(), await updated.text()).toBeTruthy();
      const saved = (await updated.json()).data;
      expect(saved.companyName).toBe(changedName);
      expect(saved.companyAddress).toBe('Automation address');
      expect(saved.communicationSettings).toEqual(expect.objectContaining({ automationMarker: changedName }));

      const communication = await request.put('/api/company/settings/communication', {
        headers,
        data: { communicationSettings: { ...changedCommunication, enableSMSNotifications: true } }
      });
      expect(communication.ok(), await communication.text()).toBeTruthy();
      expect((await communication.json()).data.communicationSettings).toEqual(expect.objectContaining({ enableSMSNotifications: true }));

      const read = await request.get('/api/company/settings', { headers });
      expect((await read.json()).data.companyName).toBe(changedName);
      expect((await request.put('/api/company/settings', { headers, data: { defaultTaxRate: 101 } })).status()).toBe(400);
    } finally {
      const restored = await request.put('/api/company/settings', { headers, data: before });
      expect(restored.ok(), await restored.text()).toBeTruthy();
    }
  });
});
