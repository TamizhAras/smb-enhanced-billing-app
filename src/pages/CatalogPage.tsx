import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { apiCreateCatalogProduct, apiGetCatalog, apiSetCatalogPrice } from '../lib/apiService';
import type { CatalogItem, CatalogKind } from '../lib/apiService';
import { useAuthStore } from '../store/useAuthStore';

const kinds: Record<CatalogKind, string> = {
  counted: 'Counted product',
  variant: 'Product with variants',
  measured: 'Measured product',
  service: 'Service',
};

const blankItem = { label: '', unit: '', barcode: '', price: '' };
const priceFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const selectStyle = 'rounded-md border border-gray-300 bg-white px-3 py-2';

function toMinorUnits(value: string) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Enter a price with up to two decimal places.');
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (amount > 2147483647) throw new Error('Enter a smaller price.');
  return amount;
}

function PriceEditor({ item, branchId, onSaved }: { item: CatalogItem; branchId: string; onSaved: () => void }) {
  const [price, setPrice] = useState(((item.branchPriceMinor ?? item.defaultPriceMinor) / 100).toFixed(2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(useDefault = false) {
    setBusy(true);
    setError('');
    try {
      await apiSetCatalogPrice(item.itemId, useDefault ? null : toMinorUnits(price), branchId);
      if (useDefault) setPrice((item.defaultPriceMinor / 100).toFixed(2));
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the price.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-1" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={`Price for ${item.name} ${item.label}`}
          inputMode="decimal"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          disabled={busy}
          required
          className="w-28"
        />
        <Button type="submit" size="sm" disabled={busy}>Save</Button>
        {branchId && item.branchPriceMinor !== null && (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void save(true)}>
            Use default
          </Button>
        )}
      </div>
      {branchId && <p className="text-xs text-gray-500">
        {item.branchPriceMinor === null ? 'Uses default' : 'Branch override'} · Default {priceFormat.format(item.defaultPriceMinor / 100)}
      </p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  );
}

function OwnerCatalog() {
  const branches = useAuthStore((state) => state.branches);
  const [branchId, setBranchId] = useState('');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CatalogKind>('counted');
  const [draft, setDraft] = useState([{ ...blankItem }]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    let current = true;
    apiGetCatalog(branchId).then((data) => {
      if (!current) return;
      setItems(data);
      setLoadError('');
    }).catch((err: Error) => {
      if (current) setLoadError(err.message);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [branchId, revision]);

  const reload = () => setRevision((value) => value + 1);
  const updateItem = (index: number, field: keyof typeof blankItem, value: string) => {
    setDraft((previous) => previous.map((item, position) => position === index ? { ...item, [field]: value } : item));
  };

  async function createProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaveError('');
    setSaving(true);
    try {
      await apiCreateCatalogProduct({
        name,
        kind,
        items: draft.map(({ price, ...item }) => ({ ...item, defaultPriceMinor: toMinorUnits(price) })),
      });
      setName('');
      setDraft([{ ...blankItem }]);
      reload();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not create the product.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-gray-900">Catalog</h1>
        <p className="text-sm text-gray-600">Create products once and set prices for each branch.</p>
      </header>
      <Card className="p-5">
        <form onSubmit={createProduct} className="space-y-4">
          <h2 className="text-lg font-semibold">Add catalog product</h2>
          <fieldset disabled={saving} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">Product name
                <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={160} required />
              </label>
              <label className="grid gap-1 text-sm">Product type
                <select className={selectStyle} value={kind} onChange={(event) => {
                  setKind(event.target.value as CatalogKind);
                  setDraft([{ ...blankItem }]);
                }}>
                  {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
            {draft.map((item, index) => (
              <div key={index} className="grid gap-3 rounded-md border border-gray-200 p-3 sm:grid-cols-2 lg:grid-cols-4">
                {kind === 'variant' && (
                  <label className="grid gap-1 text-sm">Variant {index + 1}
                    <Input value={item.label} placeholder="Blue / M" onChange={(event) => updateItem(index, 'label', event.target.value)} maxLength={120} required />
                  </label>
                )}
                <label className="grid gap-1 text-sm">Selling unit
                  <Input value={item.unit} placeholder={kind === 'measured' ? 'kg or metre' : 'piece'} onChange={(event) => updateItem(index, 'unit', event.target.value)} maxLength={24} required />
                </label>
                <label className="grid gap-1 text-sm">Barcode (optional)
                  <Input value={item.barcode} onChange={(event) => updateItem(index, 'barcode', event.target.value)} maxLength={80} />
                </label>
                <label className="grid gap-1 text-sm">Default price (₹)
                  <Input value={item.price} inputMode="decimal" onChange={(event) => updateItem(index, 'price', event.target.value)} required />
                </label>
              </div>
            ))}
            {kind === 'variant' && (
              <div className="flex gap-2">
                <Button type="button" variant="outline" disabled={draft.length >= 100} onClick={() => setDraft((previous) => [...previous, { ...blankItem }])}>Add variant</Button>
                {draft.length > 1 && <Button type="button" variant="outline" onClick={() => setDraft((previous) => previous.slice(0, -1))}>Remove last variant</Button>}
              </div>
            )}
            <Button type="submit" disabled={saving}>{saving ? 'Adding…' : 'Add product'}</Button>
          </fieldset>
          {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
        </form>
      </Card>

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Catalog prices</h2>
          <label className="flex items-center gap-2 text-sm">
            Price list
            <select className={selectStyle} value={branchId} onChange={(event) => {
              setLoading(true);
              setLoadError('');
              setBranchId(event.target.value);
            }}>
              <option value="">Organization defaults</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
        </div>
        {loading && <p role="status" className="text-sm text-gray-600">Loading catalog…</p>}
        {!loading && loadError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">
          {loadError}<Button type="button" variant="outline" size="sm" onClick={reload}>Try again</Button>
        </div>}
        {!loading && !loadError && items.length === 0 && <p className="text-sm text-gray-600">No catalog products yet.</p>}
        {!loading && !loadError && items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 text-gray-600">
                <tr><th className="py-2 pr-4">Item</th><th className="py-2 pr-4">Unit</th><th className="py-2">Price (₹)</th></tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.itemId} className="border-b border-gray-100">
                    <td className="py-3 pr-4">
                      <div className="font-medium">{item.name}{item.label && ` · ${item.label}`}</div>
                      <div className="text-xs text-gray-500">{kinds[item.kind]}{item.barcode && ` · ${item.barcode}`}</div>
                    </td>
                    <td className="py-3 pr-4">{item.unit}</td>
                    <td className="py-3">
                      <PriceEditor key={`${branchId}:${item.defaultPriceMinor}:${item.branchPriceMinor}`} item={item} branchId={branchId} onSaved={reload} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function CatalogPage() {
  const user = useAuthStore((state) => state.user);
  if (user?.role !== 'owner') return <Navigate to="/dashboard" replace />;
  return <OwnerCatalog key={user.tenantId} />;
}
