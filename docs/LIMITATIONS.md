# Limitations and honest scope

This file records what the application cannot do, why, and what it does instead.
It exists so the product never quietly promises more than it delivers.

## YouTube playback

- **The IFrame player is the only playback surface.** No stream extraction, no
  downloading, no ad removal, no bypass of embed or age restrictions. If a
  video's owner disallows embedding, the player shows YouTube's error and
  SyncLoom explains it in plain language.
- **Synchronisation is best-effort at the frame level, not sample-accurate.**
  The API exposes `getCurrentTime()` with sub-second precision and `seekTo()`
  with a keyframe hint; neither guarantees sample-accurate alignment. In
  practice players land within a few hundred milliseconds and drift correction
  keeps them there. A player that is buffering cannot be forced into sync.
- **Autoplay is a browser decision.** SyncLoom calls `playVideo()` on a user
  gesture (a button press), which is normally enough. Some browsers still block
  an individual player; the status line reports how many players actually
  started instead of pretending all did.
- **View counts are YouTube's numbers.** The app shows the public count it read
  at a timestamp, and a separate local "opened in this session" counter. It does
  not generate views and does not attempt to influence YouTube's counting.

### Why there is no "view bot"

The brief asked for a bot that makes YouTube views increase. That is not
implemented, deliberately:

1. It violates the YouTube Terms of Service and would put any hosting account at
   risk.
2. It does not reliably work. Views are validated server-side against signals a
   browser automation script cannot honestly reproduce; automated playback is
   routinely discarded, which is exactly why similar tools show "success" while
   the counter stays flat.
3. The honest alternative, which is what this project implements, is a
   first-class multi-view player for real people plus a testing lab that reports
   what it actually verified.

## Browser testing lab

- **Authorised targets only.** The form requires an attestation, and private,
  loopback and link-local hosts are blocked unless the operator sets
  `ALLOW_PRIVATE_TARGETS=1`. This is an SSRF guard, not a suggestion.
- **Video mode verifies playback, not platform metrics.** It confirms that a
  `<video>` element on the tested page advanced its playhead. It cannot and does
  not say whether YouTube counted a view.
- **Stress mode is a controlled load generator, not a DDoS tool.** Request
  counts, concurrency and duration are capped; the engine refuses to run without
  the attestation. It uses one process and ordinary HTTP requests.
- **`headed` needs a display server.** On a headless host the run is rejected
  with a clear message unless `ALLOW_HEADED=1` and a display is available.
- **Crawling is same-origin and depth-limited.** External links are listed, not
  followed.
- **Resource usage is bounded, not free.** Each concurrent context costs memory.
  `MAX_CONCURRENT_RUNS` defaults to 2 and concurrency per run is capped by mode.

## Search, channel lists and metadata

- Without `YOUTUBE_API_KEY`, search and channel listings are parsed from
  YouTube's public pages. YouTube can change that markup at any time; when it
  does, the app reports "search unavailable" rather than showing stale or fake
  results. Setting an API key is the stable path.
- Public view counts are only available through the Data API. Without a key the
  UI shows the fields it does have and does not invent the rest.

## Advertising

- AdSense is disabled by default and only renders after the operator enables it.
  Approval is Google's decision; this project cannot and does not guarantee it.
- Ads are never placed inside the player stage, the control dock, or the testing
  dashboard.

## Accessibility and browser support

- Targets current Chrome, Edge, Firefox and Safari. The YouTube IFrame API and
  ES modules are required; Internet Explorer is not supported.
- Keyboard navigation covers the toolbars, dialogs and shortcuts; the embedded
  YouTube player keeps its own keyboard behaviour.

## Data and privacy

- No accounts, no tracking scripts, no third-party analytics.
- Sessions are stored in `localStorage` on the visitor's device; shared sessions
  and contact messages are stored on the server that hosts the deployment.
- Deleting `data/` removes everything the server stored.
