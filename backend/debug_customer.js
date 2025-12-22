import { getDb } from './models/db.js';

async function debugCustomerData() {
  const db = getDb();
  try {
    console.log('Finding customer...');
    const customer = await db.query(
      'SELECT * FROM customers WHERE email = $1',
      ['thamizh.aras18@hotmail.com']
    );
    
    if (customer.rows.length === 0) {
      console.log('Customer not found');
      return;
    }
    
    const customerId = customer.rows[0].id;
    console.log('Customer ID:', customerId);
    console.log('Current Metrics:', {
      total_spent: customer.rows[0].total_spent,
      total_orders: customer.rows[0].total_orders
    });

    console.log('Checking invoices...');
    const invoices = await db.query(
      'SELECT id, status, total_amount FROM invoices WHERE customer_id = $1',
      [customerId]
    );
    
    console.log(`Found ${invoices.rows.length} invoices:`);
    invoices.rows.forEach(inv => {
      console.log(`- Invoice ${inv.id}: Status='${inv.status}', Amount=${inv.total_amount}`);
    });

    console.log('Testing aggregation query...');
    const stats = await db.query(`
        SELECT 
          COUNT(*) as "orderCount",
          SUM(total_amount) as "totalSpent",
          AVG(total_amount) as "avgOrderValue",
          MAX(issue_date) as "lastOrderDate"
        FROM invoices
        WHERE customer_id = $1
        AND status NOT IN ('draft', 'cancelled')
      `, [customerId]);
    console.log('Aggregation Result:', stats.rows[0]);


  } catch (error) {
    console.error('Error:', error);
  }
}

debugCustomerData();
