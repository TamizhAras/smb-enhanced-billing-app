import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { getDb } from '../models/db.js';

const router = express.Router();
const db = () => getDb();
const date = (value) => value ? new Date(value).toISOString() : undefined;

function scopedBranch(req, requested) {
  if (req.user.role === 'manager' || req.user.role === 'staff' || req.user.role === 'cashier') {
    if (requested && requested !== req.user.branchId) return { denied: true };
    return req.user.branchId || null;
  }
  return requested || null;
}

function scopeSql(req, requested, index) {
  const branchId = scopedBranch(req, requested);
  if (branchId && branchId.denied) return { denied: true };
  return { branchId, clause: branchId ? ` AND branch_id = $${index}` : '', params: branchId ? [branchId] : [] };
}

function mapStaff(row) {
  return { id: Number(row.id), name: row.name, email: row.email || undefined, phone: row.phone || undefined, role: row.role,
    permissions: row.permissions || {}, isActive: row.is_active, lastLogin: date(row.last_login), tenantId: row.tenant_id,
    branchId: row.branch_id || undefined, createdAt: date(row.created_at), updatedAt: date(row.updated_at) };
}

function mapTask(row) {
  return { id: Number(row.id), title: row.title, description: row.description || undefined, assignedTo: row.assigned_to == null ? 0 : Number(row.assigned_to),
    assignedToName: row.assigned_to_name || undefined, customerId: row.customer_id || undefined, customerName: row.customer_name || undefined,
    invoiceId: row.invoice_id || undefined, type: row.type, priority: row.priority, status: row.status, dueDate: date(row.due_date),
    completedDate: date(row.completed_date), estimatedDuration: row.estimated_duration == null ? undefined : Number(row.estimated_duration),
    actualDuration: row.actual_duration == null ? undefined : Number(row.actual_duration), attachments: row.attachments || [], comments: row.comments || [],
    tenantId: row.tenant_id, branchId: row.branch_id || undefined, createdBy: Number(row.created_by) || 0, createdAt: date(row.created_at), updatedAt: date(row.updated_at) };
}

function mapFeedback(row) {
  return { id: Number(row.id), customerId: row.customer_id, invoiceId: row.invoice_id || undefined, customerName: row.customer_name, rating: row.rating,
    comment: row.comment || undefined, sentiment: row.sentiment, feedbackDate: date(row.feedback_date), responseMethod: row.response_method,
    responded: row.responded, responseDate: date(row.response_date), responseNote: row.response_note || undefined, tags: row.tags || [],
    tenantId: row.tenant_id, branchId: row.branch_id || undefined, createdAt: date(row.created_at) };
}

router.use(authenticateToken);

// Staff directory
router.get('/staff', async (req, res) => {
  const scope = scopeSql(req, req.query.branchId, 2); if (scope.denied) return res.sendStatus(403);
  const result = await db().query(`SELECT * FROM staff_directory WHERE tenant_id = $1${scope.clause} ORDER BY name`, [req.user.tenantId, ...scope.params]);
  res.json(result.rows.map(mapStaff));
});
router.post('/staff', async (req, res) => {
  if (!['owner', 'admin', 'manager'].includes(req.user.role)) return res.sendStatus(403);
  const { name, email, phone, role = 'staff', permissions = {}, isActive = true } = req.body || {};
  const branchId = scopedBranch(req, req.body?.branchId);
  if (!name || !['owner', 'manager', 'staff', 'viewer'].includes(role) || (branchId && branchId.denied)) return res.status(400).json({ error: 'Invalid staff record' });
  if (req.user.role === 'manager' && role === 'owner') return res.sendStatus(403);
  const result = await db().query(`INSERT INTO staff_directory (tenant_id, branch_id, name, email, phone, role, permissions, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.tenantId, branchId || null, name, email || null, phone || null, role, JSON.stringify(permissions), isActive !== false]);
  res.status(201).json(mapStaff(result.rows[0]));
});
router.put('/staff/:id', async (req, res) => {
  if (!['owner', 'admin', 'manager'].includes(req.user.role)) return res.sendStatus(403);
  const existing = await db().query('SELECT * FROM staff_directory WHERE id = $1 AND tenant_id = $2', [req.params.id, req.user.tenantId]);
  if (!existing.rowCount) return res.sendStatus(404);
  if (req.user.role === 'manager' && existing.rows[0].branch_id !== req.user.branchId) return res.sendStatus(403);
  const { name, email, phone, role, permissions, isActive } = req.body || {};
  const result = await db().query(`UPDATE staff_directory SET name=COALESCE($1,name), email=COALESCE($2,email), phone=COALESCE($3,phone), role=COALESCE($4,role), permissions=COALESCE($5,permissions), is_active=COALESCE($6,is_active), updated_at=now() WHERE id=$7 AND tenant_id=$8 RETURNING *`,
    [name || null, email ?? null, phone ?? null, role || null, permissions ? JSON.stringify(permissions) : null, isActive ?? null, req.params.id, req.user.tenantId]);
  res.json(mapStaff(result.rows[0]));
});
router.delete('/staff/:id', async (req, res) => {
  if (!['owner', 'admin', 'manager'].includes(req.user.role)) return res.sendStatus(403);
  const existing = await db().query('SELECT branch_id FROM staff_directory WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]);
  if (!existing.rowCount) return res.sendStatus(404);
  if (req.user.role === 'manager' && existing.rows[0].branch_id !== req.user.branchId) return res.sendStatus(403);
  const result = await db().query('DELETE FROM staff_directory WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, req.user.tenantId]);
  res.json({ deleted: true });
});

// Tasks
router.get('/tasks', async (req, res) => {
  const scope = scopeSql(req, req.query.branchId, 2); if (scope.denied) return res.sendStatus(403);
  const result = await db().query(`SELECT * FROM workspace_tasks WHERE tenant_id=$1${scope.clause} ORDER BY created_at DESC`, [req.user.tenantId, ...scope.params]);
  res.json(result.rows.map(mapTask));
});
router.post('/tasks', async (req, res) => {
  const body = req.body || {}; const branchId = scopedBranch(req, body.branchId);
  if (!body.title || !body.dueDate || !['followup','delivery','collection','support','sales','other'].includes(body.type) || !['low','medium','high','urgent'].includes(body.priority)) return res.status(400).json({ error: 'Invalid task' });
  if (branchId && branchId.denied) return res.sendStatus(403);
  const result = await db().query(`INSERT INTO workspace_tasks (tenant_id,branch_id,title,description,assigned_to,assigned_to_name,customer_id,customer_name,invoice_id,type,priority,status,due_date,estimated_duration,actual_duration,attachments,comments,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [req.user.tenantId, branchId || null, body.title, body.description || null, body.assignedTo || null, body.assignedToName || null, body.customerId || null, body.customerName || null, body.invoiceId || null, body.type, body.priority, body.status || 'pending', body.dueDate, body.estimatedDuration ?? null, body.actualDuration ?? null, JSON.stringify(body.attachments || []), JSON.stringify(body.comments || []), req.user.id]);
  res.status(201).json(mapTask(result.rows[0]));
});
router.put('/tasks/:id', async (req, res) => {
  const current = await db().query('SELECT * FROM workspace_tasks WHERE id=$1 AND tenant_id=$2', [req.params.id, req.user.tenantId]); if (!current.rowCount) return res.sendStatus(404);
  if (scopedBranch(req, current.rows[0].branch_id)?.denied) return res.sendStatus(403);
  const b = req.body || {}; const result = await db().query(`UPDATE workspace_tasks SET title=COALESCE($1,title), description=COALESCE($2,description), assigned_to=COALESCE($3,assigned_to), assigned_to_name=COALESCE($4,assigned_to_name), status=COALESCE($5,status), priority=COALESCE($6,priority), due_date=COALESCE($7,due_date), completed_date=COALESCE($8,completed_date), actual_duration=COALESCE($9,actual_duration), attachments=COALESCE($10,attachments), comments=COALESCE($11,comments), updated_at=now() WHERE id=$12 AND tenant_id=$13 RETURNING *`,
    [b.title || null, b.description ?? null, b.assignedTo || null, b.assignedToName || null, b.status || null, b.priority || null, b.dueDate || null, b.completedDate || null, b.actualDuration ?? null, b.attachments ? JSON.stringify(b.attachments) : null, b.comments ? JSON.stringify(b.comments) : null, req.params.id, req.user.tenantId]);
  res.json(mapTask(result.rows[0]));
});
router.delete('/tasks/:id', async (req, res) => { const result = await db().query('DELETE FROM workspace_tasks WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, req.user.tenantId]); if (!result.rowCount) return res.sendStatus(404); res.json({ deleted: true }); });

// Feedback
router.get('/feedback', async (req, res) => { const scope = scopeSql(req, req.query.branchId, 2); if (scope.denied) return res.sendStatus(403); const result = await db().query(`SELECT * FROM workspace_feedback WHERE tenant_id=$1${scope.clause} ORDER BY feedback_date DESC`, [req.user.tenantId, ...scope.params]); res.json(result.rows.map(mapFeedback)); });
router.post('/feedback', async (req, res) => { const b = req.body || {}; const branchId = scopedBranch(req, b.branchId); if (branchId && branchId.denied) return res.sendStatus(403); if (!b.customerId || !b.customerName || ![1,2,3,4,5].includes(Number(b.rating))) return res.status(400).json({ error: 'Invalid feedback' }); const result = await db().query(`INSERT INTO workspace_feedback (tenant_id,branch_id,customer_id,invoice_id,customer_name,rating,comment,sentiment,feedback_date,response_method,responded,response_date,response_note,tags) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`, [req.user.tenantId, branchId || null, b.customerId, b.invoiceId || null, b.customerName, b.rating, b.comment || null, b.sentiment || 'neutral', b.feedbackDate || new Date(), b.responseMethod || 'survey', Boolean(b.responded), b.responseDate || null, b.responseNote || null, JSON.stringify(b.tags || [])]); res.status(201).json(mapFeedback(result.rows[0])); });
router.put('/feedback/:id', async (req, res) => { const b = req.body || {}; const result = await db().query(`UPDATE workspace_feedback SET rating=COALESCE($1,rating), comment=COALESCE($2,comment), sentiment=COALESCE($3,sentiment), responded=COALESCE($4,responded), response_date=COALESCE($5,response_date), response_note=COALESCE($6,response_note), tags=COALESCE($7,tags) WHERE id=$8 AND tenant_id=$9 RETURNING *`, [b.rating || null, b.comment ?? null, b.sentiment || null, b.responded ?? null, b.responseDate || null, b.responseNote ?? null, b.tags ? JSON.stringify(b.tags) : null, req.params.id, req.user.tenantId]); if (!result.rowCount) return res.sendStatus(404); res.json(mapFeedback(result.rows[0])); });
router.delete('/feedback/:id', async (req, res) => { const result = await db().query('DELETE FROM workspace_feedback WHERE id=$1 AND tenant_id=$2 RETURNING id', [req.params.id, req.user.tenantId]); if (!result.rowCount) return res.sendStatus(404); res.json({ deleted: true }); });

export default router;
