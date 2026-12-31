// API Service with automatic authentication
// All API calls automatically include auth headers from the auth store

import { useAuthStore } from '../store/useAuthStore';
import { API_BASE_URL } from './apiConfig';

const API_BASE = API_BASE_URL;

// Helper function to get auth headers
function getAuthHeaders(): HeadersInit {
  const { token } = useAuthStore.getState();
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

// Helper function to get tenant/branch context
function getContext() {
  const { user, selectedBranchId } = useAuthStore.getState();
  return {
    tenantId: user?.tenantId || '',
    branchId: selectedBranchId || user?.branchId || '',
  };
}

// Generic fetch wrapper with auto-auth
export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const request = () => fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers: {
      ...getAuthHeaders(),
      ...options.headers,
    },
  });
  let response = await request();

  // A short-lived access token may expire while the app remains open. Use the
  // refresh token once, then replay the original request with the new token.
  // The refresh endpoint itself uses a direct fetch and is never retried here.
  if ((response.status === 401 || response.status === 403) && endpoint !== '/auth/refresh') {
    const refreshed = await useAuthStore.getState().refreshSession();
    if (refreshed) response = await request();
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed' }));
    // Check for 'message' (standard) or 'error' (backend convention)
    throw new Error(error.message || error.error || `API Error: ${response.status}`);
  }

  return response.json();
}

// ============ AUTH ============

export async function apiLogin(username: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: 'Login failed' }));
    throw new Error(error.message || 'Login failed');
  }
  return res.json();
}

// ============ TENANT REGISTRATION ============

export interface TenantRegistrationRequest {
  organizationName: string;
  businessType: BusinessType;
  adminUsername: string;
  adminPassword: string;
  adminEmail?: string;
}

export type BusinessType = 'textile' | 'grocery' | 'services' | 'general';

export interface TenantRegistrationResponse {
  message: string;
  tenant: { id: string; name: string; businessType: BusinessType };
  branch: { id: string; name: string; businessType: BusinessType };
  user: { id: string; username: string; role: string };
}

export async function apiRegisterTenant(data: TenantRegistrationRequest): Promise<TenantRegistrationResponse> {
  const res = await fetch(`${API_BASE}/tenants/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: 'Registration failed' }));
    throw new Error(error.error || 'Registration failed');
  }
  return res.json();
}

// ============ TENANTS ============

export async function apiGetTenants() {
  return apiFetch<any[]>('/tenants');
}

// ============ CATALOG ============

export type CatalogKind = 'counted' | 'variant' | 'measured' | 'service';

interface CatalogItemInput {
  label: string;
  unit: string;
  barcode: string;
  defaultPriceMinor: number;
}

export interface CatalogItem extends Omit<CatalogItemInput, 'barcode'> {
  productId: string;
  itemId: string;
  name: string;
  kind: CatalogKind;
  barcode: string | null;
  branchPriceMinor: number | null;
}

export function apiGetCatalog(branchId: string) {
  const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
  return apiFetch<CatalogItem[]>(`/catalog${query}`);
}

export function apiCreateCatalogProduct(product: { name: string; kind: CatalogKind; items: CatalogItemInput[] }) {
  return apiFetch<{ id: string }>('/catalog/products', {
    method: 'POST',
    body: JSON.stringify(product),
  });
}

export function apiSetCatalogPrice(itemId: string, priceMinor: number | null, branchId: string) {
  const branch = branchId ? `/branches/${encodeURIComponent(branchId)}` : '';
  return apiFetch<{ priceMinor: number | null }>(`/catalog/items/${encodeURIComponent(itemId)}${branch}/price`, {
    method: 'PUT',
    body: JSON.stringify({ priceMinor }),
  });
}

// ============ BRANCHES ============

export async function apiGetBranches(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any[]>(`/branches/${id}`);
}

// ============ INVOICES ============

export async function apiGetInvoicesByBranch(branchId?: string) {
  const { branchId: contextBranchId } = getContext();
  const id = branchId || contextBranchId;
  return apiFetch<any[]>(`/invoices/branch/${id}`);
}

export async function apiCreateInvoice(invoiceData: {
  customer_name: string;
  amount: number;
  status?: string;
  branch_id?: string;
}) {
  const { tenantId, branchId } = getContext();
  return apiFetch<any>('/invoices', {
    method: 'POST',
    body: JSON.stringify({
      ...invoiceData,
      tenant_id: tenantId,
      branch_id: invoiceData.branch_id || branchId,
    }),
  });
}

// ============ ANALYTICS ============

export async function apiGetAnalyticsRevenueByBranch(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any>(`/analytics/revenue-by-branch/${id}`);
}

/**
 * Shared reporting feed: billing, POS payments/returns, inventory movements,
 * and shift reconciliation, scoped to the selected branch when provided.
 */
export async function apiGetPosSummary(tenantId?: string, branchId?: string) {
  const { tenantId: contextTenantId, branchId: contextBranchId } = getContext();
  const id = tenantId || contextTenantId;
  const selectedBranch = branchId || contextBranchId;
  const query = selectedBranch && selectedBranch !== 'all'
    ? `?branchId=${encodeURIComponent(selectedBranch)}`
    : '';
  return apiFetch<any>(`/analytics/pos-summary/${id}${query}`);
}

export async function apiGetAnalyticsTotalInvoices(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any>(`/analytics/total-invoices/${id}`);
}

export async function apiGetAnalyticsCustomerCount(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any>(`/analytics/customer-count/${id}`);
}

export async function apiGetAnalyticsOverdueRevenue(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any>(`/analytics/overdue-revenue/${id}`);
}

export async function apiGetAnalyticsPendingRevenue(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any>(`/analytics/pending-revenue/${id}`);
}

export async function apiGetAnalyticsMonthlyRevenue(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any>(`/analytics/monthly-revenue/${id}`);
}

// ============ USERS ============

export async function apiGetUsers(tenantId?: string) {
  const { tenantId: contextTenantId } = getContext();
  const id = tenantId || contextTenantId;
  return apiFetch<any[]>(`/users/${id}`);
}

// ============ WORKSPACE (durable Tasks, Staff directory, Feedback) ============
export function apiGetWorkspaceTasks(branchId?: string) {
  const query = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
  return apiFetch<any[]>(`/workspace/tasks${query}`);
}
export function apiCreateWorkspaceTask(task: any) { return apiFetch<any>('/workspace/tasks', { method: 'POST', body: JSON.stringify(task) }); }
export function apiUpdateWorkspaceTask(id: number, updates: any) { return apiFetch<any>(`/workspace/tasks/${id}`, { method: 'PUT', body: JSON.stringify(updates) }); }
export function apiDeleteWorkspaceTask(id: number) { return apiFetch<any>(`/workspace/tasks/${id}`, { method: 'DELETE' }); }
export function apiGetWorkspaceStaff(branchId?: string) { const query = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : ''; return apiFetch<any[]>(`/workspace/staff${query}`); }
export function apiCreateWorkspaceStaff(staff: any) { return apiFetch<any>('/workspace/staff', { method: 'POST', body: JSON.stringify(staff) }); }
export function apiUpdateWorkspaceStaff(id: number, updates: any) { return apiFetch<any>(`/workspace/staff/${id}`, { method: 'PUT', body: JSON.stringify(updates) }); }
export function apiDeleteWorkspaceStaff(id: number) { return apiFetch<any>(`/workspace/staff/${id}`, { method: 'DELETE' }); }
export function apiGetWorkspaceFeedback(branchId?: string) { const query = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : ''; return apiFetch<any[]>(`/workspace/feedback${query}`); }
export function apiCreateWorkspaceFeedback(feedback: any) { return apiFetch<any>('/workspace/feedback', { method: 'POST', body: JSON.stringify(feedback) }); }
export function apiUpdateWorkspaceFeedback(id: number, updates: any) { return apiFetch<any>(`/workspace/feedback/${id}`, { method: 'PUT', body: JSON.stringify(updates) }); }
export function apiDeleteWorkspaceFeedback(id: number) { return apiFetch<any>(`/workspace/feedback/${id}`, { method: 'DELETE' }); }
export function apiSendMessage(message: { channel: 'email' | 'whatsapp' | 'sms'; recipient: string; subject?: string; body: string; branchId?: string }) {
  return apiFetch<any>('/messages/send', { method: 'POST', body: JSON.stringify(message) });
}
export function apiGetMessageDeliveries(branchId?: string) {
  const query = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
  return apiFetch<any[]>(`/messages${query}`);
}

export async function apiCreateUser(userData: {
  username: string;
  password: string;
  role: string;
  branchId?: string;
  name?: string;
  email?: string;
}) {
  const { tenantId, branchId } = getContext();
  return apiFetch<any>('/users', {
    method: 'POST',
    body: JSON.stringify({
      ...userData,
      tenantId: tenantId,
      branchId: userData.branchId || branchId,
    }),
  });
}

// ============ DEPRECATED - Backward compatibility ============
// These functions accept token parameter for backward compatibility
// but the token is ignored - auth is handled automatically

/** @deprecated Use apiGetTenants() instead */
export async function apiGetTenantsLegacy(token: string) {
  return apiGetTenants();
}

/** @deprecated Use apiGetBranches() instead */
export async function apiGetBranchesLegacy(token: string, tenantId: string) {
  return apiGetBranches(tenantId);
}

/** @deprecated Use apiGetInvoicesByBranch() instead */
export async function apiGetInvoicesByBranchLegacy(token: string, branchId: string) {
  return apiGetInvoicesByBranch(branchId);
}

/** @deprecated Use apiGetAnalyticsRevenueByBranch() instead */
export async function apiGetAnalyticsRevenueByBranchLegacy(token: string, tenantId: string) {
  return apiGetAnalyticsRevenueByBranch(tenantId);
}

// ============ AI INSIGHTS ============

export interface AIInsight {
  id: string;
  type: string;
  title: string;
  description: string;
  confidence: number;
  actionable: boolean;
  actionTaken: boolean;
  data?: Record<string, any>;
  createdAt: Date;
}

export interface InsightsResponse {
  success: boolean;
  data: AIInsight[];
  meta: {
    total: number;
    actionable: number;
    generatedAt: string;
  };
}

export interface InsightStatsResponse {
  success: boolean;
  data: {
    total: number;
    byType: Record<string, number>;
    actionable: number;
    completed: number;
    avgConfidence: number;
  };
}

// Get all AI insights
export async function apiGetInsights(branchId?: string): Promise<InsightsResponse> {
  const params = branchId ? `?branch_id=${branchId}` : '';
  return apiFetch<InsightsResponse>(`/insights${params}`);
}

// Get insight statistics
export async function apiGetInsightStats(branchId?: string): Promise<InsightStatsResponse> {
  const params = branchId ? `?branch_id=${branchId}` : '';
  return apiFetch<InsightStatsResponse>(`/insights/stats${params}`);
}

// Refresh insights (force regeneration)
export async function apiRefreshInsights(branchId?: string): Promise<InsightsResponse> {
  const params = branchId ? `?branch_id=${branchId}` : '';
  return apiFetch<InsightsResponse>(`/insights/refresh${params}`, {
    method: 'POST',
  });
}

// Mark an insight as actioned
export async function apiMarkInsightActioned(insightId: string): Promise<{ success: boolean; message: string }> {
  return apiFetch<{ success: boolean; message: string }>(`/insights/${insightId}/action`, {
    method: 'POST',
  });
}
