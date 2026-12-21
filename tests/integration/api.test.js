import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syncloom-api-'));
process.env.DATA_DIR = dataDir;
process.env.PUBLIC_BASE_URL = 'http://127.0.0.1:3000';
process.env.NODE_ENV = 'test';
process.env.ALLOW_PRIVATE_TARGETS = '0';

const { createApp } = await import('../../server/app.js');

let server;
let base;

before(async () => {
  const { app } = await createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(dataDir, { recursive: true, force: true });
});

const get = (path) => fetch(base + path);
const post = (path, body) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const validSession = () => ({
  version: 1,
  title: 'API test',
  layout: '2',
  loopAll: true,
  sharedAudio: false,
  session: { durationSec: 90, loop: true },
  videos: [
    { videoId: 'dQw4w9WgXcQ', cue: 12.5, volume: 90, rate: 1, loop: false },
    { videoId: 'aqz-KE-bpKQ', cue: 5, volume: 50, rate: 1.5, loop: true },
  ],
});

test('health endpoint reports readiness', async () => {
  const res = await get('/api/health');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.uptimeSeconds, 'number');
});

test('every marketing page renders with a title and no template leftovers', async () => {
  const paths = [
    '/', '/multi-view', '/browser-testing', '/how-it-works', '/features', '/guides',
    '/guides/sync-audio-cues', '/guides/youtube-view-counting', '/guides/safe-load-testing',
    '/faq', '/about', '/contact', '/privacy-policy', '/terms-of-service', '/disclaimer', '/cookie-policy',
  ];
  for (const pagePath of paths) {
    const res = await get(pagePath);
    assert.equal(res.status, 200, `${pagePath} should return 200`);
    const html = await res.text();
    assert.match(html, /<title>[^<]{10,}<\/title>/, `${pagePath} needs a title`);
    assert.match(html, /<h1[ >]/, `${pagePath} needs an h1`);
    assert.doesNotMatch(html, /<%=|<%/, `${pagePath} leaked a template tag`);
    assert.doesNotMatch(html, /\[object Object\]/, `${pagePath} leaked an object`);
  }
});

test('unknown pages return a styled 404', async () => {
  const res = await get('/definitely-not-a-page');
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /does not exist/i);
});

test('sitemap and robots expose canonical URLs', async () => {
  const sitemap = await get('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  const xml = await sitemap.text();
  assert.match(xml, /<urlset/);
  assert.match(xml, /\/multi-view/);

  const robots = await get('/robots.txt');
  assert.equal(robots.status, 200);
  const text = await robots.text();
  assert.match(text, /Sitemap:/);
  assert.match(text, /Disallow: \/api\//);
});

test('share round-trip preserves cues, order and settings', async () => {
  const created = await post('/api/share', validSession());
  assert.equal(created.status, 201);
  const { id, url, idUrl, code } = await created.json();
  assert.match(id, /^[a-z2-9]{10}$/);
  // The session travels inside the link so it survives restarts and works on
  // hosts without persistent storage.
  assert.match(url, /\/multi-view#s=v1\./);
  assert.match(idUrl, /\/multi-view\?s=/);
  assert.ok(code.startsWith('v1.'));

  const loaded = await get(`/api/share/${id}`);
  assert.equal(loaded.status, 200);
  const { session } = await loaded.json();
  assert.equal(session.videos.length, 2);
  assert.equal(session.videos[0].cue, 12.5);
  assert.equal(session.videos[1].cue, 5);
  assert.equal(session.videos[1].rate, 1.5);
  assert.equal(session.layout, '2');
  assert.equal(session.loopAll, true);
  assert.equal(session.session.durationSec, 90);
});

test('share rejects invalid payloads and unknown ids', async () => {
  const invalid = await post('/api/share', { videos: [{ videoId: 'bad' }] });
  assert.equal(invalid.status, 400);
  const body = await invalid.json();
  assert.equal(body.ok, false);
  assert.ok(Array.isArray(body.errors) && body.errors.length > 0);

  const missing = await get('/api/share/zzzzzzzzzz');
  assert.equal(missing.status, 404);

  const malformed = await get('/api/share/not-an-id');
  assert.ok([400, 404].includes(malformed.status));
});

test('contact form validates required fields', async () => {
  const empty = await post('/api/contact', {});
  assert.equal(empty.status, 400);
  const body = await empty.json();
  assert.ok(body.errors.name);
  assert.ok(body.errors.email);
  assert.ok(body.errors.message);
  assert.ok(body.errors.consent);

  const spam = await post('/api/contact', {
    name: 'Bot', email: 'bot@example.com', message: 'hello there', consent: true, website: 'http://spam.example',
  });
  assert.equal(spam.status, 400);

  const good = await post('/api/contact', {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    topic: 'bug',
    message: 'The sync button reports a slow start, which is correct but I expected it faster.',
    consent: true,
  });
  assert.equal(good.status, 201);
  const saved = await good.json();
  assert.equal(saved.ok, true);
  const files = await fs.readdir(path.join(dataDir, 'contact'));
  assert.ok(files.length >= 1, 'contact message should be persisted');
});

test('testing API requires an authorisation attestation', async () => {
  const res = await post('/api/testing/runs', {
    mode: 'pageview',
    startUrls: ['https://example.com/'],
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.ok(body.errors.authorised);
});

test('testing API rejects invalid configuration with field errors', async () => {
  const res = await post('/api/testing/runs', {
    authorised: true,
    mode: 'turbo',
    startUrls: ['not-a-url'],
    maxConcurrency: -2,
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'validation_failed');
  assert.ok(body.errors.mode);
  assert.ok(body.errors.startUrls);
  assert.ok(body.errors.maxConcurrency);
});

test('testing API blocks private targets when not explicitly allowed', async () => {
  const res = await post('/api/testing/runs', {
    authorised: true,
    mode: 'pageview',
    startUrls: ['http://127.0.0.1:9/'],
    maxConcurrency: 1,
    waitOnPage: 1,
    endAfterSeconds: 30,
    timeBudgetSeconds: 60,
    reserveSeconds: 5,
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.ok(body.errors.startUrls, 'private target must be reported on the URL field');
});

test('testing API lists runs and reports an unknown run', async () => {
  const list = await get('/api/testing/runs');
  assert.equal(list.status, 200);
  const body = await list.json();
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.runs));

  const missing = await get('/api/testing/runs/run_does_not_exist');
  assert.equal(missing.status, 404);
});

test('security headers are present on HTML responses', async () => {
  const res = await get('/multi-view');
  assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
});
