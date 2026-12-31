import { test, expect } from '@playwright/test';

test.describe('Durable workspace persistence', () => {
  test('persists staff, task, and feedback through the API', async ({ request }) => {
    test.skip(process.env.E2E_MUTATIONS !== '1', 'mutation tests require E2E_MUTATIONS=1');
    const login = await request.post('/api/auth/login', { data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' } });
    expect(login.ok()).toBeTruthy();
    const session = await login.json();
    const headers = { Authorization: `Bearer ${session.token}` };
    const branches = await (await request.get(`/api/branches/${session.user.tenantId}`, { headers })).json();
    const branch = branches[0];
    const suffix = Date.now();
    let staff: any; let task: any; let feedback: any;
    try {
      const staffResponse = await request.post('/api/workspace/staff', { headers, data: { name: `API workspace staff ${suffix}`, role: 'staff', branchId: branch.id, permissions: { tasks: true } } });
      expect(staffResponse.status()).toBe(201); staff = await staffResponse.json();
      const taskResponse = await request.post('/api/workspace/tasks', { headers, data: { title: `API workspace task ${suffix}`, type: 'other', priority: 'low', status: 'pending', dueDate: new Date(Date.now() + 86400000).toISOString(), branchId: branch.id, assignedTo: staff.id, assignedToName: staff.name } });
      expect(taskResponse.status()).toBe(201); task = await taskResponse.json();
      const feedbackResponse = await request.post('/api/workspace/feedback', { headers, data: { customerId: `workspace-customer-${suffix}`, customerName: 'API workspace customer', rating: 5, sentiment: 'positive', feedbackDate: new Date().toISOString(), responseMethod: 'survey', branchId: branch.id, tags: ['api'] } });
      expect(feedbackResponse.status()).toBe(201); feedback = await feedbackResponse.json();
      const tasks = await (await request.get(`/api/workspace/tasks?branchId=${encodeURIComponent(branch.id)}`, { headers })).json();
      expect(tasks.some((row: any) => row.id === task.id)).toBeTruthy();
      const feedbackRows = await (await request.get(`/api/workspace/feedback?branchId=${encodeURIComponent(branch.id)}`, { headers })).json();
      expect(feedbackRows.some((row: any) => row.id === feedback.id)).toBeTruthy();
    } finally {
      if (feedback) await request.delete(`/api/workspace/feedback/${feedback.id}`, { headers });
      if (task) await request.delete(`/api/workspace/tasks/${task.id}`, { headers });
      if (staff) await request.delete(`/api/workspace/staff/${staff.id}`, { headers });
    }
  });
});
