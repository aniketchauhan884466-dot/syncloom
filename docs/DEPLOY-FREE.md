# Deploying SyncLoom for free

Two runtimes ship in this repository. The app detects the host and picks one:

| Host | Runtime | Multi view | Share links | Testing lab |
| --- | --- | --- | --- | --- |
| Vercel (free Hobby) | serverless | full | full, inside the link | Pageview + Stress |
| Netlify (free) | serverless | full | full, inside the link | Pageview + Stress |
| Docker / VPS / Render / Railway / Fly | server | full | full | Pageview + Video + Stress |
| Cloudflare Pages | static only | not runnable | — | — |

Cloudflare Pages cannot run this app: it has no Node runtime for Express, and the
pages are server-rendered. If you want Cloudflare in front, run the Docker image
somewhere and put Cloudflare Tunnel or its proxy in front of it.

## What changes on serverless

Serverless functions have no persistent disk and no Chromium. SyncLoom adapts
instead of pretending:

- **Share links** carry the whole session inside the URL (`/multi-view#s=v1.…`),
  so they never depend on storage and never expire. Nothing is written to disk.
- **Testing lab** uses the HTTP engine: real status codes, redirect chains, TTFB,
  latency, response size, titles, `<video>` detection in markup, crawl of
  same-origin links, and stress latency percentiles. Playback verification needs
  a real browser, so **Video mode is disabled on serverless with a visible
  explanation** — it is not faked.
- **Run reports** live in memory for the life of the function instance. Download
  them from the dashboard while the instance is warm; for archival runs use the
  Docker/VPS install, which writes `views.jsonl` and `summary.json` to disk.

## Vercel

1. Push the project to GitHub.
2. vercel.com → **Add New → Project** → import the repository.
3. Framework preset: **Other**. Leave the build command empty.
4. Environment variables (Settings → Environment Variables):
   - `PUBLIC_BASE_URL` = `https://your-project.vercel.app`
   - `NODE_ENV` = `production`
   - `TRUST_PROXY` = `1`
   - optional `YOUTUBE_API_KEY`, `ADSENSE_*`, `CONTACT_TO_EMAIL`
5. **Deploy**.

`vercel.json` routes every request to `api/index.js` and bundles `views/`,
`public/`, `shared/` and `docs/` with the function. `PLATFORM` is detected from
`VERCEL`, so no extra flag is needed.

Limits worth knowing on the free plan: 60 s per invocation (a stress run stops at
its time budget, default 60 s), 1 GB memory, cold starts of roughly a second.

## Netlify

1. Push the project to GitHub.
2. app.netlify.com → **Add new site → Import an existing project**.
3. Build command `npm install --omit=dev`, publish directory `public` — already in
   `netlify.toml`, so just confirm them.
4. Environment: `PUBLIC_BASE_URL=https://your-site.netlify.app`, `NODE_ENV=production`.
5. **Deploy**.

`netlify/functions/server.mjs` proxies Netlify's event object to the same Express
app. Static assets are served by Netlify from `public/`.

## Docker / VPS (full engine)

```bash
cp .env.example .env          # set PUBLIC_BASE_URL
docker compose up -d --build
```

This is the only mode with the Playwright engine, so use it when you need video
playback verification or long runs with on-disk reports. See
[DEPLOYMENT.md](DEPLOYMENT.md) for nginx, TLS, systemd and sizing.

## Trying serverless mode locally

```bash
PLATFORM=serverless npm start
```

That runs the exact code path Vercel and Netlify use: memory storage, HTTP engine,
video mode disabled. Useful before you push.

## Free-tier reality check

- Vercel Hobby and Netlify Free are free for personal, non-commercial projects and
  include bandwidth limits (100 GB/month each at the time of writing). Read their
  current terms before commercial use.
- YouTube metadata: the oEmbed endpoint and public pages need no key. The official
  Data API v3 is free within its daily quota; beyond it, Google charges.
- AdSense is optional and disabled until you set `ADSENSE_ENABLED=1`.
- No database, queue, proxy or paid service is required by any mode.
