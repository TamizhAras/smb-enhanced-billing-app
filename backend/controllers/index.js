
import express from 'express';
import tenantRoutes from './TenantController.js';
import branchRoutes from './BranchController.js';
import userRoutes from './UserController.js';
import authRoutes from './AuthController.js';
import invoiceRoutes from './InvoiceController.js';
import analyticsRoutes from './AnalyticsController.js';
import insightsRoutes from './AIInsightsController.js';
import inventoryRoutes from './InventoryController.js';
import customerRoutes from './CustomerController.js';
import catalogRoutes from './CatalogController.js';
import posRoutes from './PosController.js';
import companySettingsRoutes from './CompanySettingsController.js';
import workspaceRoutes from './WorkspaceController.js';
import messageRoutes from './MessageController.js';

const router = express.Router();

router.use('/auth', authRoutes);
router.use('/tenants', tenantRoutes);
router.use('/branches', branchRoutes);
router.use('/users', userRoutes);
router.use('/invoices', invoiceRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/insights', insightsRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/customers', customerRoutes);
router.use('/catalog', catalogRoutes);
router.use('/pos', posRoutes);
router.use('/company/settings', companySettingsRoutes);
router.use('/workspace', workspaceRoutes);
router.use('/messages', messageRoutes);

export default router;
