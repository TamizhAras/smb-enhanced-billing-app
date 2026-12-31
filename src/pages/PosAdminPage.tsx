import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { apiFetch } from '../lib/apiService';
import { flushTransferQueue, getTransferQueueSummary, registerTransferQueueReplay, retryFailedTransferQueue, submitTransferAction } from '../lib/transferQueue';
import { useAuthStore } from '../store/useAuthStore';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';

type Settings = { discountLimit: number; partialPayments: boolean; upiId: string; crossBranchReturns: boolean };
type BranchData = {
  items: { id: string; name: string; label: string; kind: string; unit: string; stock: number }[];
  settings: Settings;
  registers: { id: string; name: string; revokedAt: string | null }[];
  movements: { id: string; name: string; label: string | null; operator: string; change: string; balance: string | null; reason: string | null; needsReview: boolean; approvedBy: string | null }[];
  stockReports: { id: string; itemId: string; itemName: string; itemKind: string; observedQuantityMilli: string | null; reason: string; state: 'open' | 'resolved' | 'rejected'; reviewNote: string | null; createdAt: string; reportedBy: string; reviewedBy: string | null }[];
  shifts: { id: string; name: string; payload: { closed: string; openingMinor: number; cashSalesMinor: number; cashRefundsMinor?: number; upiSalesMinor: number; cashAdjustmentsMinor: number; countedMinor: number; reason: string | null } }[];
  returns: { id: string; name: string; state: 'cash_refunded' | 'upi_refunded' | 'credit_issued' | 'review' | 'rejected'; refundMethod?: string; approvedBy?: string; payload: { receiptNumber?: string; reason: string; cashMinor?: number; itemId?: string; quantityMilli?: number } }[];
  transfers: { id: string; sourceBranchId: string; targetBranchId: string; sourceBranchName: string; targetBranchName: string; itemId: string; name: string; label: string | null; quantityMilli: string; receivedQuantityMilli: string; state: 'dispatched' | 'disputed' | 'received' | 'resolved' | 'cancelled'; reason: string; resolution: string | null }[];
};

const select = 'rounded-md border border-gray-300 bg-white px-3 py-2';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function BranchOperations({ branchId, owner, branches }: { branchId: string; owner: boolean; branches: { id: string; name: string }[] }) {
  const { user } = useAuthStore();
  const endpoint = '/pos/branches/' + encodeURIComponent(branchId);
  const [data, setData] = useState<BranchData>();
  const [settings, setSettings] = useState<Settings>();
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [itemId, setItemId] = useState('');
  const [operation, setOperation] = useState('delivery');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [reviewInputs, setReviewInputs] = useState<Record<string, { itemId: string; quantity: string; refundMethod: 'cash' | 'upi'; upiVerified: boolean }>>({});
  const [stockReportNotes, setStockReportNotes] = useState<Record<string, string>>({});
  const [transferTarget, setTransferTarget] = useState('');
  const [transferItem, setTransferItem] = useState('');
  const [transferQuantity, setTransferQuantity] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferReceipts, setTransferReceipts] = useState<Record<string, { quantity: string; reason: string }>>({});
  const [queueSummary, setQueueSummary] = useState({ pending: 0, failed: 0 });

  async function refreshQueue() { setQueueSummary(await getTransferQueueSummary()); }

  useEffect(() => {
    let current = true;
    apiFetch<BranchData>(endpoint + '/admin').then((result) => {
      if (!current) return;
      setData({ ...result, stockReports: result.stockReports || [] });
      setSettings(result.settings);
      localStorage.setItem('smb-pos-admin:' + branchId, JSON.stringify(result));
    }).catch((error: Error) => {
      if (!current) return;
      const cached = localStorage.getItem('smb-pos-admin:' + branchId);
      if (cached) {
        try {
          const result = JSON.parse(cached) as BranchData;
          setData({ ...result, stockReports: result.stockReports || [] }); setSettings(result.settings); setFailure('Offline: showing the last cached branch data.');
        } catch { setFailure(error.message); }
      } else setFailure(error.message);
    });
    void flushTransferQueue().then(refreshQueue);
    const unregister = registerTransferQueueReplay(refreshQueue);
    return () => { current = false; unregister(); };
  }, [endpoint, revision]);

  async function write(path: string, method: string, body: object, message: string) {
    setBusy(true);
    setFeedback('');
    setFailure('');
    try {
      await apiFetch(endpoint + path, { method, body: JSON.stringify(body) });
      setFeedback(message);
      setRevision((value) => value + 1);
      return true;
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not save the change.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveStock(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{1,10}(?:\.\d{1,3})?$/.test(quantity.trim())) {
      setFailure('Enter a quantity with up to three decimal places.');
      return;
    }
    const [whole, decimals = ''] = quantity.trim().split('.');
    const saved = await write('/stock/' + encodeURIComponent(itemId), 'POST',
      { quantityMilli: Number(whole) * 1000 + Number(decimals.padEnd(3, '0')), kind: operation, reason }, 'Stock recorded.');
    if (saved) { setQuantity(''); setReason(''); }
  }

  async function approveReturn(event: FormEvent, entry: BranchData['returns'][number]) {
    event.preventDefault();
    const input = reviewInputs[entry.id] || { itemId: '', quantity: '', refundMethod: 'cash' as const, upiVerified: false };
    if (!input.itemId || !/^\d{1,10}(?:\.\d{1,3})?$/.test(input.quantity.trim())) {
      setFailure('Select the returned item and enter a valid quantity.');
      return;
    }
    const [whole, decimals = ''] = input.quantity.trim().split('.');
    const saved = await write('/returns/' + encodeURIComponent(entry.id) + '/approve', 'POST', {
      itemId: input.itemId,
      quantityMilli: Number(whole) * 1000 + Number(decimals.padEnd(3, '0')),
      sellable: true,
      refundMethod: input.refundMethod,
      upiVerified: input.refundMethod === 'upi' && input.upiVerified,
      reason: entry.payload.reason
    }, 'Return approved and reconciled.');
    if (saved) setReviewInputs((current) => { const next = { ...current }; delete next[entry.id]; return next; });
  }

  async function reviewStockReport(event: FormEvent, report: BranchData['stockReports'][number], state: 'resolved' | 'rejected') {
    event.preventDefault();
    const note = stockReportNotes[report.id]?.trim() || '';
    if (!note) { setFailure('Enter a review note for this stock report.'); return; }
    const saved = await write('/stock-reports/' + encodeURIComponent(report.id), 'PATCH', { state, note },
      state === 'resolved' ? 'Stock report resolved.' : 'Stock report rejected.');
    if (saved) setStockReportNotes((current) => { const next = { ...current }; delete next[report.id]; return next; });
  }

  async function dispatchTransfer(event: FormEvent) {
    event.preventDefault();
    if (!transferTarget || !transferItem || !/^\d{1,10}(?:\.\d{1,3})?$/.test(transferQuantity.trim()) || !transferReason.trim()) {
      setFailure('Select a target and item, then enter quantity and reason.');
      return;
    }
    const [whole, decimals = ''] = transferQuantity.trim().split('.');
    const saved = await transferWrite('/transfers', 'dispatch', {
      targetBranchId: transferTarget, itemId: transferItem,
      quantityMilli: Number(whole) * 1000 + Number(decimals.padEnd(3, '0')), reason: transferReason.trim()
    }, 'Transfer dispatched or queued for reconnect.');
    if (saved) { setTransferQuantity(''); setTransferReason(''); }
  }

  async function receiveTransfer(event: FormEvent, transfer: BranchData['transfers'][number]) {
    event.preventDefault();
    const input = transferReceipts[transfer.id] || { quantity: '', reason: '' };
    if (!/^\d{1,10}(?:\.\d{1,3})?$/.test(input.quantity.trim())) { setFailure('Enter the quantity received.'); return; }
    const [whole, decimals = ''] = input.quantity.trim().split('.');
    const saved = await transferWrite('/transfers/' + encodeURIComponent(transfer.id) + '/receive', 'receive', {
      receivedQuantityMilli: Number(whole) * 1000 + Number(decimals.padEnd(3, '0')), reason: input.reason.trim()
    }, 'Transfer receipt recorded or queued for reconnect.');
    if (saved) setTransferReceipts((current) => { const next = { ...current }; delete next[transfer.id]; return next; });
  }

  async function resolveTransfer(event: FormEvent, transfer: BranchData['transfers'][number]) {
    event.preventDefault();
    const input = transferReceipts[transfer.id] || { quantity: '', reason: '' };
    const resolution = input.quantity as 'shortage_accepted' | 'write_off';
    if (!['shortage_accepted', 'write_off'].includes(resolution) || !input.reason.trim()) { setFailure('Choose a resolution and record a reason.'); return; }
    const saved = await transferWrite('/transfers/' + encodeURIComponent(transfer.id) + '/resolve', 'resolve', { resolution, reason: input.reason.trim() }, 'Transfer discrepancy resolved or queued for reconnect.');
    if (saved) setTransferReceipts((current) => { const next = { ...current }; delete next[transfer.id]; return next; });
  }

  async function transferWrite(path: string, operation: 'dispatch' | 'receive' | 'resolve', body: Record<string, unknown>, message: string) {
    setBusy(true); setFeedback(''); setFailure('');
    try {
      const result = await submitTransferAction({ tenantId: user?.tenantId || '', branchId, operation, endpoint: endpoint + path, body });
      setFeedback(result.queued ? 'Transfer saved offline and will retry when connected.' : message);
      setRevision((value) => value + 1);
      await refreshQueue();
      return true;
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not save the transfer.');
      return false;
    } finally { setBusy(false); }
  }

  async function retryFailedTransfers() {
    setBusy(true); setFeedback(''); setFailure('');
    try {
      const result = await retryFailedTransferQueue();
      await refreshQueue();
      setFeedback(result.failedQueued > 0
        ? 'Some transfers still need review.'
        : result.pending > 0
          ? 'Transfers are queued and will retry when connected.'
          : 'Failed transfers were retried.');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not retry failed transfers.');
    } finally { setBusy(false); }
  }

  if (!data || !settings) return failure ? <p role="alert" className="text-red-700">{failure}</p> : <p role="status">Loading branch POS…</p>;
  const item = data.items.find((entry) => entry.id === itemId);

  return (
    <div className="space-y-5">
      {feedback && <p role="status" className="text-sm text-green-800">{feedback}</p>}
      {failure && <p role="alert" className="text-sm text-red-700">{failure}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="space-y-3 p-5">
          <h2 className="text-lg font-semibold">Receive or count stock</h2>
          <form className="grid gap-3" onSubmit={saveStock}>
            <label className="grid gap-1 text-sm">Catalog item
              <select className={select} value={itemId} onChange={(event) => setItemId(event.target.value)} required>
                <option value="">Select an item</option>
                {data.items.filter((entry) => entry.kind !== 'service').map((entry) =>
                  <option key={entry.id} value={entry.id}>{entry.name}{entry.label && ' · ' + entry.label} ({entry.stock} {entry.unit})</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">Operation
              <select className={select} value={operation} onChange={(event) => setOperation(event.target.value)}>
                <option value="delivery">Receive a delivery</option><option value="count">Set a physical stock count</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">Quantity {item && '(' + item.unit + ')'}
              <Input value={quantity} onChange={(event) => setQuantity(event.target.value)} inputMode="decimal" required />
            </label>
            <label className="grid gap-1 text-sm">Reason
              <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required />
            </label>
            <Button type="submit" disabled={busy}>Save stock movement</Button>
          </form>
        </Card>
        <Card className="space-y-3 p-5">
          <h2 className="text-lg font-semibold">Checkout policies</h2>
          <form className="grid gap-3" onSubmit={(event) => {
            event.preventDefault();
            void write('/settings', 'PUT', settings, 'POS policies saved.');
          }}>
            <label className="grid gap-1 text-sm">Cashier discount limit (%) · 0 disables discounts
              <Input type="number" min={0} max={100} value={settings.discountLimit} onChange={(event) =>
                setSettings({ ...settings, discountLimit: Number(event.target.value) })} required disabled={!owner || busy} />
            </label>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" checked={settings.partialPayments} onChange={(event) =>
                setSettings({ ...settings, partialPayments: event.target.checked })} disabled={!owner || busy} />
              Allow balances for registered customers
            </label>
            <label className="grid gap-1 text-sm">Merchant UPI ID
              <Input value={settings.upiId} onChange={(event) => setSettings({ ...settings, upiId: event.target.value })}
                disabled={!owner || busy} maxLength={100} />
            </label>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" checked={settings.crossBranchReturns} onChange={(event) =>
                setSettings({ ...settings, crossBranchReturns: event.target.checked })} disabled={!owner || busy} />
              Allow returns from another branch (saved for review)
            </label>
            {owner && <Button type="submit" disabled={busy}>Save policies</Button>}
          </form>
        </Card>
      </div>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Registers</h2>
        {data.registers.length === 0 && <p className="text-sm text-gray-600">No registers authorized for this branch.</p>}
        {data.registers.map((register) => (
          <div key={register.id} className="flex items-center justify-between border-b border-gray-100 py-2 text-sm">
            <span>{register.name} · {register.revokedAt ? 'Revoked' : 'Authorized'}</span>
            {!register.revokedAt && <Button size="sm" variant="outline" disabled={busy} onClick={() => {
              if (window.confirm('Revoke ' + register.name + '? It will stop syncing when it next connects.')) {
                void write('/registers/' + encodeURIComponent(register.id) + '/revoke', 'PATCH', {}, 'Register revoked.');
              }
            }}>Revoke</Button>}
          </div>
        ))}
      </Card>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Recent stock movements</h2>
        {data.movements.length === 0 && <p className="text-sm text-gray-600">No stock movements recorded.</p>}
        {data.movements.map((movement) => (
          <div key={movement.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-2 text-sm">
            <span>{movement.name}{movement.label && ' · ' + movement.label} · {movement.operator}
              {movement.approvedBy && ' · Approved by ' + movement.approvedBy}</span>
            <span>{Number(movement.change) > 0 ? '+' : ''}{Number(movement.change)} · {movement.balance === null ? 'Inventory item unavailable' : 'Balance ' + Number(movement.balance)}
              {movement.needsReview && <strong className="ml-2 text-amber-800">Review{movement.reason && ' · ' + movement.reason}</strong>}
              {!movement.needsReview && movement.reason && ' · ' + movement.reason}
            </span>
          </div>
        ))}
      </Card>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Cashier stock reports</h2>
        {data.stockReports.length === 0 && <p className="text-sm text-gray-600">No cashier stock reports recorded.</p>}
        {data.stockReports.map((report) => (
          <div key={report.id} className="border-b border-gray-100 py-2 text-sm">
            <div className="font-medium">{report.itemName} · {report.state} · Reported by {report.reportedBy}</div>
            <div>{report.reason}{report.observedQuantityMilli !== null && ` · Observed ${Number(report.observedQuantityMilli) / 1000}`}</div>
            {report.reviewNote && <div className="text-gray-600">{report.reviewNote}{report.reviewedBy && ` · ${report.reviewedBy}`}</div>}
            {report.state === 'open' && <form className="mt-2 grid gap-2 md:grid-cols-3" onSubmit={(event) => void reviewStockReport(event, report, 'resolved')}>
              <Input value={stockReportNotes[report.id] || ''} onChange={(event) => setStockReportNotes({ ...stockReportNotes, [report.id]: event.target.value })} placeholder="Review note" maxLength={300} required />
              <Button type="submit" size="sm" disabled={busy}>Resolve report</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
                const note = stockReportNotes[report.id]?.trim() || '';
                if (!note) { setFailure('Enter a review note for this stock report.'); return; }
                void write('/stock-reports/' + encodeURIComponent(report.id), 'PATCH', { state: 'rejected', note }, 'Stock report rejected.');
              }}>Reject report</Button>
            </form>}
          </div>
        ))}
      </Card>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Closed shifts</h2>
        {data.shifts.length === 0 && <p className="text-sm text-gray-600">No closed shifts synced.</p>}
        {data.shifts.map(({ id, name, payload }) => {
          const expected = payload.openingMinor + payload.cashSalesMinor + payload.cashAdjustmentsMinor - (payload.cashRefundsMinor ?? 0);
          const variance = payload.countedMinor - expected;
          return <div key={id} className="border-b border-gray-100 py-2 text-sm">
            <div className="font-medium">{name} · {new Date(payload.closed).toLocaleString('en-IN')}</div>
            <div>Expected {money.format(expected / 100)} · Counted {money.format(payload.countedMinor / 100)}
              {' · '}UPI {money.format(payload.upiSalesMinor / 100)}</div>
            {variance !== 0 && <div className="text-amber-800">Difference {money.format(variance / 100)} · {payload.reason}</div>}
          </div>;
        })}
      </Card>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Returns</h2>
        {data.returns.length === 0 && <p className="text-sm text-gray-600">No returns synced.</p>}
        {data.returns.map((entry) => {
          const input = reviewInputs[entry.id] || { itemId: entry.payload.itemId || '', quantity: entry.payload.quantityMilli ? String(entry.payload.quantityMilli / 1000) : '', refundMethod: 'cash' as const, upiVerified: false };
          return <div key={entry.id} className="border-b border-gray-100 py-2 text-sm">
            <div className="font-medium">{entry.name} · {entry.state === 'review' ? 'Needs review' : entry.state === 'upi_refunded' ? 'UPI refunded' : entry.state === 'credit_issued' ? 'Credit issued' : entry.state === 'rejected' ? 'Rejected' : 'Cash refunded'}</div>
            <div>{entry.payload.receiptNumber || 'Receipt unavailable'} · {entry.payload.reason}
              {entry.state !== 'review' && entry.state !== 'rejected' && ' · ' + money.format((entry.payload.cashMinor ?? 0) / 100)}</div>
            {entry.state === 'review' && <form className="mt-2 grid gap-2 rounded border border-amber-200 bg-amber-50 p-2 md:grid-cols-4" onSubmit={(event) => void approveReturn(event, entry)}>
              <select className={select} value={input.itemId} onChange={(event) => setReviewInputs({ ...reviewInputs, [entry.id]: { ...input, itemId: event.target.value } })} required>
                <option value="">Returned item</option>
                {data.items.filter((candidate) => candidate.kind !== 'service').map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}{candidate.label && ' · ' + candidate.label}</option>)}
              </select>
              <Input value={input.quantity} onChange={(event) => setReviewInputs({ ...reviewInputs, [entry.id]: { ...input, quantity: event.target.value } })} placeholder="Quantity" inputMode="decimal" required />
              <select className={select} value={input.refundMethod} onChange={(event) => setReviewInputs({ ...reviewInputs, [entry.id]: { ...input, refundMethod: event.target.value as 'cash' | 'upi' } })}>
                <option value="cash">Cash refund</option><option value="upi">UPI refund</option>
              </select>
              {input.refundMethod === 'upi' && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={input.upiVerified} onChange={(event) => setReviewInputs({ ...reviewInputs, [entry.id]: { ...input, upiVerified: event.target.checked } })} required />UPI sent</label>}
              <Button type="submit" size="sm" disabled={busy}>Approve return</Button>
            </form>}
          </div>;
        })}
      </Card>
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Branch transfers</h2>
        {(queueSummary.pending > 0 || queueSummary.failed > 0) && <div className="flex flex-wrap items-center gap-3 text-sm text-amber-800">
          <p role="status">Offline transfer queue: {queueSummary.pending} pending{queueSummary.failed ? ' · ' + queueSummary.failed + ' failed review' : ''}</p>
          {queueSummary.failed > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => void retryFailedTransfers()}>Retry failed transfers</Button>}
        </div>}
        <form className="grid gap-3 rounded border border-gray-200 p-3 md:grid-cols-4" onSubmit={(event) => void dispatchTransfer(event)}>
          <select className={select} value={transferTarget} onChange={(event) => setTransferTarget(event.target.value)} required>
            <option value="">Target branch</option>
            {branches.filter((branch) => branch.id !== branchId).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          <select className={select} value={transferItem} onChange={(event) => setTransferItem(event.target.value)} required>
            <option value="">Catalog item</option>
            {data.items.filter((entry) => entry.kind !== 'service' && !entry.id.startsWith('inventory:')).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.label && ' · ' + entry.label}</option>)}
          </select>
          <Input value={transferQuantity} onChange={(event) => setTransferQuantity(event.target.value)} placeholder="Quantity" inputMode="decimal" required />
          <Input value={transferReason} onChange={(event) => setTransferReason(event.target.value)} placeholder="Dispatch reason" maxLength={300} required />
          <Button type="submit" disabled={busy}>Dispatch stock</Button>
        </form>
        {data.transfers.length === 0 && <p className="text-sm text-gray-600">No branch transfers recorded.</p>}
        {data.transfers.map((transfer) => {
          const input = transferReceipts[transfer.id] || { quantity: '', reason: '' };
          return <div key={transfer.id} className="border-b border-gray-100 py-2 text-sm">
            <div className="font-medium">{transfer.name}{transfer.label && ' · ' + transfer.label} · {transfer.sourceBranchName} → {transfer.targetBranchName}</div>
            <div>{Number(transfer.quantityMilli) / 1000} sent · {Number(transfer.receivedQuantityMilli) / 1000} received · {transfer.state} · {transfer.reason}</div>
            {transfer.targetBranchId === branchId && transfer.state === 'dispatched' && <form className="mt-2 grid gap-2 md:grid-cols-3" onSubmit={(event) => void receiveTransfer(event, transfer)}>
              <Input value={input.quantity} onChange={(event) => setTransferReceipts({ ...transferReceipts, [transfer.id]: { ...input, quantity: event.target.value } })} placeholder="Received quantity" inputMode="decimal" required />
              <Input value={input.reason} onChange={(event) => setTransferReceipts({ ...transferReceipts, [transfer.id]: { ...input, reason: event.target.value } })} placeholder="Receipt/discrepancy reason" maxLength={300} />
              <Button type="submit" size="sm" disabled={busy}>Record receipt</Button>
            </form>}
            {transfer.targetBranchId === branchId && transfer.state === 'disputed' && <form className="mt-2 grid gap-2 md:grid-cols-3" onSubmit={(event) => void resolveTransfer(event, transfer)}>
              <select className={select} value={input.quantity} onChange={(event) => setTransferReceipts({ ...transferReceipts, [transfer.id]: { ...input, quantity: event.target.value } })} required>
                <option value="">Resolve discrepancy</option><option value="shortage_accepted">Accept shortage</option><option value="write_off">Write off damage</option>
              </select>
              <Input value={input.reason} onChange={(event) => setTransferReceipts({ ...transferReceipts, [transfer.id]: { ...input, reason: event.target.value } })} placeholder="Resolution reason" maxLength={300} required />
              <Button type="submit" size="sm" disabled={busy}>Resolve transfer</Button>
            </form>}
          </div>;
        })}
      </Card>
    </div>
  );
}

export function PosAdminPage() {
  const { user, branches } = useAuthStore();
  const [selected, setSelected] = useState('');
  if (!user || !['owner', 'manager'].includes(user.role)) return <Navigate to="/dashboard" replace />;
  const owner = user.role === 'owner';
  const branchId = owner ? selected || user.branchId || branches[0]?.id : user.branchId;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">POS Operations</h1>
        {owner && <label className="flex items-center gap-2 text-sm">Branch
          <select className={select} value={branchId || ''} onChange={(event) => setSelected(event.target.value)}>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>}
      </header>
      {branchId ? <BranchOperations key={branchId} branchId={branchId} owner={owner} branches={branches} /> : <p>No branch is assigned.</p>}
    </div>
  );
}
