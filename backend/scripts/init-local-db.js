import pg from 'pg';
const { Client } = pg;

async function createLocalDb() {
  const config = {
    user: 'postgres',
    password: 'password', // Try default password, user might need to change this
    host: 'localhost',
    port: 5432,
    database: 'postgres',
  };

  // Try to connect with common default passwords if the first one fails
  const passwords = ['postgres', 'password', 'admin', ''];
  
  let client;
  let connected = false;

  for (const pwd of passwords) {
    try {
      console.log(`Trying password: '${pwd}'...`);
      client = new Client({ ...config, password: pwd });
      await client.connect();
      connected = true;
      console.log('Connected to PostgreSQL successfully.');
      break;
    } catch (err) {
      console.log(`Failed with password '${pwd}': ${err.message}`);
    }
  }

  if (!connected) {
    console.error('Could not connect to local PostgreSQL. Please ensure it is running and you have the correct credentials.');
    console.error('You may need to update the credentials in this script.');
    process.exit(1);
  }

  try {
    // Check if database exists
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = 'smb_app'");
    if (res.rowCount === 0) {
      console.log('Database "smb_app" does not exist. Creating...');
      await client.query('CREATE DATABASE smb_app');
      console.log('Database "smb_app" created successfully.');
    } else {
      console.log('Database "smb_app" already exists.');
    }
  } catch (err) {
    console.error('Error creating database:', err);
  } finally {
    await client.end();
  }
}

createLocalDb();
