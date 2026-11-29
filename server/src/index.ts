/** Entry point: `npm run dev` (with the Vite client) or `npm start` (serves the built client). */
import { networkInterfaces } from 'node:os';
import { DEFAULT_DB_FILE, openDb } from './db/db.ts';
import { seed } from './db/seed.ts';
import { listPatients } from './db/repo.ts';
import { loadConfig } from './config.ts';
import { createApp } from './app.ts';

const config = loadConfig();
const { db, fresh } = openDb(config.dbFile ?? DEFAULT_DB_FILE);
if (fresh || listPatients(db).length === 0) {
  seed(db, Date.now(), config.caregiverPin);
  console.log('Created a new database with demo data.');
}

const { app } = createApp({ db, config });

app.listen(config.port, () => {
  const lan = Object.values(networkInterfaces()).flat()
    .find((n) => n && n.family === 'IPv4' && !n.internal)?.address;
  console.log(`MedNurse API on http://localhost:${config.port}`);
  if (lan) console.log(`  on your network: http://${lan}:${config.port}`);
  console.log(`  LLM layer: ${config.llmProvider === 'gemini' ? `Gemini (${config.geminiModel})` : 'off (rules only)'}`);
  console.log(`  Demo mode: ${config.demoMode ? 'on' : 'off'}`);
  if (config.adminPin === '0000') console.log('  Admin PIN is the default 0000. Set ADMIN_PIN before exposing this server.');
  if (!config.adminPin) console.log('  Admin panel is locked until ADMIN_PIN is set.');
  if (config.caregiverPin === '1234') console.log("  Rahul's demo PIN is the default 1234. Set CAREGIVER_PIN before exposing this server.");
});
