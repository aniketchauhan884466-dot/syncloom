# Testing notes

## Automated suites

```bash
npm test                  # 41 tests: 29 unit + 12 integration
npm run test:unit
npm run test:integration
npm run lint:syntax
```

The integration suite boots the real Express app on an ephemeral port with a
temporary `DATA_DIR` and a fixed `PUBLIC_BASE_URL`. It never touches `data/`.

Coverage summary:

- `tests/unit/youtube.test.js` — every supported URL shape, lookalike-host
  rejection, `?t=` offsets (`42`, `1m2s`, `1h2m3s`), timecode parsing including
  invalid minute/second fields, clock formatting, `normalizeVideoInput`,
  canonical watch URLs.
- `tests/unit/session.test.js` — valid sessions, version rejection, layout
  normalisation, invalid id rejection, cue clamping, rate normalisation, empty
  and oversized stages, non-object payloads, title truncation.
- `tests/unit/testing-config.test.js` — mode ids, defaults, unknown mode,
  malformed and non-http URLs, negative durations, concurrency limits, reserve
  larger than the budget, unknown resource types, invalid timezones, crawl
  conflict warnings, stress request-count limits.
- `tests/unit/atomic.test.js` — no temp files left behind, replacement is
  visible atomically, JSONL append/read, missing-file error.
- `tests/integration/api.test.js` — health, all 16 pages (200, title, `h1`, no
  template leftovers), styled 404, sitemap and robots, share round-trip
  preserving cues/order/rate/layout/session, share rejection paths, contact
  validation (including honeypot), authorisation gate, field-level config
  errors, private-target blocking, run listing, unknown run, security headers.

## Manual browser verification (Playwright, Chromium 141)

These checks were run against a live server while building the project. They are
recorded here because they need a real browser and the YouTube network.

| Check | Result |
| --- | --- |
| Add two links at once | Two `.player` panels mount, both overlays clear, titles resolve (`Rick Astley - Never Gonna Give You Up`, `Big Buck Bunny …`) |
| Metadata | Channel, duration (`3:34`, `10:35`) and public view counts appear from oEmbed/public pages |
| `?t=10` on the second link | Cue field shows `0:10.000` |
| Play all | Both players report `playing`, both timelines advance in lockstep (0:08 / 0:08 after 8 s) |
| Sync all | `Synced 2/2 players · slowest start +0.30s`, drift `0.00s` |
| Sync with an unplayable video | `1 player(s) have not started yet. Retrying…` then `Synced 1 of 2 players · 1 did not start (buffering or blocked by the browser)` — no false success |
| Session timer | Countdown starts, `Remaining` updates, `Stop` ends the session |
| Layout switch | Grid attribute changes (`data-layout="2"`), panels re-flow |
| Shortcuts dialog | Opens and lists bindings |
| Share | Link `?s=<id>` is created; opening it restores the stage |
| Console | No page errors after the module fixes |

Testing-engine verification, run against a local fixture served on
`localhost:8099` (a 7 s WebM) and against the app itself:

| Mode | Observed |
| --- | --- |
| Pageview | `success`, `HTTP 200`, real page title, `loadMs 195`, `resourceSummary {total: 11, failed: 0, blocked: 0}` |
| Video (short clip) | `failed` — "Playback advanced only 0.67s, which is below the 1s verification threshold." The engine refused to call a near-instant playback a success. |
| Video (7 s clip) | `success` — "verified, 2.51s advanced · media 0m 07s" |
| Stress | 8/8 `success`, p50 3 ms, p95 27 ms, 15.3 req/s |
| ZIP download | `200 application/zip`, contains `summary.json`, `views.jsonl`, `config.json`, `log.txt` |

The short-clip failure is the important one: it shows the engine reports what it
measured rather than what the operator hoped for.

## Reproducing the browser checks

The manual scripts used during development are small Playwright programs. The
shape is:

```js
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.goto('http://localhost:12000/multi-view', { waitUntil: 'networkidle' });
await page.fill('#url-input', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
await page.click('#add-url-btn');
await page.waitForSelector('.player');
```

For the testing lab, open `/browser-testing`, choose a mode, fill the form,
tick the authorisation box, start the run and read the dashboard. With
`ALLOW_PRIVATE_TARGETS=1` you can point it at your own machine, which is how the
engine was verified here.

## Known test environment constraints

- YouTube embeds require network access; in a sandbox without it the players
  show the honest error overlay instead of a fake success.
- Autoplay may be blocked by the browser; clicking a player once satisfies the
  policy and the sync status reports how many players actually started.
- Headless Chromium in a container needs `--no-sandbox` (the engine adds it when
  it detects a root/container environment) and `--disable-dev-shm-usage`.
