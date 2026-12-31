import { apiFetch } from './apiService';
import { databaseService, type TransferQueueEntry } from './database';

const queue = () => databaseService.getDatabase().transferQueue;
type FlushResult = { sent: number; failed: number; pending: number; failedQueued: number };
let activeFlush: Promise<FlushResult> | null = null;

function networkFailure(error: unknown) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return error instanceof TypeError || /failed to fetch|network|offline/i.test(error instanceof Error ? error.message : String(error));
}

function isTransferQueueEntry(value: unknown): value is TransferQueueEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<TransferQueueEntry>;
  return typeof entry.id === 'string' && entry.id.length > 0
    && typeof entry.tenantId === 'string' && entry.tenantId.length > 0
    && typeof entry.branchId === 'string' && entry.branchId.length > 0
    && typeof entry.endpoint === 'string' && entry.endpoint.length > 0
    && (entry.operation === 'dispatch' || entry.operation === 'receive' || entry.operation === 'resolve')
    && (entry.status === 'pending' || entry.status === 'failed')
    && typeof entry.body === 'object' && entry.body !== null && !Array.isArray(entry.body)
    && typeof entry.attempts === 'number' && Number.isFinite(entry.attempts) && entry.attempts >= 0;
}

async function quarantineInvalidEntry(entry: unknown) {
  const candidate = entry && typeof entry === 'object' ? entry as Partial<TransferQueueEntry> : {};
  if (typeof candidate.id !== 'string' || candidate.id.length === 0) return;
  await queue().update(candidate.id, {
    status: 'failed',
    lastError: 'Invalid offline transfer record; review or remove it before retrying.',
    updatedAt: new Date()
  });
}

export async function queueTransferAction(args: {
  tenantId: string;
  branchId: string;
  operation: TransferQueueEntry['operation'];
  endpoint: string;
  body: Record<string, unknown>;
}) {
  const now = new Date();
  const entry: TransferQueueEntry = {
    id: typeof args.body.id === 'string' ? args.body.id : crypto.randomUUID(),
    tenantId: args.tenantId,
    branchId: args.branchId,
    operation: args.operation,
    endpoint: args.endpoint,
    body: args.body,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now
  };
  await queue().put(entry);
  return entry;
}

export async function submitTransferAction(args: Parameters<typeof queueTransferAction>[0]) {
  const body = { ...args.body, ...(args.operation === 'dispatch' && !args.body.id ? { id: crypto.randomUUID() } : {}) };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await queueTransferAction({ ...args, body });
    return { queued: true };
  }
  try {
    return { queued: false, result: await apiFetch(args.endpoint, { method: 'POST', body: JSON.stringify(body) }) };
  } catch (error) {
    if (!networkFailure(error)) throw error;
    await queueTransferAction({ ...args, body });
    return { queued: true };
  }
}

async function flushTransferQueueInternal(): Promise<FlushResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      sent: 0,
      failed: 0,
      pending: await queue().where('status').equals('pending').count(),
      failedQueued: await queue().where('status').equals('failed').count()
    };
  }
  const entries = await queue().orderBy('createdAt').toArray();
  let sent = 0;
  let failed = 0;
  for (const entry of entries) {
    if (!isTransferQueueEntry(entry)) {
      await quarantineInvalidEntry(entry);
      failed += 1;
      continue;
    }
    if (entry.status !== 'pending') continue;
    try {
      await apiFetch(entry.endpoint, { method: 'POST', body: JSON.stringify(entry.body) });
      await queue().delete(entry.id);
      sent += 1;
    } catch (error) {
      const retryable = networkFailure(error);
      await queue().update(entry.id, {
        status: retryable ? 'pending' : 'failed', attempts: entry.attempts + 1,
        lastError: error instanceof Error ? error.message : 'Transfer could not be synchronized.', updatedAt: new Date()
      });
      if (!retryable) failed += 1;
      if (retryable) break;
    }
  }
  return { sent, failed, pending: await queue().where('status').equals('pending').count(), failedQueued: await queue().where('status').equals('failed').count() };
}

// The browser can emit more than one online event while the connection settles. Keep
// those callbacks on one replay so a queued transfer cannot be submitted twice.
export async function flushTransferQueue(): Promise<FlushResult> {
  if (activeFlush) return activeFlush;
  activeFlush = flushTransferQueueInternal();
  try {
    return await activeFlush;
  } finally {
    activeFlush = null;
  }
}

export async function getTransferQueueSummary() {
  return {
    pending: await queue().where('status').equals('pending').count(),
    failed: await queue().where('status').equals('failed').count()
  };
}

export async function retryFailedTransferQueue() {
  const failed = await queue().where('status').equals('failed').toArray();
  if (failed.length === 0) return { sent: 0, failed: 0, pending: 0, failedQueued: 0 };
  await Promise.all(failed.map((entry) => queue().update(entry.id, {
    status: 'pending',
    lastError: undefined,
    updatedAt: new Date()
  })));
  return flushTransferQueue();
}

export function registerTransferQueueReplay(onChange: () => void) {
  const replay = () => { void flushTransferQueue().then(onChange); };
  window.addEventListener('online', replay);
  return () => window.removeEventListener('online', replay);
}
