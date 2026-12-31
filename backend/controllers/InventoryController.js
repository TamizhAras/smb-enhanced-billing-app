import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { authenticateToken } from '../middleware/auth.js';
import { InventoryRepository } from '../repositories/InventoryRepository.js';
import { getDb } from '../models/db.js';

const router = express.Router();
const inventoryRepo = new InventoryRepository();

function enforceInventoryBranchAccess(req, res, item) {
  const canAccessAllBranches = req.user.role === 'owner' || req.user.role === 'admin';
  if (!canAccessAllBranches && item.branch_id !== req.user.branchId) {
    res.status(403).json({ error: 'Inventory item is outside your assigned branch' });
    return false;
  }
  return true;
}

function inventoryBranchScope(req, res, next) {
  const { branch } = req.query;
  const { role, branchId, tenantId } = req.user;
  if (branch !== undefined && (typeof branch !== 'string' || !branch.trim())) {
    return res.status(400).json({ error: 'Invalid inventory branch' });
  }
  const canViewAllBranches = role === 'owner' || role === 'admin';
  const selectedBranch = branch || branchId;
  if (!tenantId || (!canViewAllBranches && (!branchId || selectedBranch !== branchId || selectedBranch === 'all'))) {
    return res.status(403).json({ error: 'Inventory is only available for your assigned branch' });
  }
  req.inventoryBranch = selectedBranch || 'all';
  next();
}

// Get inventory items for the requested branch
router.get('/', authenticateToken, inventoryBranchScope, async (req, res) => {
  try {
    const items = await inventoryRepo.findAll(req.user.tenantId, req.inventoryBranch);
    
    res.json(items);
  } catch (error) {
    console.error('Error fetching inventory:', error);
    res.status(500).json({ error: 'Failed to fetch inventory items' });
  }
});

// Get single inventory item
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const { id } = req.params;
    
    const item = await inventoryRepo.findById(id, tenantId);
    
    if (!item) {
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    if (!enforceInventoryBranchAccess(req, res, item)) return;
    
    res.json(item);
  } catch (error) {
    console.error('Error fetching inventory item:', error);
    res.status(500).json({ error: 'Failed to fetch inventory item' });
  }
});

// Create inventory item
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { tenantId, branchId, role } = req.user;
    const { 
      name, 
      sku, 
      category, 
      quantity, 
      min_stock_level, 
      cost_price, 
      selling_price,
      branch_id // Optional: admin can specify branch
    } = req.body;

    // Validation
    if (!name || !sku || !category) {
      return res.status(400).json({ 
        error: 'Missing required fields: name, sku, category' 
      });
    }

    // Check if SKU already exists
    const existingSku = await inventoryRepo.findBySku(sku, tenantId);
    if (existingSku) {
      return res.status(409).json({ 
        error: 'SKU already exists',
        existingItem: existingSku
      });
    }

    // Determine target branch
    let targetBranchId = branchId;
    if (branch_id && (role === 'admin' || role === 'owner')) {
      targetBranchId = branch_id;
    }
    const branch = await getDb().query('SELECT id FROM branches WHERE id = $1 AND tenant_id = $2', [targetBranchId, tenantId]);
    if (!branch.rowCount) return res.status(400).json({ error: 'Branch is not part of this organization' });

    const inventoryData = {
      id: uuidv4(),
      tenant_id: tenantId,
      branch_id: targetBranchId,
      name,
      sku,
      category,
      quantity: quantity || 0,
      min_stock_level: min_stock_level || 0,
      cost_price: cost_price || 0,
      selling_price: selling_price || 0
    };

    const newItem = await inventoryRepo.create(inventoryData);
    
    res.status(201).json(newItem);
  } catch (error) {
    console.error('Error creating inventory item:', error);
    res.status(500).json({ error: 'Failed to create inventory item' });
  }
});

// Update inventory item
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const { id } = req.params;
    const updates = req.body;

    // Check if item exists
    const existingItem = await inventoryRepo.findById(id, tenantId);
    if (!existingItem) {
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    if (!enforceInventoryBranchAccess(req, res, existingItem)) return;

    // If updating SKU, check for duplicates
    if (updates.sku && updates.sku !== existingItem.sku) {
      const existingSku = await inventoryRepo.findBySku(updates.sku, tenantId, id);
      if (existingSku) {
        return res.status(409).json({ 
          error: 'SKU already exists',
          existingItem: existingSku
        });
      }
    }

    const updatedItem = await inventoryRepo.update(id, tenantId, updates);
    
    res.json(updatedItem);
  } catch (error) {
    console.error('Error updating inventory item:', error);
    res.status(500).json({ error: 'Failed to update inventory item' });
  }
});

// Delete inventory item
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const { id } = req.params;

    const existingItem = await inventoryRepo.findById(id, tenantId);
    if (!existingItem) {
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    if (!enforceInventoryBranchAccess(req, res, existingItem)) return;

    await inventoryRepo.delete(id, tenantId);
    
    res.json({ message: 'Inventory item deleted successfully' });
  } catch (error) {
    console.error('Error deleting inventory item:', error);
    res.status(500).json({ error: 'Failed to delete inventory item' });
  }
});

// Adjust stock (add/remove)
router.post('/:id/adjust-stock', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const { id } = req.params;
    const { quantity_change, reason } = req.body;

    if (quantity_change === undefined || quantity_change === 0) {
      return res.status(400).json({ error: 'quantity_change is required and must be non-zero' });
    }

    const existingItem = await inventoryRepo.findById(id, tenantId);
    if (!existingItem) {
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    if (!enforceInventoryBranchAccess(req, res, existingItem)) return;

    // Check if adjustment would result in negative stock
    if (existingItem.quantity + quantity_change < 0) {
      return res.status(400).json({ 
        error: 'Insufficient stock',
        currentQuantity: existingItem.quantity,
        requestedChange: quantity_change
      });
    }

    const updatedItem = await inventoryRepo.adjustStock(id, tenantId, quantity_change);
    
    res.json({
      ...updatedItem,
      adjustment: {
        change: quantity_change,
        reason: reason || 'Manual adjustment',
        previousQuantity: existingItem.quantity
      }
    });
  } catch (error) {
    console.error('Error adjusting stock:', error);
    res.status(500).json({ error: 'Failed to adjust stock' });
  }
});

// Get low stock items
router.get('/alerts/low-stock', authenticateToken, inventoryBranchScope, async (req, res) => {
  try {
    const items = await inventoryRepo.getLowStockItems(req.user.tenantId, req.inventoryBranch);
    
    res.json(items);
  } catch (error) {
    console.error('Error fetching low stock items:', error);
    res.status(500).json({ error: 'Failed to fetch low stock items' });
  }
});

// Get inventory statistics
router.get('/stats/summary', authenticateToken, inventoryBranchScope, async (req, res) => {
  try {
    const stats = await inventoryRepo.getInventoryStats(req.user.tenantId, req.inventoryBranch);
    
    res.json(stats);
  } catch (error) {
    console.error('Error fetching inventory stats:', error);
    res.status(500).json({ error: 'Failed to fetch inventory statistics' });
  }
});

// Get categories
router.get('/meta/categories', authenticateToken, inventoryBranchScope, async (req, res) => {
  try {
    const categories = await inventoryRepo.getCategories(req.user.tenantId, req.inventoryBranch);
    
    res.json(categories);
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

export default router;
