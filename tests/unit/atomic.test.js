import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicWrite, appendJsonl, readJson, readJsonl } from '../../server/lib/atomic.js';

async function tmpDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'syncloom-atomic-'));
}

test('atomicWrite leaves no temporary files behind', async () => {
  const dir = await tmpDir();
  const file = path.join(dir, 'summary.json');
  await atomicWrite(file, JSON.stringify({ a: 1 }));
  const files = await fs.readdir(dir);
  assert.deepEqual(files, ['summary.json']);
  assert.deepEqual(await readJson(file), { a: 1 });
});

test('atomicWrite replaces content without partial reads', async () => {
  const dir = await tmpDir();
  const file = path.join(dir, 'summary.json');
  await atomicWrite(file, JSON.stringify({ step: 1 }));
  await atomicWrite(file, JSON.stringify({ step: 2 }));
  assert.deepEqual(await readJson(file), { step: 2 });
});

test('appendJsonl appends one record per line and reads it back', async () => {
  const dir = await tmpDir();
  const file = path.join(dir, 'views.jsonl');
  await appendJsonl(file, { index: 1, status: 'success' });
  await appendJsonl(file, { index: 2, status: 'failed' });
  const records = await readJsonl(file);
  assert.equal(records.length, 2);
  assert.equal(records[1].status, 'failed');
  const raw = await fs.readFile(file, 'utf8');
  assert.equal(raw.trim().split('\n').length, 2);
});

test('readJson surfaces a clear error for a missing file', async () => {
  const dir = await tmpDir();
  await assert.rejects(() => readJson(path.join(dir, 'nope.json')), (error) => error.code === 'ENOENT');
});
