import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

const bool = (value, fallback) => {
  if (value === undefined) return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
};
const int = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
};

const port = int(process.env.PORT, 12000, 1, 65535);

// Serverless hosts expose a read-only tree and a writable /tmp that is wiped
// between invocations, so detection decides storage and the testing engine.
const platform =
  process.env.PLATFORM ||
  (process.env.VERCEL || process.env.NETLIFY || process.env.CF_PAGES ? 'serverless' : 'server');
const serverless = platform === 'serverless';
const storage = process.env.STORAGE || (serverless ? 'memory' : 'file');
const defaultDataDir = serverless ? path.join(os.tmpdir(), 'syncloom-data') : 'data';

export const config = {
  port,
  host: process.env.HOST || '0.0.0.0',
  env: process.env.NODE_ENV || 'development',
  siteName: process.env.SITE_NAME || 'SyncLoom',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  trustProxy: bool(process.env.TRUST_PROXY, false),
  platform,
  serverless,
  storage,
  dataDir: path.resolve(ROOT_DIR, process.env.DATA_DIR || defaultDataDir),
  contactToEmail: process.env.CONTACT_TO_EMAIL || 'hello@syncloom.example',
  contactWebhookUrl: process.env.CONTACT_WEBHOOK_URL || '',
  adsense: {
    enabled: bool(process.env.ADSENSE_ENABLED, false),
    client: process.env.ADSENSE_CLIENT || '',
    slotTop: process.env.ADSENSE_SLOT_TOP || '',
    slotContent: process.env.ADSENSE_SLOT_CONTENT || '',
  },
  youtube: {
    apiKey: process.env.YOUTUBE_API_KEY || '',
    cacheTtlMs: int(process.env.YOUTUBE_CACHE_TTL_SECONDS, 300, 30, 86400) * 1000,
    requestTimeoutMs: int(process.env.YOUTUBE_TIMEOUT_MS, 8000, 1000, 30000),
  },
  testing: {
    allowPrivateTargets: bool(process.env.ALLOW_PRIVATE_TARGETS, false),
    allowHeaded: bool(process.env.ALLOW_HEADED, false),
    chromiumPath: process.env.CHROMIUM_PATH || '',
    maxConcurrentRuns: int(process.env.MAX_CONCURRENT_RUNS, 2, 1, 8),
    maxRetainedRuns: int(process.env.MAX_RETAINED_RUNS, 40, 5, 500),
    runRetentionMs: int(process.env.RUN_RETENTION_HOURS, 72, 1, 720) * 3600_000,
  },
  rateLimit: {
    windowMs: int(process.env.RATE_WINDOW_MS, 60_000, 1000, 3_600_000),
    youtube: int(process.env.RATE_YOUTUBE, 60, 5, 10_000),
    share: int(process.env.RATE_SHARE, 30, 5, 10_000),
    testing: int(process.env.RATE_TESTING, 10, 2, 1_000),
    contact: int(process.env.RATE_CONTACT, 5, 1, 1_000),
  },
  maxShareBytes: 24_576,
  // Where to send visitors when the running host cannot build the source ZIP
  // (serverless bundles usually omit the repository).
  sourceUrl: process.env.SOURCE_URL || '',
};

export const paths = {
  public: path.join(ROOT_DIR, 'public'),
  shared: path.join(ROOT_DIR, 'shared'),
  views: path.join(ROOT_DIR, 'views'),
  data: config.dataDir,
  runs: path.join(config.dataDir, 'runs'),
  shares: path.join(config.dataDir, 'shares'),
  contact: path.join(config.dataDir, 'contact'),
};
