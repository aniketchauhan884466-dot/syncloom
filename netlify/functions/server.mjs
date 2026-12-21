/**
 * Netlify Functions adapter (v1 event signature).
 *
 * Netlify hands the function an event object, not a Node request/response pair.
 * Rather than emulate ServerResponse (which breaks streaming and static files),
 * the Express app runs on a loopback HTTP server inside the function instance and
 * the event is proxied to it. One extra local hop, exact Express behaviour.
 */
import http from 'node:http';
import { createApp } from '../../server/app.js';

let serverPromise = null;

function ensureServer() {
  if (!serverPromise) {
    serverPromise = (async () => {
      const { app } = await createApp();
      const server = http.createServer(app);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      return server.address().port;
    })().catch((error) => {
      serverPromise = null;
      throw error;
    });
  }
  return serverPromise;
}

function proxy(port, event) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method: event.httpMethod,
        path: `${event.path}${event.rawQuery ? `?${event.rawQuery}` : ''}`,
        headers: { ...(event.headers || {}), host: 'localhost' },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const headers = { ...response.headers };
          delete headers['transfer-encoding'];
          resolve({
            statusCode: response.statusCode,
            headers,
            isBase64Encoded: true,
            body: Buffer.concat(chunks).toString('base64'),
          });
        });
      },
    );
    request.on('error', reject);
    if (event.body) {
      request.write(Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8'));
    }
    request.end();
  });
}

export async function handler(event) {
  try {
    const port = await ensureServer();
    return await proxy(port, event);
  } catch (error) {
    return {
      statusCode: 500,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'bootstrap_failed', message: error.message }),
      isBase64Encoded: false,
    };
  }
}

export default handler;
