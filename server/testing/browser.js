import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { config } from '../config.js';
import { wildcardToRegExp } from '../../shared/testing-config.js';

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--autoplay-policy=no-user-gesture-required',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
];

function resolveExecutable() {
  if (config.testing.chromiumPath) {
    if (!fs.existsSync(config.testing.chromiumPath)) {
      throw new Error(`CHROMIUM_PATH points to "${config.testing.chromiumPath}", which does not exist.`);
    }
    return config.testing.chromiumPath;
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch {
    // playwright-core has no bundled browser download in this setup
  }
  const candidates = [
    process.env.CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  const found = candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  });
  if (!found) {
    throw new Error(
      'No Chromium/Chrome binary found. Install one (for example "npx playwright install chromium") or set CHROMIUM_PATH in .env.',
    );
  }
  return found;
}

/**
 * Launch Chromium and prove it can render a page before any test starts.
 * @param {{headed?: boolean}} options
 */
export async function launchBrowser({ headed = false } = {}) {
  const executablePath = resolveExecutable();
  const useHeaded = Boolean(headed) && config.testing.allowHeaded;
  const browser = await chromium.launch({
    executablePath,
    headless: !useHeaded,
    args: LAUNCH_ARGS,
    timeout: 30_000,
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setContent('<title>syncloom-launch-check</title><h1>ok</h1>', { timeout: 15_000 });
    const title = await page.title();
    if (title !== 'syncloom-launch-check') throw new Error('Browser rendered an unexpected document.');
  } finally {
    await context.close().catch(() => {});
  }
  return { browser, executablePath, headed: useHeaded };
}

/**
 * Build the route handler that applies URL patterns and resource-type blocks.
 * @param {{blockUrlPatterns: string[], blockResourceTypes: string[]}} configIn
 */
export function buildRouteHandler(configIn, onBlock) {
  const patterns = (configIn.blockUrlPatterns || []).map((p) => ({ raw: p, re: wildcardToRegExp(p) }));
  const types = new Set(configIn.blockResourceTypes || []);
  return async (route) => {
    const request = route.request();
    const url = request.url();
    const type = request.resourceType();
    if (types.has(type) || patterns.some((pattern) => pattern.re.test(url))) {
      await route.abort('blockedbyclient').catch(() => {});
      onBlock?.(url, type);
      return;
    }
    await route.continue().catch(() => {});
  };
}

/**
 * Create an isolated context. Every test gets a fresh cookie jar, cache and storage.
 * @param {import('playwright-core').Browser} browser
 * @param {object} cfg
 */
export async function createContext(browser, cfg, { onBlock } = {}) {
  const context = await browser.newContext({
    locale: cfg.locale,
    timezoneId: cfg.timezone,
    viewport: { width: 1366, height: 768 },
    ignoreHTTPSErrors: false,
    serviceWorkers: 'block',
    bypassCSP: false,
  });
  context.setDefaultTimeout(cfg.navigationTimeout);
  context.setDefaultNavigationTimeout(cfg.navigationTimeout);
  await context.route('**/*', buildRouteHandler(cfg, onBlock));
  return context;
}

/** @param {import('playwright-core').BrowserContext} context */
export async function closeContextQuietly(context) {
  if (!context) return;
  try {
    await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  } catch {
    // A context that refuses to close must not take the whole run down.
  }
}
