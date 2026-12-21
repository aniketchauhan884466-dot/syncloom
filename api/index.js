/**
 * Serverless entry point for Vercel (and any host that hands a Node
 * `(req, res)` pair to a module). The Express app is built once per instance and
 * reused across invocations.
 */
import { createApp } from '../server/app.js';

let appPromise = null;

function getApp() {
  if (!appPromise) {
    appPromise = createApp().catch((error) => {
      appPromise = null;
      throw error;
    });
  }
  return appPromise;
}

export default async function handler(req, res) {
  try {
    const { app } = await getApp();
    return app(req, res);
  } catch (error) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: 'bootstrap_failed', message: error.message }));
  }
}
