# Architecture

## Layers

```
Browser                         Server (Node 20+, Express 4)
-------                         ---------------------------
multi-view.js  ──┐               routes/pages.js   -> EJS views
ui.js            ├─ shared/*.js   routes/api.js     -> youtube, shares, health
testing.js     ──┘   (identical   routes/contact.js -> validated contact form
                      modules)    routes/seo.js     -> sitemap, robots
                                  routes/testing.js -> run API + SSE
                                  testing/engine.js -> RunManager (lifecycle)
                                  testing/modes.js  -> pageview/video/stress
```

`shared/` is imported by both sides on purpose: the browser validates a form
with exactly the code the server uses, so the rules cannot drift apart.

## Multi view module

- `shared/youtube.js` — URL/id parsing (`extractVideoId`), timecode parsing
  (`parseTimecode`), formatting (`formatClock`), canonical watch URLs.
- `shared/session.js` — the session schema, limits and `validateSession()`.
- `public/js/lib/yt.js` — loads the YouTube IFrame API once, with a timeout and
  a clear error if the script cannot be fetched.
- `public/js/multi-view.js` — the studio:
  - `state.videos[]` holds one record per player: id, cue, volume, rate, loop,
    metadata, player instance and DOM node.
  - `mountPlayer()` creates one `YT.Player` per panel; players are only created
    when a video is added, never on page load.
  - `syncAll()` aligns every player to its cue, starts them together, measures
    the start latency per player and reports exactly how many started.
  - `waitForCue()` / `waitForPlaying()` poll the player API with a deadline, so
    a stuck player produces a message instead of an infinite wait.
  - `tick()` runs once per second during a session: drift check, session
    countdown, completion.
  - `saveSession()` writes a debounced snapshot to `localStorage`; the studio
    restores it on the next visit.
  - `createShare()` posts the validated session to `/api/share` and copies the
    returned link.

Synchronisation is deliberately conservative: it uses only the documented
IFrame API (`seekTo`, `playVideo`, `getCurrentTime`, `getPlayerState`) and never
tries to bypass autoplay rules or embed restrictions.

## Testing engine

`RunManager` (`server/testing/engine.js`) owns every run:

1. **Validation** — `validateConfig()` from `shared/testing-config.js` runs on
   the server, on the parsed body, before anything is queued.
2. **Admission** — concurrent runs are capped (`MAX_CONCURRENT_RUNS`); a run
   over the cap is rejected with a message rather than queued forever.
3. **Browser lifecycle** — one Chromium process per run, launched lazily; each
   test gets a fresh `browser.newContext()` with its own locale, timezone and
   route blocking, and the context is always closed in a `finally` block.
4. **Budget** — `timeBudgetSeconds` and `reserveSeconds` produce a hard
   deadline; the mode loops check `run.remainingMs()` before each test and stop
   with `stopReason: 'time_budget'` when the reserve is reached.
5. **Results** — every completed test is appended to `views.jsonl` immediately
   and `summary.json` is rewritten atomically (`write temp, fsync, rename`), so
   an interrupted run still leaves valid, readable results.
6. **Shutdown** — `stop()` closes the browser and contexts, marks the run
   `stopped`, and keeps completed results. `force` closes contexts immediately.
7. **Cleanup** — old run folders are pruned by count and age at startup.

### Result statuses

| Status | Meaning |
| --- | --- |
| `success` | The mode's verification condition was met (page rendered with a 2xx/3xx status, playback advanced past the threshold, or the stress request returned the expected status). |
| `failed` | The test ran but the condition was not met. `errorCode` and `errorMessage` say why. |
| `skipped` | The test was not attempted because the budget ran out or the URL was blocked. |

There is no code path that marks a test successful because a browser started.

## Storage

```
data/
  shares/<id>.json        shared multi-view sessions
  contact/<timestamp>.json contact submissions (plus optional webhook)
  runs/<runId>/
    config.json summary.json views.jsonl log.txt
```

All writes go through `server/lib/atomic.js`.

## Security posture

- Strict CSP with a per-response nonce for the inline theme bootstrap.
- `X-Frame-Options: SAMEORIGIN`, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`.
- Every user-supplied URL is parsed and restricted to `http`/`https`; the
  testing engine additionally refuses private, loopback and link-local hosts
  unless `ALLOW_PRIVATE_TARGETS=1`.
- The testing API requires an explicit authorisation attestation.
- Per-IP rate limits on the API routes.
- Contact input is validated, length-limited and stored as JSON, never executed
  or rendered unescaped.
- No secrets are exposed to the browser: the YouTube key stays server-side and
  metadata reaches the client through `/api/youtube/*`.
