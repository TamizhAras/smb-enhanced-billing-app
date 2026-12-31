import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { getDb } from '../models/db.js';

const router = express.Router();
const json = (value) => typeof value === 'object' && value ? value : {};

async function settings(tenantId) {
  const result = await getDb().query('SELECT communication_settings FROM company_settings WHERE tenant_id::text=$1::text ORDER BY updated_at DESC NULLS LAST LIMIT 1', [tenantId]);
  const value = result.rows[0]?.communication_settings;
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
}

async function deliver(channel, recipient, subject, body, config) {
  if (channel === 'whatsapp') {
    if (!config.whatsappPhoneNumberId || !config.whatsappAccessToken) throw new Error('WhatsApp Business API credentials are not configured');
    const response = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(config.whatsappPhoneNumberId)}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${config.whatsappAccessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to: recipient.replace(/\D/g, ''), type: 'text', text: { preview_url: false, body } }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `WhatsApp provider returned ${response.status}`);
    return { provider: 'whatsapp-cloud', id: data?.messages?.[0]?.id };
  }
  if (channel === 'email') {
    if (config.emailService !== 'sendgrid' || !config.emailApiKey || !config.emailFromAddress) throw new Error('SendGrid email credentials are not configured');
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', { method: 'POST', headers: { Authorization: `Bearer ${config.emailApiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ personalizations: [{ to: [{ email: recipient }] }], from: { email: config.emailFromAddress, name: config.emailFromName || undefined }, subject: subject || 'Message from your business', content: [{ type: 'text/plain', value: body }] }) });
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data?.errors?.[0]?.message || `Email provider returned ${response.status}`); }
    return { provider: 'sendgrid', id: response.headers.get('x-message-id') || undefined };
  }
  if (channel === 'sms') {
    if (config.smsService !== 'twilio' || !config.smsFromNumber) throw new Error('Twilio SMS credentials are not configured');
    const pair = config.smsApiKey || '';
    const separator = pair.indexOf(':');
    if (separator <= 0) throw new Error('Twilio smsApiKey must contain account SID and auth token separated by a colon');
    const accountSid = pair.slice(0, separator); const authToken = pair.slice(separator + 1);
    const payload = new URLSearchParams({ To: recipient, From: config.smsFromNumber, Body: body });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: payload });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.message || `SMS provider returned ${response.status}`);
    return { provider: 'twilio', id: data.sid };
  }
  throw new Error('Unsupported message channel');
}

router.use(authenticateToken);
router.post('/send', async (req, res) => {
  const { channel, recipient, subject, body, branchId } = req.body || {};
  if (!['email', 'whatsapp', 'sms'].includes(channel) || !recipient || !body) return res.status(400).json({ error: 'channel, recipient, and body are required' });
  if ((req.user.role === 'manager' || req.user.role === 'staff' || req.user.role === 'cashier') && branchId && branchId !== req.user.branchId) return res.sendStatus(403);
  const effectiveBranch = req.user.role === 'owner' || req.user.role === 'admin' ? (branchId || null) : (req.user.branchId || null);
  const config = json(await settings(req.user.tenantId));
  try {
    const result = await deliver(channel, String(recipient), subject ? String(subject) : null, String(body), config);
    const saved = await getDb().query(`INSERT INTO message_deliveries (tenant_id,branch_id,channel,recipient,subject,body,provider,status,provider_message_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'sent',$8) RETURNING id,created_at`, [req.user.tenantId, effectiveBranch, channel, recipient, subject || null, body, result.provider, result.id || null]);
    return res.status(201).json({ status: 'sent', id: Number(saved.rows[0].id), provider: result.provider, providerMessageId: result.id || null });
  } catch (error) {
    await getDb().query(`INSERT INTO message_deliveries (tenant_id,branch_id,channel,recipient,subject,body,provider,status,error) VALUES ($1,$2,$3,$4,$5,$6,$7,'failed',$8)`, [req.user.tenantId, effectiveBranch, channel, recipient, subject || null, body, channel === 'whatsapp' ? 'whatsapp-cloud' : channel === 'email' ? 'sendgrid' : 'twilio', error.message]);
    return res.status(502).json({ error: error.message, status: 'failed' });
  }
});

router.get('/', async (req, res) => {
  const branch = (req.user.role === 'owner' || req.user.role === 'admin') ? (req.query.branchId || null) : req.user.branchId;
  const result = await getDb().query(`SELECT id,branch_id AS "branchId",channel,recipient,subject,provider,status,provider_message_id AS "providerMessageId",error,created_at AS "createdAt" FROM message_deliveries WHERE tenant_id=$1 AND ($2::uuid IS NULL OR branch_id=$2::uuid) ORDER BY created_at DESC LIMIT 100`, [req.user.tenantId, branch]);
  res.json(result.rows);
});

export default router;
