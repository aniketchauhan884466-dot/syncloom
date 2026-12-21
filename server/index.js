import './env.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { createLogger } from './lib/logger.js';
import { pruneShares } from './lib/shares.js';

const log = createLogger('startup');

const { app, manager } = await createApp();

const server = app.listen(config.port, config.host, () => {
  log.info(`${config.siteName} listening on http://${config.host}:${config.port}`);
  log.info(`Public base URL: ${config.publicBaseUrl}`);
  log.info(`YouTube Data API: ${config.youtube.apiKey ? 'configured' : 'not configured (oEmbed + public pages)'}`);
  log.info(`Private test targets: ${config.testing.allowPrivateTargets ? 'ALLOWED' : 'blocked'}`);
  log.info(`AdSense: ${config.adsense.enabled ? 'enabled' : 'disabled'}`);
});

pruneShares().then((removed) => {
  if (removed) log.info(`Pruned ${removed} expired shared sessions.`);
}).catch(() => {});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.warn(`${signal} received, shutting down.`);
  server.close();
  for (const run of manager.runs.values()) {
    run.requestStop('server_shutdown');
  }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && manager.runs.size && [...manager.runs.values()].some((run) => run.status === 'running')) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  for (const run of manager.runs.values()) {
    await run.forceClose().catch(() => {});
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  log.error(`Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
});
