# What the automation lab can and cannot do

This note exists because the most common support question about tools like this is
"the bot says success but the view count did not move". The short answer: the
counter is not something a browser script controls. The longer answer is below,
together with what SyncLoom does instead.

## The root cause in one paragraph

A public view counter is written by the platform's servers after it decides that a
playback looked like a genuine viewer. The browser can report `PLAYING`, the video
element can advance, and the platform can still discard the playback. Nothing in a
client can change that decision, and the code that tried to is the reason the
results were misleading: it reported "success" when it had only observed a player
element, not a counted view.

## Signals the platform uses (publicly known categories)

| Category | Real viewer | Scripted session |
| --- | --- | --- |
| Interaction | pointer moves, focus, click on the player, pauses, seeks | programmatic `play()`, no input events |
| Session | cookies, history, signed-in or established profile | fresh context every run, no history |
| Network | residential or mobile ISP | datacenter ASN, high velocity from one IP |
| Playback | variable buffering, natural watch time | linear progress, fixed watch seconds |
| Browser | normal rendering stack, codecs, DRM | headless flags, automation markers |
| Counter | batched, validated, delayed by hours | read too early, deduplicated |

Delayed aggregation alone explains most "missing" views: public counters update in
batches and are rounded. Checking YouTube Studio gives the validated numbers.

## What SyncLoom deliberately does not implement

- No view, watch-time, like or engagement generation.
- No proxy rotation, fingerprint spoofing, or "anti-detect" profiles.
- No automation against third-party platforms. Targets on YouTube, TikTok,
  Instagram, Facebook, Twitch, Vimeo, X, Spotify and SoundCloud are refused by
  validation, before a browser opens, with the reason shown in the form.
- No "success" state that is not backed by an observation.

## What the lab actually verifies

Pageview mode: reachability, HTTP status, redirect chain, title, timing, resource
failures, and same-origin crawl results — for pages you own.

Video mode: player detection, playback start, and a playhead sample timeline
(`evidence.samples`) showing how far the media advanced, whether it buffered, and
any player error. Each result carries:

```json
{
  "playbackVerified": true,
  "viewCounting": "not_verifiable",
  "publicViewCountClaim": false,
  "evidence": { "samples": [ ... ], "note": "Playhead samples ... cannot show whether the platform counted a public view." }
}
```

Stress mode: request volume, concurrency, latency percentiles, status-code
distribution and error rate, with a hard time budget and graceful stop.

## If your goal is reach

Automated traffic is filtered, penalised and, on several platforms, a terms
violation. The levers that work are content-side: retention in the first seconds,
clear thumbnails and titles, a consistent upload rhythm, and sharing in
communities that genuinely care. The guide page `/guides/youtube-view-counting`
covers this in more detail.
