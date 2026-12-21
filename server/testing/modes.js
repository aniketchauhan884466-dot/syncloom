import { createContext, closeContextQuietly } from './browser.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export const truncate = (value, max = 400) => {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

/**
 * Run a bounded worker pool. Every task is handled by exactly one worker and
 * every handler failure becomes a recorded result instead of a silent gap.
 */
async function pool({ concurrency, next, handle, run, mode }) {
  const workers = Array.from({ length: Math.max(1, concurrency) }, async () => {
    for (;;) {
      if (run.shouldStop()) return;
      const task = next();
      if (!task) return;
      try {
        await handle(task);
      } catch (error) {
        run.log('error', `Unhandled task failure: ${error.message}`, { stack: error.stack?.split('\n').slice(0, 3).join(' | ') });
        run.record({
          mode,
          url: task.url,
          status: 'failed',
          errorMessage: `Internal error: ${truncate(error.message, 300)}`,
          errorCode: 'internal_error',
        });
      }
    }
  });
  await Promise.allSettled(workers);
}

/* ------------------------------------------------------------------ */
/* Mode 1 — pageview                                                   */
/* ------------------------------------------------------------------ */

export async function runPageview(run, browser) {
  const cfg = run.config;
  const queue = cfg.startUrls.map((url) => ({ url, depth: 0 }));
  const seen = new Set(cfg.startUrls);
  const visited = new Set();
  let crawlDisabled = !cfg.enableCrawling;
  const maxVisits = 300;

  const next = () => {
    if (run.shouldStop()) return null;
    while (queue.length) {
      const task = queue.shift();
      if (visited.has(task.url)) continue;
      visited.add(task.url);
      return task;
    }
    return null;
  };

  const handle = async (task) => {
    const index = run.nextIndex();
    const startedAt = Date.now();
    const origin = new URL(task.url).origin;
    const result = {
      mode: 'pageview',
      testIndex: index,
      url: task.url,
      crawlDepth: task.depth,
      status: 'failed',
      httpStatus: null,
      finalUrl: null,
      pageTitle: '',
      loadMs: null,
      domContentLoadedMs: null,
      resourceSummary: { total: 0, failed: 0, blocked: 0 },
      errors: [],
      errorCode: null,
      errorMessage: null,
      timestamp: new Date().toISOString(),
      durationMs: null,
    };

    let context;
    try {
      context = await createContext(browser, cfg, {
        onBlock: () => {
          result.resourceSummary.blocked += 1;
        },
      });
      run.registerContext(context);
      const page = await context.newPage();
      page.setDefaultTimeout(cfg.navigationTimeout);

      let requestCount = 0;
      const failedRequests = [];
      page.on('request', () => {
        requestCount += 1;
      });
      page.on('requestfailed', (request) => {
        if (failedRequests.length < 25) {
          failedRequests.push({
            url: truncate(request.url(), 180),
            error: truncate(request.failure()?.errorText || 'unknown', 80),
          });
        }
      });
      page.on('pageerror', (error) => {
        if (result.errors.length < 10) result.errors.push(`pageerror: ${truncate(error.message, 200)}`);
      });
      page.on('console', (message) => {
        if (message.type() === 'error' && result.errors.length < 10) {
          result.errors.push(`console: ${truncate(message.text(), 200)}`);
        }
      });

      run.setCurrent({ url: task.url, task: `Loading page (depth ${task.depth})` });

      let response = null;
      let navigationError = null;
      try {
        response = await page.goto(task.url, { waitUntil: 'domcontentloaded', timeout: cfg.navigationTimeout });
      } catch (error) {
        navigationError = error;
      }

      if (navigationError) {
        result.errorCode = /timeout/i.test(navigationError.message) ? 'navigation_timeout' : 'navigation_failed';
        result.errorMessage = truncate(navigationError.message, 400);
        result.errors.push(truncate(navigationError.message, 200));
      } else {
        result.httpStatus = response ? response.status() : null;
        result.finalUrl = page.url();
        try {
          result.pageTitle = truncate(await page.title(), 300);
        } catch {
          result.pageTitle = '';
        }

        const stayMs = Math.min(cfg.waitOnPage * 1000, Math.max(0, run.remainingMs() - 1200));
        if (stayMs > 0) await sleep(stayMs);

        try {
          const timing = await page.evaluate(() => {
            const nav = performance.getEntriesByType('navigation')[0];
            if (!nav) return null;
            return {
              domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd || 0),
              loadMs: Math.round(nav.loadEventEnd || 0),
            };
          });
          if (timing) {
            result.domContentLoadedMs = timing.domContentLoadedMs || null;
            result.loadMs = timing.loadMs || null;
          }
        } catch {
          // performance API is unavailable on some documents; timing stays null
        }

        const statusOk = result.httpStatus !== null && result.httpStatus < 400;
        if (!statusOk) {
          result.errorCode = 'http_error';
          result.errorMessage = `Server responded with HTTP ${result.httpStatus}.`;
        } else if (!result.pageTitle) {
          result.errorCode = 'missing_title';
          result.errorMessage = 'The document loaded but has no <title>, so rendering could not be confirmed.';
        } else {
          result.status = 'success';
        }

        if (cfg.enableCrawling && !crawlDisabled && task.depth < cfg.maxCrawlHops && !run.shouldStop()) {
          const links = await page
            .evaluate(
              ({ selector, pageOrigin }) => {
                let nodes;
                try {
                  nodes = document.querySelectorAll(selector);
                } catch {
                  return { invalid: true, links: [] };
                }
                const out = [];
                for (const node of nodes) {
                  const href = node.getAttribute?.('href');
                  if (!href) continue;
                  try {
                    const url = new URL(href, location.href);
                    if (url.origin !== pageOrigin) continue;
                    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
                    url.hash = '';
                    if (!out.includes(url.toString())) out.push(url.toString());
                  } catch {
                    // relative or malformed hrefs are ignored
                  }
                  if (out.length >= 40) break;
                }
                return { invalid: false, links: out };
              },
              { selector: cfg.crawlingLinkSelector, pageOrigin: origin },
            )
            .catch(() => null);

          if (links?.invalid) {
            crawlDisabled = true;
            run.log('warn', `Crawling stopped: "${cfg.crawlingLinkSelector}" is not a valid CSS selector.`);
          } else if (links?.links?.length) {
            for (const link of links.links) {
              if (queue.length >= 200) {
                run.skip('crawl_queue_full');
                break;
              }
              if (!seen.has(link) && !visited.has(link)) {
                seen.add(link);
                queue.push({ url: link, depth: task.depth + 1 });
              }
            }
          }
        }
      }

      result.resourceSummary.total = requestCount;
      result.resourceSummary.failed = failedRequests.length;
      if (failedRequests.length) result.failedRequests = failedRequests;
    } finally {
      result.durationMs = Date.now() - startedAt;
      await closeContextQuietly(context);
      run.unregisterContext(context);
      run.record(result);
    }
  };

  await pool({ concurrency: cfg.maxConcurrency, next, handle, run, mode: 'pageview' });
  if (run.stats.attempted >= maxVisits) {
    run.log('warn', `Visit cap of ${maxVisits} pages reached; remaining links were skipped.`);
  }
}

/* ------------------------------------------------------------------ */
/* Mode 2 — video player verification                                  */
/* ------------------------------------------------------------------ */

const BOT_PATTERNS = [
  /confirm you.?re not a bot/i,
  /Sign in to confirm your age/i,
  /unusual traffic/i,
  /This video is unavailable/i,
  /Video unavailable/i,
  /Playback on other websites has been disabled/i,
];

const YT_ERROR_HINTS = {
  2: 'The video id was invalid (player error 2).',
  5: 'The player could not play this content in HTML5 (player error 5).',
  100: 'The video was not found, is private, or was removed (player error 100).',
  101: 'The uploader does not allow this video to be embedded (player error 101).',
  150: 'The uploader does not allow this video to be embedded (player error 150).',
  153: 'The embed request was missing a referer, so playback was refused (player error 153).',
};

async function readMediaState(frame) {
  return frame
    .evaluate(() => {
      const video = document.querySelector('video');
      if (!video) return null;
      return {
        currentTime: Number(video.currentTime) || 0,
        duration: Number.isFinite(video.duration) ? video.duration : null,
        paused: Boolean(video.paused),
        ended: Boolean(video.ended),
        readyState: video.readyState,
        networkState: video.networkState,
        errorCode: video.error ? video.error.code : null,
        errorMessage: video.error?.message || null,
        buffered: video.buffered?.length ? video.buffered.end(video.buffered.length - 1) : 0,
        source: video.currentSrc || video.src || '',
      };
    })
    .catch(() => null);
}

async function findMediaFrame(page, timeoutMs, run) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !run.shouldStop()) {
    for (const frame of page.frames()) {
      const handle = await frame.$('video').catch(() => null);
      if (handle) {
        const url = frame.url();
        const kind = /youtube\.com|youtu\.be/.test(url)
          ? 'youtube-embed'
          : /vimeo\.com/.test(url)
            ? 'vimeo-embed'
            : /^about:blank/.test(url) || frame === page.mainFrame()
              ? 'html5-video'
              : 'embedded-video';
        return { frame, kind };
      }
    }
    await sleep(300);
  }
  return null;
}

async function tryStartPlayback(page, frame) {
  const attempts = [];
  const tryClick = async (selector, label) => {
    try {
      const target = frame.locator(selector).first();
      if (await target.count()) {
        await target.click({ timeout: 2500 });
        attempts.push(`${label}:click`);
        return true;
      }
    } catch {
      // try the next strategy
    }
    return false;
  };

  await tryClick('video', 'video');
  await tryClick('.ytp-large-play-button', 'yt-large-play');
  await tryClick('button.ytp-play-button', 'yt-play');
  await tryClick('[aria-label*="Play" i]', 'aria-play');

  try {
    const started = await frame.evaluate(async () => {
      const video = document.querySelector('video');
      if (!video) return false;
      try {
        await video.play();
        return !video.paused;
      } catch {
        return false;
      }
    });
    if (started) attempts.push('element.play');
  } catch {
    // playback refused
  }

  try {
    await page.keyboard.press('k').catch(() => {});
  } catch {
    // ignore
  }
  return attempts;
}

async function collectPlatformNotices(page) {
  const notices = [];
  for (const frame of page.frames()) {
    const text = await frame
      .evaluate(() => document.body?.innerText?.slice(0, 4000) || '')
      .catch(() => '');
    if (!text) continue;
    for (const pattern of BOT_PATTERNS) {
      const match = text.match(pattern);
      if (match) {
        const snippet = text.slice(Math.max(0, match.index - 40), match.index + 120).replace(/\s+/g, ' ').trim();
        if (!notices.includes(snippet)) notices.push(snippet);
      }
    }
  }
  return notices.slice(0, 3);
}

export async function runVideo(run, browser) {
  const cfg = run.config;
  const queue = [...cfg.startUrls];

  const next = () => (queue.length && !run.shouldStop() ? { url: queue.shift() } : null);

  const handle = async (task) => {
    const index = run.nextIndex();
    const startedAt = Date.now();
    const result = {
      mode: 'video',
      testIndex: index,
      url: task.url,
      status: 'failed',
      pageTitle: '',
      playerDetected: false,
      playerKind: null,
      playbackStarted: false,
      playbackVerified: false,
      targetDurationSeconds: 3,
      actualPlayedSeconds: 0,
      mediaDurationSeconds: null,
      buffering: false,
      platformNotices: [],
      viewCounting: 'not_verifiable',
      publicViewCountClaim: false,
      evidence: null,
      errorCode: null,
      errorMessage: null,
      timestamp: new Date().toISOString(),
      durationMs: null,
    };

    let context;
    try {
      context = await createContext(browser, cfg);
      run.registerContext(context);
      const page = await context.newPage();
      page.setDefaultTimeout(cfg.navigationTimeout);
      run.setCurrent({ url: task.url, task: 'Verifying player playback' });

      let navigationError = null;
      try {
        await page.goto(task.url, { waitUntil: 'domcontentloaded', timeout: cfg.navigationTimeout });
      } catch (error) {
        navigationError = error;
      }
      result.pageTitle = truncate(await page.title().catch(() => ''), 300);

      if (navigationError) {
        result.errorCode = /timeout/i.test(navigationError.message) ? 'navigation_timeout' : 'navigation_failed';
        result.errorMessage = truncate(navigationError.message, 400);
        return;
      }

      const player = await findMediaFrame(page, Math.min(cfg.playerTimeout, Math.max(3000, run.remainingMs() - 4000)), run);
      if (!player) {
        result.platformNotices = await collectPlatformNotices(page);
        result.errorCode = 'no_player';
        result.errorMessage = result.platformNotices.length
          ? `No playable media element was found. The page reported: "${result.platformNotices[0]}"`
          : 'No <video> element or embedded player was found within the player timeout.';
        return;
      }

      result.playerDetected = true;
      result.playerKind = player.kind;

      const attempts = await tryStartPlayback(page, player.frame);
      run.log('info', `Playback start attempts: ${attempts.join(', ') || 'none succeeded'}`);

      const sampleMs = Math.min(Math.max(cfg.waitOnPage, 3) * 1000, Math.max(2000, run.remainingMs() - 1500));
      const startedAtSample = Date.now();
      let first = await readMediaState(player.frame);
      let last = first;
      let sawPlaying = false;
      let sawBuffering = false;
      let stalledSamples = 0;
      const samples = [];

      while (Date.now() - startedAtSample < sampleMs && !run.shouldStop()) {
        await sleep(500);
        const state = await readMediaState(player.frame);
        if (!state) break;
        last = state;
        if (samples.length < 40) {
          samples.push({
            atMs: Date.now() - startedAtSample,
            currentTime: Math.round(state.currentTime * 100) / 100,
            paused: state.paused,
            readyState: state.readyState,
            buffered: Math.round((state.buffered || 0) * 100) / 100,
          });
        }
        if (!state.paused && state.currentTime > (first?.currentTime ?? 0)) sawPlaying = true;
        if (state.readyState < 3 && state.networkState === 2) sawBuffering = true;
        if (sawPlaying && state.currentTime === last.currentTime) stalledSamples += 1;
        if (first && state.currentTime - first.currentTime >= 2.5) break;
      }

      const advanced = first && last ? Math.max(0, last.currentTime - first.currentTime) : 0;
      result.actualPlayedSeconds = Math.round(advanced * 100) / 100;
      result.evidence = {
        samples,
        observationWindowMs: Date.now() - startedAtSample,
        startPosition: first ? Math.round(first.currentTime * 100) / 100 : null,
        endPosition: last ? Math.round(last.currentTime * 100) / 100 : null,
        stalledSamples,
        bufferingObserved: sawBuffering,
        note:
          'Playhead samples taken inside this browser session. They prove the player advanced; ' +
          'they cannot show whether the platform counted a public view.',
      };
      result.mediaDurationSeconds = last?.duration ? Math.round(last.duration * 100) / 100 : null;
      result.playbackStarted = Boolean(sawPlaying);
      result.buffering = sawBuffering || stalledSamples > 2;
      result.platformNotices = await collectPlatformNotices(page);

      if (last?.errorCode) {
        result.errorCode = `player_error_${last.errorCode}`;
        result.errorMessage = YT_ERROR_HINTS[last.errorCode] || `The player reported media error code ${last.errorCode}.`;
        return;
      }
      if (result.platformNotices.length) {
        result.errorCode = 'platform_blocked';
        result.errorMessage = `The platform refused playback: "${result.platformNotices[0]}". A verification prompt or regional restriction cannot be bypassed, and no view is counted in this state.`;
        return;
      }
      if (advanced >= 1 && sawPlaying) {
        result.playbackVerified = true;
        result.status = 'success';
        result.notes =
          'The playhead advanced inside an automated browser session. The platform decides on its own whether a public view is counted, so treat this as player verification only.';
      } else if (last?.ended) {
        result.errorCode = 'already_finished';
        result.errorMessage = 'The media reported that it had already finished before progress could be measured.';
      } else {
        result.errorCode = 'playback_not_verified';
        result.errorMessage =
          advanced > 0
            ? `Playback advanced only ${result.actualPlayedSeconds}s, which is below the 1s verification threshold.`
            : 'Playback did not advance during the observation window.';
      }
    } finally {
      result.durationMs = Date.now() - startedAt;
      await closeContextQuietly(context);
      run.unregisterContext(context);
      run.record(result);
    }
  };

  await pool({ concurrency: cfg.maxConcurrency, next, handle, run, mode: 'video' });
}

/* ------------------------------------------------------------------ */
/* Mode 3 — stress test                                                */
/* ------------------------------------------------------------------ */

const MAX_BODY_BYTES = 2 * 1024 * 1024;

async function drainBody(response) {
  if (!response.body) return 0;
  const reader = response.body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value?.byteLength || 0;
      if (bytes >= MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } catch {
    // a truncated body still counts as a response; bytes read so far are kept
  }
  return bytes;
}

export async function runStress(run) {
  const cfg = run.config;
  let issued = 0;

  const next = () => {
    if (run.shouldStop()) return null;
    if (issued >= cfg.requestCount) return null;
    issued += 1;
    return { index: issued, url: cfg.startUrls[(issued - 1) % cfg.startUrls.length] };
  };

  const handle = async (task) => {
    const index = run.nextIndex();
    const startedAt = Date.now();
    const controller = new AbortController();
    run.registerAbort(controller);
    const timer = setTimeout(() => controller.abort(new Error('request timeout')), cfg.navigationTimeout);
    run.setCurrent({ url: task.url, task: `Request ${task.index}/${cfg.requestCount}` });

    let httpStatus = null;
    let bytes = 0;
    let errorMessage = null;
    let errorCode = null;
    try {
      const response = await fetch(task.url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': 'SyncLoom-StressTest/1.0 (authorised load test)',
          Accept: '*/*',
        },
      });
      httpStatus = response.status;
      bytes = await drainBody(response);
    } catch (error) {
      errorCode = controller.signal.aborted ? 'request_timeout' : 'request_failed';
      errorMessage = controller.signal.aborted
        ? `No response within ${cfg.navigationTimeout} ms.`
        : truncate(error.message, 300);
    } finally {
      clearTimeout(timer);
      run.unregisterAbort(controller);
    }

    const latencyMs = Date.now() - startedAt;
    const ok = httpStatus !== null && httpStatus < 400;
    run.record({
      mode: 'stress',
      testIndex: index,
      url: task.url,
      status: ok ? 'success' : 'failed',
      httpStatus,
      latencyMs,
      bytes,
      errorCode: ok ? null : errorCode || 'http_error',
      errorMessage: ok ? null : errorMessage || `Server responded with HTTP ${httpStatus}.`,
      timestamp: new Date().toISOString(),
      durationMs: latencyMs,
    });
  };

  await pool({ concurrency: cfg.maxConcurrency, next, handle, run, mode: 'stress' });
}
