# SyncLoom — YouTube Multi-View Studio & Browser Testing Lab

SyncLoom is a self-hostable, free web application with two independent modules:

1. **Multi View** — put up to 16 YouTube videos on one stage, align them with
   millisecond audio cues, loop them, run timed sessions, and share the whole
   arrangement as a link.
2. **Browser Testing Lab** — drive a real Chromium browser against sites you own
   or are authorised to test, and get a verifiable report of what actually
   happened (`summary.json`, `views.jsonl`, a log, and a ZIP download).
3. **View Tracker** — record the public view counter of your own videos over
   time and see the real deltas. Read-only: it cannot and does not inflate a
   count.

Everything is real: real YouTube embeds, a real browser, real HTTP requests, and
real numbers in the reports. Nothing in this project simulates a result.

---

## Contents

- [What is included](#what-is-included)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Using the multi view studio](#using-the-multi-view-studio)
- [Using the browser testing lab](#using-the-browser-testing-lab)
- [About YouTube view counts](#about-youtube-view-counts)
- [Tests](#tests)
- [Packaging the deliverable](#packaging-the-deliverable)
- [Project structure](#project-structure)
- [External dependencies and costs](#external-dependencies-and-costs)
- [Deployment notes](#deployment-notes)
- [Advertising](#advertising)
- [Licence](#licence)

---

## What is included

**Multi View**

- Add videos from links, a channel's recent uploads, or a YouTube search.
- Standard watch links, `youtu.be`, Shorts, live, embed links and bare video ids.
- A `?t=` timestamp in a link becomes that player's audio cue automatically.
- Up to 16 players, each with play/pause, volume, mute, speed, cue and loop.
- Audio-cue alignment: every player seeks to its own cue and starts together.
- Continuous drift correction while a session runs.
- Eleven layouts: auto, 1, 2, 3, 4, 5, 6, 8, 9, 12 and 16 players.
- Loop per video, loop all, restart, and a timed session with a countdown that is
  independent of video length.
- Share links that preserve order, cues, volumes, speeds, loops, layout and
  session length. Links are validated before they load.
- Keyboard shortcuts, fullscreen, drag-to-reorder, local session restore.
- Honest metadata: YouTube's own reported title, channel, duration and public
  view count, with the retrieval timestamp, plus a separate "opened in this
  session" counter that is clearly not a view count.

**Browser Testing Lab**

- Three modes: **pageview**, **video player verification**, **stress test**.
- Isolated browser contexts per test, with guaranteed cleanup and a global time
  budget, so a run cannot leak browsers or hang forever.
- Strict validation with field-level errors. Conflicting settings are reported,
  never silently rewritten.
- Live dashboard over Server-Sent Events: status, current URL, counters, elapsed
  and remaining time, concurrency, memory, live log.
- Structured output per run: `summary.json` (atomically replaced),
  `views.jsonl` (appended per result), `config.json`, `log.txt`, and a ZIP.
- Honest statuses: a test is only `success` when the requested condition was
  actually verified. Partial runs keep their completed results.

**Site**

Home, Multi View, Browser Testing, How It Works, Features, Guides, FAQ, About,
Contact, Privacy Policy, Terms of Service, Disclaimer, Cookie Policy, a styled
404, `sitemap.xml`, `robots.txt`, canonical URLs, Open Graph metadata, and
JSON-LD that matches the visible page.

---

## Requirements

- **Node.js 20.11 or newer** (Node 22/24 recommended).
- A Chromium-based browser for the testing lab. `playwright-core` is used, so no
  browser is downloaded automatically:
  - Debian/Ubuntu: `apt install chromium` (or `chromium-browser`)
  - macOS: Google Chrome in `/Applications`
  - Windows: Chrome or Edge in the default install location
  - Or set `CHROMIUM_PATH` to any Chromium/Chrome executable.
- No database, no account system, no paid service.

The multi view studio needs only a browser on the visitor's side. The testing
lab needs Chromium on the server.

---

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Copy the configuration (every value has a safe default)
cp .env.example .env

# 3. Start
npm start
# open http://localhost:12000
```

`.env` is read automatically from the project root. Real environment variables
always win over the file, so `PORT=8080 npm start` and systemd `Environment=`
lines are never overridden.

### Installing on Linux

Tested on Debian/Ubuntu with Node 20 and 24. The app is plain Node ESM: no build
step, no native modules, no compiler needed.

```bash
# Node 20.11 or newer. Debian/Ubuntu packages are often older, so use nvm:
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
. "$HOME/.nvm/nvm.sh" && nvm install 22 && nvm use 22

# unzip is not installed on every minimal image
sudo apt-get update && sudo apt-get install -y unzip

unzip syncloom-1.0.0.zip
cd syncloom-1.0.0
npm install --omit=dev
cp .env.example .env

npm start          # http://localhost:12000
```

The multi view, view tracker and every content page need nothing else. The
browser testing lab needs one Chromium binary; pick one of these:

```bash
# A. Let Playwright fetch a matching build into ~/.cache/ms-playwright
npx playwright-core install chromium
sudo npx playwright-core install-deps chromium   # system libraries, once

# B. Use the distribution package and point the app at it
sudo apt-get install -y chromium
echo 'CHROMIUM_PATH=/usr/bin/chromium' >> .env
```

Without a browser the lab reports that it is unavailable and everything else
keeps working.

### Deploy with Docker

The repository ships a `Dockerfile` and a `docker-compose.yml`. The image installs
Chromium and its system libraries, so the testing lab works out of the box.

```bash
cp .env.example .env          # set PUBLIC_BASE_URL to your real origin
docker compose up -d --build
docker compose logs -f
# http://localhost:12000
```

Or without compose:

```bash
docker build -t syncloom:1.0.0 .
docker run -d --name syncloom -p 12000:12000 \
  -e PUBLIC_BASE_URL=https://your-domain.com \
  -v syncloom-data:/app/data \
  --shm-size=1g --restart unless-stopped syncloom:1.0.0
```

`--shm-size` matters: Chromium crashes on the 64 MB default shared memory when
several pages render at once.

To keep it running after logout, use the systemd unit in
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), or for a quick foreground test:

```bash
PORT=8080 NODE_ENV=production PUBLIC_BASE_URL=https://example.com npm start
```

### Deploy to Vercel or Netlify (free, serverless)

The repository ships both adapters. The app detects the host and switches to the
serverless runtime by itself: memory storage, share links carried inside the URL,
and the HTTP testing engine (no Chromium). Video mode is then disabled in the UI
with a visible explanation instead of faking playback.

```bash
# Vercel: import the repo at vercel.com, framework preset "Other", no build step.
# Set PUBLIC_BASE_URL=https://your-app.vercel.app, NODE_ENV=production, TRUST_PROXY=1.
# Netlify: import the repo; netlify.toml already sets build, publish and function.
```

To reproduce the serverless runtime locally before deploying:

```bash
PLATFORM=serverless npm start
```

Full walkthrough, limits and what works where: [docs/DEPLOY-FREE.md](docs/DEPLOY-FREE.md).

### What the lab refuses, and why

The testing lab runs against sites you own or are authorised to test. Targets on
YouTube, TikTok, Instagram, Facebook, Twitch, Vimeo, X, Spotify and SoundCloud are
rejected by validation with a visible reason, because those platforms forbid
automated traffic and decide view counts on their own servers. A browser script
can see a player advance; it cannot see, let alone cause, a counted view. Every
video result therefore stores `viewCounting: "not_verifiable"` and
`publicViewCountClaim: false` alongside the playhead samples it was based on.
Details: [docs/AUTOMATION-POLICY.md](docs/AUTOMATION-POLICY.md).

Troubleshooting:

| Symptom | Cause and fix |
| --- | --- |
| `EADDRINUSE` | Another process holds the port. Set `PORT` in `.env` or stop the other process. |
| `npm: command not found` | Node is not on `PATH`; load nvm or install Node 20+. |
| Lab says Chromium missing | Install a browser (above) or set `CHROMIUM_PATH`. |
| Lab fails to launch with library errors | `sudo npx playwright-core install-deps chromium`. |
| Pages show `localhost` in canonical URLs | Set `PUBLIC_BASE_URL` to the real origin. |
| Contact form returns an error | Set `CONTACT_TO_EMAIL`; mail is delivered by the configured transport or webhook. |

Development with automatic restarts:

```bash
npm run dev
```

Health check:

```bash
curl -s http://localhost:12000/api/health
```

### Running without the `.env` file

`.env` is optional. The server reads environment variables directly, so this
also works:

```bash
PORT=8080 PUBLIC_BASE_URL=http://localhost:8080 node server/index.js
```

---

## Configuration

All settings live in `.env.example`. The important ones:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `12000` / `0.0.0.0` | Listen address. |
| `PUBLIC_BASE_URL` | `http://localhost:12000` | Used for canonical URLs, sitemap and share links. Set this to your real origin in production. |
| `PLATFORM` | auto | `server` (full engine) or `serverless`. Auto-detected from `VERCEL`/`NETLIFY`. |
| `STORAGE` | auto | `file` or `memory`. Serverless hosts use memory. |
| `DATA_DIR` | `data` | Contact messages, shared sessions and test runs. On serverless: the OS temp dir. |
| `SOURCE_URL` | empty | Where `/download/project.zip` redirects when the host cannot build the ZIP. |
| `YOUTUBE_API_KEY` | empty | Optional. Without it, metadata comes from YouTube's public oEmbed endpoint and search uses the public results page. With it, durations and public view counts come from Data API v3. |
| `ALLOW_PRIVATE_TARGETS` | `0` | `1` allows `localhost`, private and link-local targets in the testing lab. Leave `0` on a public deployment (SSRF protection). |
| `ALLOW_HEADED` | `0` | `1` lets a run request a visible browser window. Needs a display server. |
| `CHROMIUM_PATH` | empty | Explicit browser binary; auto-detected when empty. |
| `MAX_CONCURRENT_RUNS` | `2` | Testing runs allowed at the same time. |
| `MAX_RETAINED_RUNS` / `RUN_RETENTION_HOURS` | `40` / `72` | Retention of run folders on disk. |
| `RATE_*` | see file | Per-IP limits for the API routes. |
| `ADSENSE_*` | disabled | See [Advertising](#advertising). |

---

## Using the multi view studio

1. Paste one or more links (one per line) and press **Add video**, or use
   **Channel** / **Search**.
2. Each player appears immediately; nothing reloads.
3. Play a video, pause where the moment you care about happens, and press
   **Set cue** on that player. Repeat for the others. You can also type a
   timestamp such as `1:02.500` or `62.5`.
4. Press **Sync all**. Each player seeks to its own cue and starts together. The
   status line reports how many players actually started and the slowest start
   latency.
5. Optional: set a **session length** (hours, minutes, seconds) and press
   **Start session**. The countdown is independent of video length: a five
   minute video in a three minute session simply stops when the session ends,
   and a short video inside a long session loops if looping is on.
6. Press **Share** to create a link. Anyone can open it without an account.

Keyboard shortcuts are listed in the **Shortcuts** dialog on the page
(`Space`, `←`/`→`, `M`, `F`, `L`, `S`, `1`–`4`, `?`).

### How synchronisation works

YouTube's embedded player does not expose a shared clock. SyncLoom therefore:

- seeks every player to its own cue (`seekTo` with `allowSeekAhead`),
- waits until each player reports a position close to its cue,
- calls `playVideo()` on all players at the same instant and measures how long
  each takes to report `PLAYING`,
- re-checks the positions during a session and nudges any player that drifts
  beyond the threshold (0.6 s by default).

If a player cannot start (buffering, an embed restriction, or a browser autoplay
policy) the status line says so explicitly instead of claiming success. Clicking
inside a player once also satisfies browser autoplay rules.

---

## Using the browser testing lab

The lab only works on sites you own or are explicitly authorised to test. The
form requires that attestation before a run can start.

### Modes

| Mode | What it verifies |
| --- | --- |
| **Pageview** | Loads each start URL in its own context, waits for the document, records the HTTP status, final URL, page title, load timings, and a resource summary (total, failed, blocked). Optional same-origin crawling up to `maxCrawlHops`. |
| **Video** | Finds an HTML5 `<video>` or an embedded player in any frame, tries to start playback, then measures how far the playhead actually advanced. Success requires real advancement, not just a loaded page. |
| **Stress** | Sends a fixed number of requests (`requestCount`) with controlled concurrency against one target, measuring latency percentiles, status codes, error rate and throughput. |

### Key settings

`startUrls`, `mode`, `enableCrawling`, `crawlingLinkSelector`, `maxConcurrency`,
`waitOnPage`, `endAfterSeconds`, `blockUrlPatterns`, `blockResourceTypes`,
`maxCrawlHops`, `timeBudgetSeconds`, `reserveSeconds`, `headed`, `locale`,
`timezone`, `navigationTimeout`, `playerTimeout`, plus `requestCount` for the
stress mode. Every field is validated on the client and again on the server;
unknown or conflicting values produce field-level errors.

### Reading the report

Each run creates `data/runs/<runId>/`:

- `summary.json` — requested vs attempted vs skipped, success/failure counts,
  success rate, status, stop reason, timestamps, duration, the effective
  configuration, warnings, latency aggregates.
- `views.jsonl` — one JSON object per completed test, appended as it finishes.
- `config.json` — the exact configuration the engine ran with.
- `log.txt` — the run log.
- A ZIP of the folder, downloadable from the dashboard.

`status` is one of `queued`, `running`, `completed`, `stopped`, `failed`.
`stopReason` explains why a run ended (`work_completed`, `time_budget`,
`end_after_seconds`, `user_stopped`, `browser_unavailable`, ...).

### Why a run can fail, and what the report says

The engine distinguishes these cases and reports them separately:

- browser missing or refusing to start (`browser_unavailable`),
- DNS/connection failure (`net::ERR_NAME_NOT_RESOLVED`, `ECONNREFUSED`),
- navigation timeout,
- HTTP error status,
- player not found within `playerTimeout`,
- playback blocked by the site or the browser,
- playback that did not advance far enough to count as verified.

A test is never marked successful because a browser launched or a page opened.

---

## Using the view tracker

Open **View Tracker** (`/view-tracker`), paste links to your own videos and press
**Track videos**. The first snapshot is taken immediately. Press **Take
snapshot** (or pick an automatic interval while the tab stays open) to record
more readings.

For each video you get the current public count, the change since you added it,
the change since the previous snapshot, a sparkline, the number of snapshots and
when it was last checked. Snapshots live in `data/view-tracker/<videoId>.json` on
your server.

Counts are exact when the Data API key is configured, and read from the public
watch page otherwise (YouTube renders the exact number in the page payload). If
a page does not expose a counter (private, age-restricted, consent-gated), the
tool reports that instead of showing a number it did not read.

---

## About YouTube view counts

SyncLoom does not generate, inflate, or simulate YouTube views, and it does not
try to evade YouTube's view-validation systems. There is no proxy rotation, no
fingerprint spoofing and no automation aimed at YouTube.

This is deliberate, for two reasons:

1. **It does not work.** YouTube validates views server-side using signals this
   project cannot and should not forge (session integrity, watch-time patterns,
   account history, playback provenance). A bot that "watches" a video usually
   produces a view that YouTube discards, which is exactly the "status says
   success but the counter did not move" problem.
2. **It is against the YouTube Terms of Service** and would get accounts and
   hosting banned.

So the multi view tool plays videos the way a person does: through the official
player, with the visitor present. If YouTube does not count a playback, that is
YouTube's decision and the UI does not pretend otherwise. The "Opened in this
session" counter is explicitly labelled as a local counter, not a view count.

The testing lab's video mode measures whether a player on **your own** page
actually plays. It reports "verified" only when the playhead advanced, and the
dashboard repeats that this is not a statement about YouTube view counts.

---

## Tests

```bash
npm test                  # unit + integration (55 tests)
npm run test:unit         # URL parsing, cue maths, session validation, atomic writes
npm run test:integration  # every page, share round-trip, contact, testing API guards
npm run lint:syntax       # parse every JS file
```

The integration suite starts the real app on an ephemeral port with a temporary
`DATA_DIR`, so it does not touch your data.

What is covered: URL and video-id extraction (including lookalike hosts),
timecode parsing, cue formatting, session validation and clamping, configuration
validation for all three modes, atomic file writes, every public page (status,
title, `h1`, no template leftovers), the share round-trip, contact validation,
the authorisation gate, private-target blocking, and the security headers.

Browser-level behaviour (players mounting, sync, share links) is exercised with
Playwright during development; see `docs/TESTING.md` for the scripts and what was
observed.

---

## Packaging the deliverable

```bash
npm run zip
```

Creates `syncloom-1.0.0.zip` in the project root containing the complete source
tree (excluding `node_modules`, `data`, `.env`, logs and previous ZIPs).

A running instance also serves the same archive at
`/download/project.zip`, and every page has a **Download project ZIP** button in
the footer. The archive is built from the live source tree on request and cached
for ten minutes, so it always matches the code that is running.

---

## Project structure

```
server/          Express app, config, routes, testing engine, helpers
  testing/       engine.js (run manager) and modes.js (pageview/video/stress)
shared/          Code used by both server and browser (validation, parsing)
public/
  css/           base.css (tokens, layout, metallic finish), app.css (components)
  js/            multi-view.js, testing.js, ui.js, contact.js, theme-init.js
  img/           favicon, Open Graph image, touch icon
views/           EJS templates: pages, partials, error pages
tests/           unit and integration suites (node:test)
scripts/         check-syntax.js, package.js
docs/            architecture, API, testing, deployment, limitations
data/            runtime data (created on first run, git-ignored)
```

---

## External dependencies and costs

Everything required is free and open source, and runs on your own machine:

| Dependency | Licence | Cost |
| --- | --- | --- |
| Node.js | MIT-style | Free |
| Express, EJS, compression | MIT | Free |
| playwright-core | Apache-2.0 | Free |
| Chromium / Chrome / Edge | BSD-style / proprietary browser | Free |
| Inter font | SIL OFL 1.1 | Free (bundled) |

Optional services that could cost money if you choose them:

- **Hosting** — any VPS or PaaS. The app needs Node and a Chromium binary; the
  testing lab needs roughly 300-500 MB of RAM per concurrent browser.
- **YouTube Data API v3** — free within Google's quota. Only needed for
  durations and public view counts. Without a key the app still works using
  public endpoints.
- **Domain and TLS** — your choice; a free certificate from Let's Encrypt works.
- **Google AdSense** — free to join, but approval is at Google's discretion and
  revenue share applies. Disabled by default.
- **Contact forwarding webhook** — optional, only if you configure one.

No dependency in this project requires a paid subscription to function.

---

## Deployment notes

- Put the app behind a reverse proxy with TLS (Caddy, nginx, Traefik).
- Set `PUBLIC_BASE_URL` to the public origin so canonical URLs, the sitemap and
  share links are correct.
- Set `TRUST_PROXY=1` when a proxy sets `X-Forwarded-For`, so rate limits use
  the real client address.
- Keep `ALLOW_PRIVATE_TARGETS=0` on a public deployment.
- Give the testing lab its own resource limits if it is exposed publicly.
- `data/` must be writable and should be backed up if you care about runs.
- See `docs/DEPLOYMENT.md` for a systemd unit, a Docker sketch and a health-check
  setup.

---

## Advertising

AdSense is **disabled by default** and nothing renders until you set
`ADSENSE_ENABLED=1` with a client id and slot ids after approval. Ad slots are
never placed inside the player stage, the control dock, or the testing
dashboard, because those are interactive tool surfaces. The site ships with
original content, working navigation, legal pages and a contact form, which are
the things an AdSense review looks for. Approval is decided by Google, not by
this project.

---

## Licence

MIT. See `LICENSE`.
