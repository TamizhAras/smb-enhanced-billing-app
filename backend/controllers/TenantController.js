import express from 'express';
import { TenantService } from '../services/TenantService.js';
import { UserService } from '../services/UserService.js';
import { BranchService } from '../services/BranchService.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { getDb } from '../models/db.js';

const router = express.Router();
const tenantService = new TenantService();
const userService = new UserService();
const branchService = new BranchService();
const businessTypes = new Set(['textile', 'grocery', 'services', 'general']);

/**
 * PUBLIC: Register a new tenant/organization
 * Creates tenant, default branch, and admin user
 * POST /api/tenants/register
 */
router.post('/register', async (req, res) => {
  try {
    const { organizationName, adminUsername, adminPassword, adminEmail, businessType = 'general' } = req.body;
    
    // Validate input
    if (!organizationName || !adminUsername || !adminPassword) {
      return res.status(400).json({ 
        error: 'Organization name, admin username, and password are required' 
      });
    }
    
    if (adminPassword.length < 6) {
      return res.status(400).json({ 
        error: 'Password must be at least 6 characters' 
      });
    }

    if (!businessTypes.has(businessType)) {
      return res.status(400).json({ error: 'Select a supported business type' });
    }
    
    // Check if username already exists
    const existingUser = await userService.getUserByUsername(adminUsername);
    if (existingUser) {
      return res.status(409).json({ 
        error: 'Username already exists. Please choose a different username.' 
      });
    }
    
    const email = adminEmail || `${adminUsername}@example.com`;
    const { tenant, branch, adminUser } = await getDb().transaction(async (db) => {
      const tenant = await tenantService.createTenant(organizationName, email, businessType, db);
      const branch = await branchService.createBranch(tenant.id, 'Main Branch', '', '', '', '', db);
      const adminUser = await userService.createUser({
        tenantId: tenant.id,
        branchId: branch.id,
        username: adminUsername,
        name: adminUsername,
        email,
        password: adminPassword,
        role: 'owner'
      }, db);
      // Test-only failure injection proves the registration transaction rolls
      // back every record. It is disabled by default and never available in
      // production, even if a caller sends the header.
      if (process.env.NODE_ENV !== 'production' &&
          process.env.E2E_REGISTRATION_FAILURE_HOOK === '1' &&
          req.get('x-e2e-registration-failure') === 'after-user') {
        const injected = new Error('Injected registration failure');
        injected.code = 'E2E_REGISTRATION_FAILURE';
        throw injected;
      }
      return { tenant, branch, adminUser };
    });
    
    res.status(201).json({
      message: 'Organization registered successfully',
      tenant: {
        id: tenant.id,
        name: tenant.name,
        businessType: tenant.businessType
      },
      branch: {
        id: branch.id,
        name: branch.name,
        businessType: tenant.businessType
      },
      user: {
        id: adminUser.id,
        username: adminUser.username,
        role: adminUser.role
      }
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Username already exists. Please choose a different username.' });
    }
    console.error('Tenant registration error:', error);
    res.status(500).json({ error: 'Failed to register organization' });
  }
});

// Only owner can create additional tenants (for super-admin scenarios)
router.post('/', authenticateToken, requireRole('owner'), async (req, res) => {
  const { name } = req.body;
  const tenant = await tenantService.createTenant(name);
  res.status(201).json(tenant);
});

// Get current tenant info
router.get('/current', authenticateToken, async (req, res) => {
  try {
    const tenant = await tenantService.getTenantById(req.user.tenantId);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }
    res.json(tenant);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get tenant info' });
  }
});

// Only authenticated users can list tenants (admin feature)
router.get('/', authenticateToken, async (req, res) => {
  const tenants = await tenantService.getAllTenants();
  res.json(tenants);
});

export default router;
