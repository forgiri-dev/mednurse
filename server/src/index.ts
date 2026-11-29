/** Entry point: `npm run dev` (with the Vite client) or `npm start` (serves the built client). */
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { DEFAULT_DB_FILE, openDb } from './db/db.ts';
import { seed } from './db/seed.ts';
import { loadConfig } from './config.ts';
import { createApp } from './app.ts';

const config = loadConfig();
const file = config.dbFile ?? DEFAULT_DB_FILE;
const fresh = !existsSync(file);
const db = openDb(file);
if (fresh) {
  seed(db, Date.now());
  console.log('Created a new database with demo data.');
}

const { app } = createApp({ db, config });

app.listen(config.port, () => {
  const lan = Object.values(networkInterfaces()).flat()
    .find((n) => n && n.family === 'IPv4' && !n.internal)?.address;
  console.log(`MedNurse API on http://localhost:${config.port}`);
  if (lan) console.log(`  on your network: http://${lan}:${config.port}`);
  console.log(`  LLM layer: ${config.llmProvider === 'gemini' ? `Gemini (${config.geminiModel})` : 'off (rules only)'}`);
  console.log(`  Demo mode: ${config.demoMode ? 'on' : 'off'} · caregiver PIN: ${config.caregiverPin === '1234' ? '1234 (default)' : 'set'}`);
});
