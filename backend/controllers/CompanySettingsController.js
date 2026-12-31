import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { getDb } from '../models/db.js';

const router = express.Router();

const text = (value, max = 500) => {
  if (value === undefined || value === null) return null;
  const result = String(value).trim();
  if (result.length > max) throw new Error(`Value exceeds the ${max}-character limit`);
  return result || null;
};

function parseCommunication(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function mapSettings(row, tenantName = '', includeSecrets = true) {
  const communicationSettings = parseCommunication(row?.communication_settings);
  if (!includeSecrets) {
    delete communicationSettings.emailApiKey;
    delete communicationSettings.whatsappAccessToken;
    delete communicationSettings.whatsappWebhookToken;
    delete communicationSettings.smsApiKey;
  }
  return {
    id: row?.id,
    companyName: row?.company_name || tenantName,
    companyAddress: row?.company_address || '',
    companyPhone: row?.company_phone || '',
    companyEmail: row?.company_email || '',
    companyWebsite: row?.company_website || '',
    taxId: row?.tax_id || '',
    logoUrl: row?.logo_url || '',
    defaultCurrency: row?.default_currency || 'INR',
    defaultTaxRate: Number(row?.default_tax_rate ?? 0),
    invoicePrefix: row?.invoice_prefix || 'INV',
    invoiceStartNumber: Number(row?.invoice_start_number ?? 1),
    communicationSettings
  };
}

async function readSettings(tenantId, includeSecrets = true) {
  const db = getDb();
  const result = await db.query(
    `SELECT settings.*, tenant.name AS tenant_name
       FROM company_settings settings
       LEFT JOIN tenants tenant ON tenant.id::text = settings.tenant_id::text
      WHERE settings.tenant_id::text = $1::text
      ORDER BY settings.updated_at DESC NULLS LAST
      LIMIT 1`, [tenantId]
  );
  return mapSettings(result.rows[0], result.rows[0]?.tenant_name || '', includeSecrets);
}

router.get('/', authenticateToken, async (req, res) => {
  try {
    res.json({ success: true, data: await readSettings(req.user.tenantId, req.user.role === 'owner') });
  } catch (error) {
    console.error('Error fetching company settings:', error);
    res.status(500).json({ success: false, error: 'Could not load company settings' });
  }
});

async function saveSettings(req, res, communicationOnly = false) {
  if (req.user.role !== 'owner') return res.status(403).json({ success: false, error: 'Only the owner can change company settings' });
  try {
    const current = await readSettings(req.user.tenantId);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const communication = communicationOnly
      ? (body.communicationSettings ?? body)
      : (body.communicationSettings ?? current.communicationSettings);
    if (!communication || typeof communication !== 'object' || Array.isArray(communication)) {
      return res.status(400).json({ success: false, error: 'Communication settings must be an object' });
    }
    const merged = {
      companyName: communicationOnly ? current.companyName : text(body.companyName, 200) ?? current.companyName,
      companyAddress: communicationOnly ? current.companyAddress : text(body.companyAddress, 1000) ?? current.companyAddress,
      companyPhone: communicationOnly ? current.companyPhone : text(body.companyPhone, 60) ?? current.companyPhone,
      companyEmail: communicationOnly ? current.companyEmail : text(body.companyEmail, 254) ?? current.companyEmail,
      companyWebsite: communicationOnly ? current.companyWebsite : text(body.companyWebsite, 300) ?? current.companyWebsite,
      taxId: communicationOnly ? current.taxId : text(body.taxId, 100) ?? current.taxId,
      logoUrl: communicationOnly ? current.logoUrl : text(body.logoUrl, 2000) ?? current.logoUrl,
      defaultCurrency: communicationOnly ? current.defaultCurrency : (text(body.defaultCurrency, 8) || current.defaultCurrency),
      defaultTaxRate: communicationOnly ? current.defaultTaxRate : (body.defaultTaxRate === undefined ? current.defaultTaxRate : Number(body.defaultTaxRate)),
      invoicePrefix: communicationOnly ? current.invoicePrefix : (text(body.invoicePrefix, 20) || current.invoicePrefix),
      invoiceStartNumber: communicationOnly ? current.invoiceStartNumber : (body.invoiceStartNumber === undefined ? current.invoiceStartNumber : Number(body.invoiceStartNumber)),
      communicationSettings: JSON.stringify(communication)
    };
    if (!Number.isFinite(merged.defaultTaxRate) || merged.defaultTaxRate < 0 || merged.defaultTaxRate > 100 ||
        !Number.isInteger(merged.invoiceStartNumber) || merged.invoiceStartNumber < 1 || merged.invoiceStartNumber > 2147483647) {
      return res.status(400).json({ success: false, error: 'Enter valid tax and invoice numbering settings' });
    }
    const db = getDb();
    const existing = await db.query('SELECT id FROM company_settings WHERE tenant_id::text = $1::text ORDER BY updated_at DESC NULLS LAST LIMIT 1', [req.user.tenantId]);
    if (existing.rowCount) {
      await db.query(
        `UPDATE company_settings SET company_name=$1, company_address=$2, company_phone=$3, company_email=$4,
          company_website=$5, tax_id=$6, logo_url=$7, default_currency=$8, default_tax_rate=$9,
          invoice_prefix=$10, invoice_start_number=$11, communication_settings=$12, updated_at=now()
         WHERE id=$13 AND tenant_id::text=$14::text`,
        [merged.companyName, merged.companyAddress, merged.companyPhone, merged.companyEmail, merged.companyWebsite,
          merged.taxId, merged.logoUrl, merged.defaultCurrency, merged.defaultTaxRate, merged.invoicePrefix,
          merged.invoiceStartNumber, merged.communicationSettings, existing.rows[0].id, req.user.tenantId]
      );
    } else {
      await db.query(
        `INSERT INTO company_settings
          (tenant_id, company_name, company_address, company_phone, company_email, company_website, tax_id, logo_url,
           default_currency, default_tax_rate, invoice_prefix, invoice_start_number, communication_settings)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [req.user.tenantId, merged.companyName, merged.companyAddress, merged.companyPhone, merged.companyEmail,
          merged.companyWebsite, merged.taxId, merged.logoUrl, merged.defaultCurrency, merged.defaultTaxRate,
          merged.invoicePrefix, merged.invoiceStartNumber, merged.communicationSettings]
      );
    }
    res.json({ success: true, data: await readSettings(req.user.tenantId) });
  } catch (error) {
    console.error('Error saving company settings:', error);
    res.status(400).json({ success: false, error: error.message || 'Could not save company settings' });
  }
}

router.put('/', authenticateToken, (req, res) => saveSettings(req, res, false));
router.put('/communication', authenticateToken, (req, res) => saveSettings(req, res, true));

export default router;
