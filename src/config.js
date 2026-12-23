import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

export function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile();

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT_DIR, 'data');

export const ENV_DEFAULTS = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 3030),
  dataDir: DATA_DIR,
  appUser: process.env.APP_USER || 'admin',
  appPassword: process.env.APP_PASSWORD || '',
  apiKey: process.env.API_KEY || '',
  provider: process.env.SMS_PROVIDER || 'simulator',
  brandName: process.env.BRAND_NAME || 'MiEmpresa',
  shortCodeDisplay: process.env.SHORT_CODE_DISPLAY || '89024',
  costPerSmsCop: Number(process.env.COST_PER_SMS_COP || 20),
  onurixClient: process.env.ONURIX_CLIENT || '',
  onurixKey: process.env.ONURIX_KEY || '',
  hablameApiKey: process.env.HABLAME_API_KEY || '',
  vonageApiKey: process.env.VONAGE_API_KEY || '',
  vonageApiSecret: process.env.VONAGE_API_SECRET || '',
  vonageFrom: process.env.VONAGE_FROM || '',
};
