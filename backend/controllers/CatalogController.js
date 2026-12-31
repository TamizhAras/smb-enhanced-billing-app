import express from 'express';
import { authenticateToken, requireRole, requireTenantAccess } from '../middleware/auth.js';
import { listCatalog, createCatalogProduct, deleteCatalogProduct, setDefaultPrice, setBranchPrice } from '../repositories/CatalogRepository.js';

const router = express.Router();
const kinds = new Set(['counted', 'variant', 'measured', 'service']);
const isPrice = (value) => Number.isInteger(value) && value >= 0 && value <= 2147483647;
const clean = (value) => typeof value === 'string' ? value.trim() : '';

router.use(authenticateToken, requireRole('owner'), requireTenantAccess);

router.get('/', async (req, res, next) => {
  const branchId = req.query.branchId ?? null;
  if (branchId !== null && typeof branchId !== 'string') {
    return res.status(400).json({ error: 'Invalid branch' });
  }
  try {
    res.json(await listCatalog(req.tenantId, branchId));
  } catch (error) {
    next(error);
  }
});

router.post('/products', async (req, res, next) => {
  const { kind } = req.body;
  const name = clean(req.body.name);
  const submittedItems = req.body.items;
  if (!name || name.length > 160 || !kinds.has(kind) ||
      !Array.isArray(submittedItems) || submittedItems.length < 1 || submittedItems.length > 100 ||
      (kind !== 'variant' && submittedItems.length !== 1)) {
    return res.status(400).json({ error: 'Enter a product name, type, and valid set of items' });
  }

  const items = submittedItems.map((item) => ({
    label: kind === 'variant' ? clean(item?.label) : '',
    unit: clean(item?.unit),
    barcode: clean(item?.barcode) || null,
    defaultPriceMinor: item?.defaultPriceMinor
  }));
  if (items.some((item) => (kind === 'variant' && !item.label) || item.label.length > 120 ||
      !item.unit || item.unit.length > 24 || (item.barcode?.length ?? 0) > 80 ||
      !isPrice(item.defaultPriceMinor))) {
    return res.status(400).json({ error: 'Enter a valid label, selling unit, barcode, and price for each item' });
  }
  if (kind === 'variant' && new Set(items.map((item) => item.label.toLowerCase())).size !== items.length) {
    return res.status(400).json({ error: 'Variant labels must be unique within a product' });
  }

  try {
    const productId = await createCatalogProduct(req.tenantId, { name, kind, items });
    res.status(201).json({ id: productId });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'A product name or barcode already exists in this organization' });
    }
    next(error);
  }
});

router.delete('/products/:productId', async (req, res, next) => {
  try {
    const deleted = await deleteCatalogProduct(req.tenantId, req.params.productId);
    if (!deleted) return res.status(404).json({ error: 'Catalog product not found' });
    res.json({ message: 'Catalog product deleted successfully' });
  } catch (error) {
    if (error.code === '23503') {
      return res.status(409).json({ error: 'Catalog product is already used by POS records' });
    }
    next(error);
  }
});

router.put('/items/:itemId/price', async (req, res, next) => {
  const { priceMinor } = req.body;
  if (!isPrice(priceMinor)) return res.status(400).json({ error: 'Enter a valid price' });
  try {
    const updated = await setDefaultPrice(req.tenantId, req.params.itemId, priceMinor);
    if (!updated) return res.status(404).json({ error: 'Catalog item not found' });
    res.json({ priceMinor });
  } catch (error) {
    next(error);
  }
});

router.put('/items/:itemId/branches/:branchId/price', async (req, res, next) => {
  const { priceMinor } = req.body;
  if (priceMinor !== null && !isPrice(priceMinor)) {
    return res.status(400).json({ error: 'Enter a valid price' });
  }
  try {
    const updated = await setBranchPrice(req.tenantId, req.params.branchId, req.params.itemId, priceMinor);
    if (!updated) return res.status(404).json({ error: 'Branch or catalog item not found' });
    res.json({ priceMinor });
  } catch (error) {
    next(error);
  }
});

router.use((error, _req, res, _next) => {
  console.error('Catalog request failed:', error);
  res.status(500).json({ error: 'Catalog request failed' });
});

export default router;
