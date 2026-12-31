import { migrationFiles, runMigrations } from '../migrations/runMigrations.js';

function createFailingDb() {
  let closeCalls = 0;
  return {
    get closeCalls() {
      return closeCalls;
    },
    async exec() {
      throw new Error('injected migration failure');
    },
    async close() {
      closeCalls += 1;
    }
  };
}

const probeFile = migrationFiles[0];
const nonStrictDb = createFailingDb();
const nonStrict = await runMigrations(false, {
  strict: false,
  files: [probeFile],
  db: nonStrictDb
});
if (nonStrict.errors.length !== 1 || nonStrict.errors[0].file !== probeFile) {
  throw new Error('Non-strict migration probe did not retain the injected failure');
}

const strictDb = createFailingDb();
let strictError = null;
try {
  await runMigrations(true, {
    strict: true,
    files: [probeFile],
    db: strictDb
  });
} catch (error) {
  strictError = error;
}

if (!strictError || !strictError.message.includes('Migration readiness failed')) {
  throw new Error('Strict migration probe did not fail closed');
}
if (strictDb.closeCalls !== 1) {
  throw new Error(`Strict migration probe closed the database ${strictDb.closeCalls} times; expected once`);
}

const missingDb = createFailingDb();
let missingError = null;
try {
  await runMigrations(true, {
    strict: true,
    files: ['999_missing_migration.sql'],
    db: missingDb
  });
} catch (error) {
  missingError = error;
}
if (!missingError || !missingError.message.includes('Migration file not found')) {
  throw new Error('Strict migration probe did not fail closed for a missing migration file');
}

console.log(JSON.stringify({ status: 'ok', strictFailure: true, missingFileFailure: true, nonStrictCollected: true, migration: probeFile }));
