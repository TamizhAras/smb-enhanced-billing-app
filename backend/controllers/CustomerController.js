import express from 'express';
import { CustomerRepository } from '../repositories/CustomerRepository.js';
import { authenticateToken } from '../middleware/auth.js';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../models/db.js';

const router = express.Router();
const customerRepository = new CustomerRepository();

function requestedCustomerBranch(req, res) {
  const requested = typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : null;
  if (req.user.role !== 'owner') {
    if (requested && requested !== req.user.branchId && requested !== 'all') {
      res.status(403).json({ success: false, error: 'Access denied' });
      return undefined;
    }
    return req.user.branchId;
  }
  return requested === 'all' ? null : requested;
}

// ============================================================================
// CUSTOMER ENDPOINTS
// ============================================================================

// Get all customers with filtering
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const branchId = requestedCustomerBranch(req, res);
    if (res.headersSent) return;
    const { status, type, category, limit } = req.query;

    const filters = {};
    if (status) filters.status = status;
    if (type) filters.type = type;
    if (category) filters.category = category;
    if (limit) filters.limit = parseInt(limit);

    const customers = await customerRepository.findAll(tenantId, branchId, filters);
    res.json({ success: true, data: customers });
  } catch (error) {
    console.error('Error fetching customers:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create new customer
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { tenantId, branchId, role } = req.user;

    // Check for duplicate email or phone
    if (req.body.email) {
      const existing = await customerRepository.findByEmail(req.body.email, tenantId);
      if (existing) {
        return res.status(400).json({ 
          success: false, 
          error: 'Customer with this email already exists' 
        });
      }
    }

    const targetBranchId = role === 'owner' ? req.body.branchId || branchId : branchId;
    const branch = await getDb().query('SELECT id FROM branches WHERE id = $1 AND tenant_id = $2', [targetBranchId, tenantId]);
    if (!branch.rowCount) return res.status(400).json({ success: false, error: 'Branch is not part of this organization' });
    const customerData = {
      ...req.body,
      id: uuidv4(),
      tenantId,
      branchId: targetBranchId
    };

    const customer = await customerRepository.create(customerData);
    res.status(201).json({ success: true, data: customer });
  } catch (error) {
    console.error('Error creating customer:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

const visitPurposes = new Set(['inquiry', 'purchase', 'complaint', 'followup', 'delivery', 'other']);

async function scopedCustomer(req, id) {
  const customer = await customerRepository.findById(id);
  if (!customer || customer.tenantId !== req.user.tenantId ||
      (req.user.role !== 'owner' && customer.branchId !== req.user.branchId)) return null;
  return customer;
}

router.get('/:id/visits', authenticateToken, async (req, res) => {
  try {
    const customer = await scopedCustomer(req, req.params.id);
    if (!customer) return res.status(404).json({ success: false, error: 'Customer not found' });
    const result = await getDb().query(
      `SELECT id, customer_id AS "customerId", visit_date AS "visitDate", purpose, duration, outcome, notes,
              follow_up_required AS "followUpRequired", follow_up_date AS "followUpDate", created_at AS "createdAt"
         FROM customer_visits WHERE tenant_id = $1 AND customer_id = $2
        ORDER BY visit_date DESC, created_at DESC`, [req.user.tenantId, customer.id]
    );
    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Error fetching customer visits:', error);
    res.status(500).json({ success: false, error: 'Could not load customer visits' });
  }
});

router.post('/:id/visits', authenticateToken, async (req, res) => {
  try {
    const customer = await scopedCustomer(req, req.params.id);
    if (!customer) return res.status(404).json({ success: false, error: 'Customer not found' });
    const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose.trim() : '';
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : null;
    const outcome = typeof req.body?.outcome === 'string' ? req.body.outcome.trim() : null;
    const duration = req.body?.duration === undefined || req.body?.duration === null ? null : Number(req.body.duration);
    const followUpRequired = req.body?.followUpRequired === undefined ? false : req.body.followUpRequired;
    if (!visitPurposes.has(purpose) || (notes && notes.length > 2000) || (outcome && outcome.length > 1000) ||
        (duration !== null && (!Number.isInteger(duration) || duration < 0 || duration > 1440)) ||
        typeof followUpRequired !== 'boolean') {
      return res.status(400).json({ success: false, error: 'Enter a valid customer visit' });
    }
    const id = uuidv4();
    const result = await getDb().query(
      `INSERT INTO customer_visits
        (id, tenant_id, branch_id, customer_id, purpose, duration, outcome, notes, follow_up_required, follow_up_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, customer_id AS "customerId", visit_date AS "visitDate", purpose, duration, outcome, notes,
                 follow_up_required AS "followUpRequired", follow_up_date AS "followUpDate", created_at AS "createdAt"`,
      [id, req.user.tenantId, customer.branchId, customer.id, purpose, duration, outcome, notes,
        followUpRequired, req.body?.followUpDate || null, req.user.id]
    );
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (error) {
    console.error('Error creating customer visit:', error);
    res.status(400).json({ success: false, error: error.message || 'Could not create customer visit' });
  }
});

// Get customer by ID
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const customer = await customerRepository.findById(id);

    if (!customer) {
      return res.status(404).json({ success: false, error: 'Customer not found' });
    }

    // Check tenant access
    if (customer.tenantId !== req.user.tenantId) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    res.json({ success: true, data: customer });
  } catch (error) {
    console.error('Error fetching customer:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update customer
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await customerRepository.findById(id);

    if (!existing) {
      return res.status(404).json({ success: false, error: 'Customer not found' });
    }

    // Check tenant access
    if (existing.tenantId !== req.user.tenantId) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    // Check for duplicate email if updating
    if (req.body.email && req.body.email !== existing.email) {
      const duplicate = await customerRepository.findByEmail(req.body.email, req.user.tenantId);
      if (duplicate) {
        return res.status(400).json({ 
          success: false, 
          error: 'Another customer with this email already exists' 
        });
      }
    }

    const updated = await customerRepository.update(id, req.body);
    res.json({ success: true, data: updated });
  } catch (error) {
    console.error('Error updating customer:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete customer
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await customerRepository.findById(id);

    if (!existing) {
      return res.status(404).json({ success: false, error: 'Customer not found' });
    }

    // Check tenant access
    if (existing.tenantId !== req.user.tenantId) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    await customerRepository.delete(id);
    res.json({ success: true, message: 'Customer deleted successfully' });
  } catch (error) {
    console.error('Error deleting customer:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Search customers
router.get('/search/query', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const branchId = requestedCustomerBranch(req, res);
    if (res.headersSent) return;
    const { q } = req.query;

    if (!q) {
      return res.status(400).json({ success: false, error: 'Search query is required' });
    }

    const customers = await customerRepository.searchCustomers(tenantId, branchId, q);
    res.json({ success: true, data: customers });
  } catch (error) {
    console.error('Error searching customers:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get top customers
router.get('/analytics/top', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const branchId = requestedCustomerBranch(req, res);
    if (res.headersSent) return;
    const { limit } = req.query;

    const customers = await customerRepository.getTopCustomers(
      tenantId, 
      branchId, 
      limit ? parseInt(limit) : 10
    );
    res.json({ success: true, data: customers });
  } catch (error) {
    console.error('Error fetching top customers:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get customer statistics
router.get('/stats/summary', authenticateToken, async (req, res) => {
  try {
    const { tenantId } = req.user;
    const branchId = requestedCustomerBranch(req, res);
    if (res.headersSent) return;
    const stats = await customerRepository.getCustomerStats(tenantId, branchId);
    res.json({ success: true, data: stats });
  } catch (error) {
    console.error('Error fetching customer stats:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update customer spending metrics
router.post('/:id/update-metrics', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await customerRepository.findById(id);

    if (!existing) {
      return res.status(404).json({ success: false, error: 'Customer not found' });
    }

    // Check tenant access
    if (existing.tenantId !== req.user.tenantId) {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const updated = await customerRepository.updateSpentMetrics(id);
    res.json({ success: true, data: updated });
  } catch (error) {
    console.error('Error updating customer metrics:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
