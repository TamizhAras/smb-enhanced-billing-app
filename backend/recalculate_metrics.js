import 'dotenv/config';
import { getDb } from './models/db.js';
import { CustomerRepository } from './repositories/CustomerRepository.js';

async function recalculateMetrics() {
  const db = await getDb();
  const customerRepo = new CustomerRepository();

  try {
    console.log('Fetching all customers...');
    const customers = await db.all('SELECT id, name FROM customers');
    console.log(`Found ${customers.length} customers.`);

    for (const customer of customers) {
      console.log(`Updating metrics for ${customer.name} (${customer.id})...`);
      await customerRepo.updateSpentMetrics(customer.id);
    }

    console.log('All customer metrics updated successfully.');
  } catch (error) {
    console.error('Error recalculating metrics:', error);
  }
}

recalculateMetrics();
