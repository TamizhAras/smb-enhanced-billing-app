import express from 'express';
import { UserService } from '../services/UserService.js';
import { authenticateToken } from '../middleware/auth.js';
import { getDb } from '../models/db.js';

const router = express.Router();
const userService = new UserService();

// Only owner or admin can create users
router.post('/', authenticateToken, (req, res, next) => {
  if (['owner', 'admin'].includes(req.user.role)) return next();
  return res.sendStatus(403);
}, async (req, res) => {
  const { username, name, email, password, role } = req.body;
  const tenantId = req.user.tenantId;
  const branchId = req.body.branchId || req.user.branchId;
  
  // Validation
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }
  if (!['manager', 'staff', 'cashier'].includes(role || 'staff')) {
    return res.status(400).json({ error: 'Invalid staff role' });
  }

  try {
    const branch = await getDb().query('SELECT id FROM branches WHERE id = $1 AND tenant_id = $2', [branchId, tenantId]);
    if (!branch.rowCount) return res.status(400).json({ error: 'Branch is not part of this organization' });
    const user = await userService.createUser({ 
      tenantId, 
      branchId, 
      username, 
      name: name || username, // Fallback to username if name not provided
      email, 
      password, 
      role: role || 'staff' 
    });
    res.status(201).json(user);
  } catch (error) {
    console.error('Error creating user:', error);
    if (error.code === '23505') return res.status(409).json({ error: 'Username already exists' });
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// Only authenticated users can list users
router.get('/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  if (tenantId !== req.user.tenantId) return res.status(403).json({ error: 'Access denied' });
  const users = await userService.getUsersByTenant(tenantId);
  res.json(users);
});

router.put('/:id', authenticateToken, (req, res, next) => {
  if (['owner', 'admin'].includes(req.user.role)) return next();
  return res.sendStatus(403);
}, async (req, res) => {
  const { id } = req.params;
  const { name, email, role, branchId, status } = req.body || {};
  if (role !== undefined && !['manager', 'staff', 'cashier'].includes(role)) {
    return res.status(400).json({ error: 'Invalid staff role' });
  }
  if (status !== undefined && !['active', 'inactive'].includes(status)) {
    return res.status(400).json({ error: 'Invalid staff status' });
  }
  try {
    if (branchId) {
      const branch = await getDb().query('SELECT id FROM branches WHERE id = $1 AND tenant_id = $2', [branchId, req.user.tenantId]);
      if (!branch.rowCount) return res.status(400).json({ error: 'Branch is not part of this organization' });
    }
    const existing = await userService.getUserById(id, req.user.tenantId);
    if (!existing) return res.status(404).json({ error: 'User not found' });
    const updated = await userService.updateUser(id, req.user.tenantId, { name, email, role, branchId, status });
    res.json(updated);
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Username or email already exists' });
    res.status(500).json({ error: 'Failed to update user' });
  }
});

router.delete('/:id', authenticateToken, (req, res, next) => {
  if (['owner', 'admin'].includes(req.user.role)) return next();
  return res.sendStatus(403);
}, async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
  try {
    const deleted = await userService.deleteUser(req.params.id, req.user.tenantId);
    if (!deleted) return res.status(404).json({ error: 'User not found' });
    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    if (error.code === '23503') return res.status(409).json({ error: 'User is still referenced by operational records' });
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

export default router;
