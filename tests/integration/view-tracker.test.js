import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syncloom-tracker-'));
process.env.DATA_DIR = dataDir;
process.env.PUBLIC_BASE_URL = 'http://127.0.0.1:3000';
process.env.NODE_ENV = 'test';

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

const post = (path, body) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

test('view tracker page renders with its heading', async () => {
  const response = await fetch(`${base}/view-tracker`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /YouTube View Tracker/);
  assert.match(html, /This tool reads, it never writes/);
  assert.doesNotMatch(html, /<%=|%>/);
});

test('tracker starts empty', async () => {
  const response = await fetch(`${base}/api/view-tracker`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.items, []);
});

test('tracker rejects a request without urls', async () => {
  const response = await post('/api/view-tracker', { urls: [] });
  assert.equal(response.status, 400);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.equal(data.error, 'missing_urls');
});

test('tracker rejects a batch over the per-request limit', async () => {
  const urls = Array.from({ length: 11 }, (_, index) => `https://youtu.be/dQw4w9WgXc${String(index).padStart(2, '0')}`);
  const response = await post('/api/view-tracker', { urls });
  assert.equal(response.status, 400);
  const data = await response.json();
  assert.equal(data.error, 'too_many_urls');
});

test('tracker reports unusable links instead of inventing a result', async () => {
  const response = await post('/api/view-tracker', { urls: ['definitely not a link'] });
  assert.equal(response.status, 422);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.equal(data.failed[0].error, 'Not a YouTube video link or id.');
});

test('removing an unknown video is a 404, not a silent success', async () => {
  const response = await fetch(`${base}/api/view-tracker/dQw4w9WgXcQ`, { method: 'DELETE' });
  assert.equal(response.status, 404);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.equal(data.error, 'not_tracked');
});

test('snapshot of an untracked video is reported as a failure', async () => {
  const response = await post('/api/view-tracker/snapshot', { videoIds: ['dQw4w9WgXcQ'] });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.failed[0].videoId, 'dQw4w9WgXcQ');
  assert.match(data.failed[0].error, /not tracked/i);
});
