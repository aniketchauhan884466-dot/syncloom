# Deployment

> Deploying for free on Vercel, Netlify or a small VPS? Start with
> [DEPLOY-FREE.md](DEPLOY-FREE.md). This file covers the full server install
> (Docker, systemd, nginx, TLS, sizing).

## What the server needs

- Node.js 20.11+ and `npm install` (four small dependencies, no build step).
- A Chromium/Chrome binary for the testing lab. `playwright-core` does not
  download one; install it from your OS package manager or point
  `CHROMIUM_PATH` at an existing binary.
- A writable `DATA_DIR` (default `./data`).
- Outbound HTTPS for YouTube metadata and for any site a test targets.

The multi view page works without a browser on the server; only the testing lab
needs Chromium.

## Environment

```bash
PUBLIC_BASE_URL=https://syncloom.example.com
NODE_ENV=production
TRUST_PROXY=1
ALLOW_PRIVATE_TARGETS=0
MAX_CONCURRENT_RUNS=2
DATA_DIR=/var/lib/syncloom
```

Put `PUBLIC_BASE_URL` on the real origin, otherwise canonical URLs, the sitemap
and share links will point at `localhost`.

## Docker

The image is `node:22-bookworm-slim` plus a Playwright Chromium build, running as
the unprivileged `node` user. `docker compose up -d --build` is the short path.

```bash
cp .env.example .env
# PUBLIC_BASE_URL=https://syncloom.example.com
docker compose up -d --build
```

Equivalents without compose:

```bash
docker build -t syncloom:1.0.0 .
docker run -d --name syncloom \
  --restart unless-stopped \
  -p 12000:12000 \
  --env-file .env \
  -e NODE_ENV=production \
  -v syncloom-data:/app/data \
  --shm-size=1g \
  syncloom:1.0.0
```

- `--shm-size=1g` is required for reliable Chromium runs. The default 64 MB makes
  renderer processes crash under concurrent pages.
- `-v syncloom-data:/app/data` keeps run reports, shares and tracker snapshots
  across container replacements.
- Behind a proxy, also set `TRUST_PROXY=1` so rate limits use the real client IP.
- Verify: `curl localhost:12000/api/health` returns `{"ok":true,...}`.

## systemd

```ini
[Unit]
Description=SyncLoom
After=network.target

[Service]
Type=simple
User=syncloom
WorkingDirectory=/opt/syncloom
EnvironmentFile=/opt/syncloom/.env
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
RestartSec=5
# The testing lab spawns Chromium: give it room and a private /tmp.
PrivateTmp=true
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/syncloom

[Install]
WantedBy=multi-user.target
```

## nginx

```nginx
server {
  listen 443 ssl http2;
  server_name syncloom.example.com;

  client_max_body_size 1m;

  location / {
    proxy_pass http://127.0.0.1:12000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # Server-Sent Events for the testing dashboard
    proxy_buffering off;
    proxy_read_timeout 3600s;
  }
}
```

`proxy_buffering off` matters: the live dashboard uses SSE, and a buffering
proxy makes it look frozen.

## Resource sizing

Each concurrent browser run needs roughly 400-600 MB of RAM on top of the Node
process (~120 MB). With `MAX_CONCURRENT_RUNS=2`, plan for about 1.5 GB.

## Health check

```bash
curl -fsS http://127.0.0.1:12000/api/health || exit 1
```

## Backups and retention

- `data/shares/` and `data/contact/` are small; back them up normally.
- `data/runs/` grows with use. `MAX_RETAINED_RUNS` and `RUN_RETENTION_HOURS`
  prune it at startup; you can also delete old folders yourself.
- Share links are ids, not secrets. Anyone with a link can open the session,
  which is the point; nothing private should be put in a session title.

## Updating

```bash
git pull
npm install
npm test
sudo systemctl restart syncloom
```

## Checklist before going public

- [ ] `PUBLIC_BASE_URL` set to the public origin.
- [ ] TLS terminated at the proxy.
- [ ] `ALLOW_PRIVATE_TARGETS=0`.
- [ ] Rate limits reviewed for your traffic.
- [ ] `DATA_DIR` writable and backed up.
- [ ] `/api/health` monitored.
- [ ] Contact delivery configured (`CONTACT_TO_EMAIL` or `CONTACT_WEBHOOK_URL`).
- [ ] AdSense left disabled until (and unless) it is approved.
