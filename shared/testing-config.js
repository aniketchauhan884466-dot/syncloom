/**
 * Browser-testing configuration: defaults, limits, field metadata and validation.
 * Shared by the dashboard UI (inline errors) and the server (authoritative check).
 */

export const MODES = [
  {
    id: 'pageview',
    label: 'Pageview',
    tagline: 'Load pages and verify they render',
    description:
      'Opens each start URL in an isolated browser context, waits for the document, records HTTP status, title, timing and resource failures. Optionally crawls same-origin links to a bounded depth.',
  },
  {
    id: 'video',
    label: 'Video player',
    tagline: 'Verify that a player really plays',
    description:
      'Opens the page, detects an HTML5 or embedded player, starts playback and measures whether the playhead actually advances. Reports player errors, buffering and platform blocks verbatim. It never claims a view was counted.',
  },
  {
    id: 'stress',
    label: 'Stress test',
    tagline: 'Measure latency and error rate under load',
    description:
      'Sends a bounded number of HTTP requests with controlled concurrency and records latency percentiles, status-code distribution and throughput. Use only on infrastructure you own or are authorised to load-test.',
  },
];

export const MODE_IDS = MODES.map((m) => m.id);

export const RESOURCE_TYPES = [
  'document', 'stylesheet', 'image', 'media', 'font',
  'script', 'xhr', 'fetch', 'websocket', 'manifest', 'texttrack', 'eventsource', 'other',
];

export const DEFAULTS = Object.freeze({
  mode: 'pageview',
  startUrls: [],
  enableCrawling: false,
  crawlingLinkSelector: 'a[href]',
  maxConcurrency: 2,
  waitOnPage: 3,
  endAfterSeconds: 60,
  blockUrlPatterns: [],
  blockResourceTypes: [],
  maxCrawlHops: 1,
  timeBudgetSeconds: 300,
  reserveSeconds: 10,
  headed: false,
  locale: 'en-US',
  timezone: 'UTC',
  navigationTimeout: 30000,
  playerTimeout: 15000,
  requestCount: 50,
});

export const LIMITS = Object.freeze({
  startUrls: { min: 1, max: 10 },
  maxConcurrency: { min: 1, max: 6 },
  maxConcurrencyStress: { min: 1, max: 50 },
  waitOnPage: { min: 0, max: 120 },
  endAfterSeconds: { min: 5, max: 86400 },
  timeBudgetSeconds: { min: 10, max: 86400 },
  reserveSeconds: { min: 0, max: 3600 },
  maxCrawlHops: { min: 0, max: 5 },
  navigationTimeout: { min: 1000, max: 120000 },
  playerTimeout: { min: 1000, max: 300000 },
  requestCount: { min: 1, max: 5000 },
});

/** Field metadata used to render the settings form and tooltips. */
export const FIELD_META = [
  {
    group: 'Target',
    fields: [
      { key: 'mode', label: 'Execution mode', type: 'select', options: MODES.map((m) => ({ value: m.id, label: m.label })), help: 'What the engine should verify on each visit.' },
      { key: 'startUrls', label: 'Start URLs', type: 'urls', help: 'One URL per line. Only sites you own or are authorised to test. Private and loopback addresses are blocked by default.' },
      { key: 'requestCount', label: 'Request volume', type: 'number', min: 1, max: 5000, step: 1, modes: ['stress'], help: 'Total HTTP requests to send in stress mode.' },
    ],
  },
  {
    group: 'Crawling',
    fields: [
      { key: 'enableCrawling', label: 'Crawl same-origin links', type: 'boolean', modes: ['pageview'], help: 'Follow links found on each page. Stays on the same origin and respects the hop limit.' },
      { key: 'crawlingLinkSelector', label: 'Link selector', type: 'text', modes: ['pageview'], help: 'CSS selector used to discover links when crawling.' },
      { key: 'maxCrawlHops', label: 'Maximum crawl depth', type: 'number', min: 0, max: 5, step: 1, modes: ['pageview'], help: '0 visits only the start URLs, 1 follows links from them, and so on.' },
    ],
  },
  {
    group: 'Limits',
    fields: [
      { key: 'maxConcurrency', label: 'Concurrency', type: 'number', min: 1, max: 6, step: 1, help: 'Parallel browser contexts (or parallel requests in stress mode). Each context costs roughly 60–120 MB of RAM.' },
      { key: 'endAfterSeconds', label: 'Stop after (seconds)', type: 'number', min: 5, max: 86400, step: 1, help: 'Wall-clock limit for new work. Running tasks finish before the engine shuts down.' },
      { key: 'timeBudgetSeconds', label: 'Time budget (seconds)', type: 'number', min: 10, max: 86400, step: 1, help: 'Hard ceiling for the whole run, including shutdown.' },
      { key: 'reserveSeconds', label: 'Shutdown reserve (seconds)', type: 'number', min: 0, max: 3600, step: 1, help: 'Time kept back inside the budget for closing contexts and writing reports.' },
      { key: 'waitOnPage', label: 'Wait on page (seconds)', type: 'number', min: 0, max: 120, step: 1, help: 'How long to stay on a page before recording the result.' },
    ],
  },
  {
    group: 'Browser',
    fields: [
      { key: 'headed', label: 'Visible browser window', type: 'boolean', help: 'Runs Chromium with a window. Requires a graphical session; on a headless server leave this off.' },
      { key: 'locale', label: 'Locale', type: 'text', help: 'Browser locale, for example en-US or de-DE.' },
      { key: 'timezone', label: 'Timezone', type: 'text', help: 'IANA timezone name, for example Europe/Berlin.' },
      { key: 'navigationTimeout', label: 'Navigation timeout (ms)', type: 'number', min: 1000, max: 120000, step: 500, help: 'Maximum time for a page navigation before it is recorded as a timeout.' },
      { key: 'playerTimeout', label: 'Player timeout (ms)', type: 'number', min: 1000, max: 300000, step: 500, modes: ['video'], help: 'Maximum time to wait for a player to appear and start.' },
    ],
  },
  {
    group: 'Blocking',
    fields: [
      { key: 'blockUrlPatterns', label: 'Blocked URL patterns', type: 'patterns', help: 'One wildcard pattern per line, for example *analytics* or https://cdn.example.com/*. Matching requests are aborted and counted.' },
      { key: 'blockResourceTypes', label: 'Blocked resource types', type: 'multiselect', options: RESOURCE_TYPES.map((t) => ({ value: t, label: t })), help: 'Resource categories the browser should not download.' },
    ],
  },
];

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const toNumber = (value) => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
};

const toBoolean = (value) => {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 'on' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 'off' || value === 0 || value === '0' || value === '') return false;
  return null;
};

/**
 * @param {string} input
 * @returns {string|null} error message or null when valid
 */
export function checkHttpUrl(input) {
  if (typeof input !== 'string' || !input.trim()) return 'Enter a URL.';
  const raw = input.trim();
  if (raw.length > 2048) return 'URL is longer than 2048 characters.';
  let url;
  try {
    url = new URL(raw);
  } catch {
    return 'This is not a valid absolute URL. Include http:// or https://.';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `Only http and https URLs are supported (got ${url.protocol.replace(':', '')}).`;
  }
  if (!url.hostname) return 'The URL has no hostname.';
  if (url.username || url.password) return 'Remove embedded credentials from the URL.';
  return null;
}

/**
 * Convert a wildcard pattern to a RegExp. Everything except `*` is escaped.
 * @param {string} pattern
 */
export function wildcardToRegExp(pattern) {
  const escaped = String(pattern).split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(escaped, 'i');
}

function normaliseList(value, errors, field) {
  if (value === undefined || value === null || value === '') return [];
  let list = value;
  if (typeof value === 'string') list = value.split(/\r?\n/);
  if (!Array.isArray(list)) {
    errors[field] = 'Expected a list of values.';
    return [];
  }
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') {
      errors[field] = 'Every entry must be a string.';
      return [];
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > 200) {
      errors[field] = 'One entry is longer than 200 characters.';
      return [];
    }
    out.push(trimmed);
  }
  return out;
}

/**
 * Validate a raw configuration object.
 * @param {unknown} raw
 * @returns {{ok: boolean, errors: Record<string,string>, warnings: string[], config: object|null}}
 */
export function validateConfig(raw) {
  const errors = {};
  const warnings = [];

  if (!isPlainObject(raw)) {
    return { ok: false, errors: { _: 'Configuration must be a JSON object.' }, warnings, config: null };
  }
  const input = /** @type {Record<string, any>} */ (raw);

  // mode
  const mode = input.mode === undefined ? DEFAULTS.mode : String(input.mode);
  if (!MODE_IDS.includes(mode)) {
    errors.mode = `Unknown mode "${mode}". Supported modes: ${MODE_IDS.join(', ')}.`;
  }

  // startUrls
  let urls = input.startUrls;
  if (typeof urls === 'string') urls = urls.split(/\r?\n/);
  if (!Array.isArray(urls)) {
    errors.startUrls = 'Provide at least one start URL.';
    urls = [];
  } else {
    urls = urls.map((u) => (typeof u === 'string' ? u.trim() : u)).filter((u) => u !== '' && u !== null && u !== undefined);
  }
  if (urls.length === 0) {
    errors.startUrls = 'Add at least one start URL.';
  } else if (urls.length > LIMITS.startUrls.max) {
    errors.startUrls = `At most ${LIMITS.startUrls.max} start URLs are allowed.`;
  } else {
    for (const candidate of urls) {
      const problem = checkHttpUrl(candidate);
      if (problem) {
        errors.startUrls = `"${String(candidate).slice(0, 80)}": ${problem}`;
        break;
      }
    }
  }
  const uniqueUrls = [];
  const seen = new Set();
  for (const url of urls) {
    if (typeof url !== 'string') continue;
    if (seen.has(url)) {
      warnings.push(`Duplicate start URL removed: ${url}`);
      continue;
    }
    seen.add(url);
    uniqueUrls.push(url);
  }

  const numeric = (key, limits, { integer = true } = {}) => {
    const fallback = DEFAULTS[key];
    if (input[key] === undefined || input[key] === null || input[key] === '') return fallback;
    const n = toNumber(input[key]);
    if (!Number.isFinite(n)) {
      errors[key] = `${key} must be a number.`;
      return fallback;
    }
    if (integer && !Number.isInteger(n)) {
      errors[key] = `${key} must be a whole number.`;
      return fallback;
    }
    if (n < limits.min || n > limits.max) {
      errors[key] = `${key} must be between ${limits.min} and ${limits.max} (got ${n}).`;
      return fallback;
    }
    return n;
  };

  const bool = (key) => {
    if (input[key] === undefined) return DEFAULTS[key];
    const v = toBoolean(input[key]);
    if (v === null) {
      errors[key] = `${key} must be true or false.`;
      return DEFAULTS[key];
    }
    return v;
  };

  const isStress = mode === 'stress';
  const concurrencyLimits = isStress ? LIMITS.maxConcurrencyStress : LIMITS.maxConcurrency;
  const maxConcurrency = numeric('maxConcurrency', concurrencyLimits);
  const waitOnPage = numeric('waitOnPage', LIMITS.waitOnPage);
  const endAfterSeconds = numeric('endAfterSeconds', LIMITS.endAfterSeconds);
  const timeBudgetSeconds = numeric('timeBudgetSeconds', LIMITS.timeBudgetSeconds);
  const reserveSeconds = numeric('reserveSeconds', LIMITS.reserveSeconds);
  const maxCrawlHops = numeric('maxCrawlHops', LIMITS.maxCrawlHops);
  const navigationTimeout = numeric('navigationTimeout', LIMITS.navigationTimeout);
  const playerTimeout = numeric('playerTimeout', LIMITS.playerTimeout);
  const requestCount = numeric('requestCount', LIMITS.requestCount);

  if (isStress && maxConcurrency > 20) {
    warnings.push('Concurrency above 20 can saturate the host network stack. Start lower and increase gradually.');
  }

  const enableCrawling = bool('enableCrawling');
  if (enableCrawling && mode !== 'pageview') {
    errors.enableCrawling = 'Crawling is only available in Pageview mode. Disable it or switch mode.';
  }
  if (!enableCrawling && maxCrawlHops > 0 && mode === 'pageview') {
    warnings.push('Maximum crawl depth is set but crawling is disabled, so only the start URLs are visited.');
  }

  if (reserveSeconds >= timeBudgetSeconds - 5) {
    errors.reserveSeconds = `The shutdown reserve (${reserveSeconds}s) must be at least 5 seconds smaller than the time budget (${timeBudgetSeconds}s).`;
  }
  const effectiveSeconds = Math.max(0, Math.min(endAfterSeconds, timeBudgetSeconds - reserveSeconds));
  if (endAfterSeconds > timeBudgetSeconds - reserveSeconds) {
    warnings.push(
      `"Stop after" is longer than the time budget allows. New work will stop after ${effectiveSeconds}s.`,
    );
  }

  let crawlingLinkSelector = input.crawlingLinkSelector === undefined ? DEFAULTS.crawlingLinkSelector : String(input.crawlingLinkSelector).trim();
  if (!crawlingLinkSelector) {
    errors.crawlingLinkSelector = 'The link selector cannot be empty.';
    crawlingLinkSelector = DEFAULTS.crawlingLinkSelector;
  } else if (crawlingLinkSelector.length > 200) {
    errors.crawlingLinkSelector = 'The link selector is too long.';
  }

  const locale = input.locale === undefined || input.locale === '' ? DEFAULTS.locale : String(input.locale).trim();
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale)) {
    errors.locale = 'Use a BCP 47 locale such as en-US or de-DE.';
  }

  const timezone = input.timezone === undefined || input.timezone === '' ? DEFAULTS.timezone : String(input.timezone).trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    errors.timezone = `"${timezone}" is not a known IANA timezone.`;
  }

  const blockUrlPatterns = normaliseList(input.blockUrlPatterns, errors, 'blockUrlPatterns');
  const blockResourceTypes = normaliseList(input.blockResourceTypes, errors, 'blockResourceTypes');
  const unknownTypes = blockResourceTypes.filter((t) => !RESOURCE_TYPES.includes(t));
  if (unknownTypes.length) {
    errors.blockResourceTypes = `Unknown resource type(s): ${unknownTypes.join(', ')}.`;
  }

  const headed = bool('headed');

  const config = {
    mode,
    startUrls: uniqueUrls,
    enableCrawling,
    crawlingLinkSelector,
    maxConcurrency,
    waitOnPage,
    endAfterSeconds,
    blockUrlPatterns,
    blockResourceTypes,
    maxCrawlHops,
    timeBudgetSeconds,
    reserveSeconds,
    headed,
    locale,
    timezone,
    navigationTimeout,
    playerTimeout,
    requestCount,
    effectiveSeconds,
  };

  return { ok: Object.keys(errors).length === 0, errors, warnings, config: Object.keys(errors).length === 0 ? config : null };
}
