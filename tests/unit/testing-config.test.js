import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, MODES, MODE_IDS, RESOURCE_TYPES } from '../../shared/testing-config.js';

const base = () => ({
  mode: 'pageview',
  startUrls: ['https://example.com/'],
  maxConcurrency: 2,
  waitOnPage: 3,
  endAfterSeconds: 60,
  timeBudgetSeconds: 300,
  reserveSeconds: 10,
  navigationTimeout: 30000,
  playerTimeout: 15000,
  locale: 'en-US',
  timezone: 'UTC',
  enableCrawling: false,
  crawlingLinkSelector: 'a[href]',
  maxCrawlHops: 1,
  blockUrlPatterns: [],
  blockResourceTypes: [],
  headed: false,
  requestCount: 50,
});

test('exposes the three documented modes', () => {
  assert.deepEqual(MODE_IDS, ['pageview', 'video', 'stress']);
  assert.equal(MODES.length, 3);
});

test('accepts a valid configuration and applies defaults', () => {
  const result = validateConfig(base());
  assert.deepEqual(result.errors, {});
  assert.equal(result.config.mode, 'pageview');
  assert.equal(result.config.startUrls.length, 1);
  assert.ok(result.config.effectiveSeconds > 0);
});

test('rejects an unknown mode', () => {
  const result = validateConfig({ ...base(), mode: 'turbo' });
  assert.ok(result.errors.mode);
});

test('rejects missing and malformed URLs', () => {
  assert.ok(validateConfig({ ...base(), startUrls: [] }).errors.startUrls);
  assert.ok(validateConfig({ ...base(), startUrls: ['not a url'] }).errors.startUrls);
  assert.ok(validateConfig({ ...base(), startUrls: ['ftp://example.com'] }).errors.startUrls);
  assert.ok(validateConfig({ ...base(), startUrls: ['javascript:alert(1)'] }).errors.startUrls);
});

test('rejects negative durations and out-of-range concurrency', () => {
  assert.ok(validateConfig({ ...base(), waitOnPage: -1 }).errors.waitOnPage);
  assert.ok(validateConfig({ ...base(), endAfterSeconds: -5 }).errors.endAfterSeconds);
  assert.ok(validateConfig({ ...base(), timeBudgetSeconds: 5 }).errors.timeBudgetSeconds);
  assert.ok(validateConfig({ ...base(), maxConcurrency: 0 }).errors.maxConcurrency);
  assert.ok(validateConfig({ ...base(), maxConcurrency: 999 }).errors.maxConcurrency);
});

test('rejects a reserve that consumes the whole budget', () => {
  const result = validateConfig({ ...base(), timeBudgetSeconds: 60, reserveSeconds: 60 });
  assert.ok(result.errors.reserveSeconds);
});

test('rejects unknown resource types and bad timezones', () => {
  const badType = validateConfig({ ...base(), blockResourceTypes: ['telepathy'] });
  assert.ok(badType.errors.blockResourceTypes);
  assert.ok(RESOURCE_TYPES.includes('image'));

  const badZone = validateConfig({ ...base(), timezone: 'Mars/Olympus' });
  assert.ok(badZone.errors.timezone);
});

test('warns about conflicting crawl settings without silently changing them', () => {
  const result = validateConfig({ ...base(), enableCrawling: false, maxCrawlHops: 3 });
  assert.deepEqual(result.errors, {});
  assert.equal(result.config.maxCrawlHops, 3);
  assert.ok(result.warnings.some((warning) => /crawl/i.test(warning)));
});

test('stress mode requires a request count within limits', () => {
  const ok = validateConfig({ ...base(), mode: 'stress', requestCount: 25 });
  assert.deepEqual(ok.errors, {});
  assert.ok(validateConfig({ ...base(), mode: 'stress', requestCount: 0 }).errors.requestCount);
  assert.ok(validateConfig({ ...base(), mode: 'stress', requestCount: 100000 }).errors.requestCount);
});
