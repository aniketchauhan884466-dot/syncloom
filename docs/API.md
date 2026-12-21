# HTTP API

All endpoints return JSON unless noted. Errors use
`{ "ok": false, "error": "<code>", "message": "...", "errors": { field: "..." } }`.

## Public

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Liveness probe: `{ ok, uptimeSeconds, version, testing }`. |
| GET | `/api/youtube/metadata?ids=a,b,c` | Title, channel, duration and public view count for up to 12 ids. Uses the Data API when `YOUTUBE_API_KEY` is set, oEmbed otherwise. Cached for `YOUTUBE_CACHE_TTL_SECONDS`. |
| GET | `/api/youtube/search?q=...` | Search results (`videoId`, `title`, `author`, `thumbnail`). |
| GET | `/api/youtube/channel?q=...` | Recent uploads for a channel handle, URL or id. |
| POST | `/api/share` | Validate and store a session; returns `{ id, url }`. |
| GET | `/api/share/:id` | Load a stored session. `404` when unknown, `400` when the id is malformed. |
| POST | `/api/contact` | Store a contact message. `400` with field errors when invalid. |

### Share payload

```json
{
  "version": 1,
  "title": "Chorus comparison",
  "layout": "2",
  "loopAll": false,
  "sharedAudio": true,
  "session": { "durationSec": 300, "loop": true },
  "videos": [
    { "videoId": "dQw4w9WgXcQ", "cue": 12.4, "volume": 80, "rate": 1, "loop": false },
    { "videoId": "aqz-KE-bpKQ", "cue": 5.05, "volume": 100, "rate": 1.25, "loop": true }
  ]
}
```

Unknown versions are rejected, invalid ids are rejected, out-of-range numbers are
clamped, and unsupported layouts/rates fall back to safe defaults.

## View tracker

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/view-tracker` | Tracked videos with current count, deltas, snapshot count and series. |
| POST | `/api/view-tracker` | `{ "urls": [...] }` (max 10) — validate, add and take the first snapshot. `201` with `items` and `failed`. |
| POST | `/api/view-tracker/snapshot` | `{ "videoIds": [...] }` or `{}` for all — take a snapshot now. Per-video failures are returned in `failed`. |
| DELETE | `/api/view-tracker/:videoId` | Stop tracking. `404` when the video is not tracked. |

Counts come from the Data API when `YOUTUBE_API_KEY` is set, otherwise from the
public watch page. The tool is read-only: it never plays, refreshes or promotes
anything.

## Download

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/download/project.zip` | The complete source tree as a ZIP (`application/zip`, attachment). Built on demand from the running project, cached for 10 minutes, excludes `node_modules`, `data`, `.env`, logs and other ZIPs. |

## Testing

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/testing/schema` | Modes, field metadata, limits, capabilities (`allowPrivateTargets`, `allowHeaded`, `maxConcurrentRuns`, browser availability). |
| GET | `/api/testing/system` | Process memory and load, for the dashboard. |
| GET | `/api/testing/runs` | Recent runs (`id`, `mode`, `status`, counters, timestamps). |
| POST | `/api/testing/runs` | Start a run. Requires `authorised: true`. |
| GET | `/api/testing/runs/:id` | Full run: `summary`, `config`, `results`, `logs`, `live`. |
| GET | `/api/testing/runs/:id/stream` | Server-Sent Events: `state`, `log`, `done`. |
| POST | `/api/testing/runs/:id/stop` | Graceful stop; `?force=1` closes contexts immediately. |
| GET | `/api/testing/runs/:id/report?format=json\|csv` | Report download. |
| GET | `/api/testing/runs/:id/download.zip` | ZIP of the run folder. |

### Start a run

```bash
curl -s -X POST http://localhost:12000/api/testing/runs \
  -H 'Content-Type: application/json' \
  -d '{
    "authorised": true,
    "mode": "pageview",
    "startUrls": ["https://example.com/"],
    "maxConcurrency": 2,
    "waitOnPage": 3,
    "endAfterSeconds": 60,
    "timeBudgetSeconds": 300,
    "reserveSeconds": 10
  }'
```

Response `201`:

```json
{ "ok": true, "run": { "id": "run_20260101120000_ab12cd", "status": "queued", "mode": "pageview" } }
```

Validation failure `400`:

```json
{
  "ok": false,
  "error": "validation_failed",
  "message": "The configuration has 2 problems.",
  "errors": {
    "startUrls": "Each start URL must be an absolute http(s) URL.",
    "maxConcurrency": "Concurrency must be between 1 and 6 in pageview mode."
  }
}
```

### Stream

```
event: state
data: {"id":"run_...","status":"running","attemptedTests":3,...}

event: log
data: {"ts":"2026-01-01T12:00:03.000Z","level":"info","message":"test 3 success https://example.com/ (412 ms)"}

event: done
data: {"id":"run_...","status":"completed","successCount":10,"failedCount":0,...}
```

The stream closes after `done`. A client that reconnects receives the current
snapshot immediately.
