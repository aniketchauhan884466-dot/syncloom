import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.PLATFORM = 'serverless';
process.env.ALLOW_PRIVATE_TARGETS = '1';
process.env.DATA_DIR = path.join(os.tmpdir(), `syncloom-test-${process.pid}`);

function startTarget() {
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><head><title>Slow page</title></head><body><video src="a.mp4"></video></body></html>');
      }, 1500);
      return;
    }
    if (req.url === '/missing') {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<html><head><title>Not found</title></head></html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><title>Fixture page</title></head><body><video src="x.mp4"></video><a href="/missing">x</a></body></html>');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function waitFor(run, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('run did not finish')), timeoutMs);
    run.once('done', () => {
      clearTimeout(timer);
      resolve(run);
    });
  });
}

test('serverless engine refuses video mode with an explanation', async () => {
  const { HttpRunManager } = await import('../../server/testing/http-engine.js');
  const { ValidationError } = await import('../../server/testing/engine.js');
  const manager = new HttpRunManager();
  const { server, port } = await startTarget();
  try {
    await assert.rejects(
      () => manager.create({ mode: 'video', startUrls: [`http://127.0.0.1:${port}/`], authorised: true }),
      (error) => {
        assert.ok(error instanceof ValidationError);
        assert.match(error.errors.mode, /browser/i);
        return true;
      },
    );
  } finally {
    server.close();
  }
});

test('pageview run measures real responses and keeps artifacts', async () => {
  const { HttpRunManager } = await import('../../server/testing/http-engine.js');
  const manager = new HttpRunManager();
  const { server, port } = await startTarget();
  try {
    const run = await manager.create({
      mode: 'pageview',
      startUrls: [`http://127.0.0.1:${port}/`],
      maxConcurrency: 1,
      endAfterSeconds: 20,
      authorised: true,
    });
    await waitFor(run);

    assert.equal(run.status, 'completed');
    assert.equal(run.summary.engine, 'http');
    assert.equal(run.stats.attempted, 1);
    assert.equal(run.stats.success, 1);
    assert.equal(run.results[0].pageTitle, 'Fixture page');
    assert.equal(run.results[0].httpStatus, 200);
    assert.equal(run.results[0].playerDetected, true);
    assert.ok(run.results[0].latencyMs >= 0);

    const summary = await manager.readArtifact(run.id, 'summary.json');
    const jsonl = await manager.readArtifact(run.id, 'views.jsonl');
    const log = await manager.readArtifact(run.id, 'log.txt');
    assert.equal(JSON.parse(summary.toString()).attemptedTests, 1);
    assert.equal(JSON.parse(jsonl.toString().trim().split('\n')[0]).pageTitle, 'Fixture page');
    assert.match(log.toString(), /HTTP engine/);
  } finally {
    server.close();
  }
});

test('a 404 page is recorded as a failure, not a success', async () => {
  const { HttpRunManager } = await import('../../server/testing/http-engine.js');
  const manager = new HttpRunManager();
  const { server, port } = await startTarget();
  try {
    const run = await manager.create({
      mode: 'pageview',
      startUrls: [`http://127.0.0.1:${port}/missing`],
      maxConcurrency: 1,
      endAfterSeconds: 15,
      authorised: true,
    });
    await waitFor(run);
    assert.equal(run.stats.failed, 1);
    assert.equal(run.stats.success, 0);
    assert.equal(run.results[0].httpStatus, 404);
    assert.match(run.results[0].errorMessage, /404/);
  } finally {
    server.close();
  }
});

test('stress run reports latency aggregates for every request', async () => {
  const { HttpRunManager } = await import('../../server/testing/http-engine.js');
  const manager = new HttpRunManager();
  const { server, port } = await startTarget();
  try {
    const run = await manager.create({
      mode: 'stress',
      startUrls: [`http://127.0.0.1:${port}/`],
      requestCount: 6,
      maxConcurrency: 3,
      endAfterSeconds: 25,
      authorised: true,
    });
    await waitFor(run, 15000);

    assert.equal(run.stats.attempted, 6);
    assert.equal(run.stats.success, 6);
    assert.equal(run.aggregates.statusCodes['200'], 6);
    assert.ok(run.aggregates.latencyMs.p95 >= 0);
    assert.equal(run.aggregates.errorRate, 0);
  } finally {
    server.close();
  }
});

test('stop aborts an in-flight request and marks the run stopped', async () => {
  const { HttpRunManager } = await import('../../server/testing/http-engine.js');
  const manager = new HttpRunManager();
  const { server, port } = await startTarget();
  try {
    const run = await manager.create({
      mode: 'pageview',
      startUrls: [`http://127.0.0.1:${port}/slow`],
      maxConcurrency: 1,
      endAfterSeconds: 30,
      navigationTimeout: 20000,
      authorised: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const stopped = await manager.stop(run.id);
    assert.equal(stopped, true);
    await waitFor(run);
    assert.equal(run.status, 'stopped');
    assert.equal(run.stopReason, 'user_request');
    assert.equal(run.stats.success, 0);
  } finally {
    server.close();
  }
});
