/** Runtime configuration from environment variables (see .env.example). */

export interface Config {
  port: number;
  caregiverPin: string;
  adminPin: string;
  llmProvider: 'none' | 'gemini';
  geminiApiKey: string;
  geminiModel: string;
  llmTimeoutMs: number;
  demoMode: boolean;
  moodCheckinTime: string;
  dbFile?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const provider = (env.LLM_PROVIDER ?? 'none').toLowerCase();
  return {
    port: Number(env.PORT ?? 3001),
    caregiverPin: env.CAREGIVER_PIN ?? '1234',
    // On a hosted service (Render sets RENDER) there is no default: the admin panel stays
    // locked until ADMIN_PIN is set, so a public URL never accepts the demo PIN.
    adminPin: env.ADMIN_PIN || (env.RENDER ? '' : '0000'),
    llmProvider: provider === 'gemini' && env.GEMINI_API_KEY ? 'gemini' : 'none',
    geminiApiKey: env.GEMINI_API_KEY ?? '',
    geminiModel: env.GEMINI_MODEL || 'gemini-flash-latest',
    llmTimeoutMs: Number(env.LLM_TIMEOUT_MS ?? 3000),
    demoMode: (env.DEMO_MODE ?? '1') !== '0',
    moodCheckinTime: env.MOOD_CHECKIN_TIME ?? '10:00',
    dbFile: env.DB_FILE,
  };
}
