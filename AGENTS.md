# AGENTS.md

Repository notes for future work on SyncLoom.

## Commands

```bash
npm install
npm start              # http://localhost:12000
npm run dev            # restart on change
npm test               # 41 tests (unit + integration)
npm run lint:syntax    # parse every JS file
npm run zip            # build syncloom-1.0.0.zip
```

Chromium is required for the testing lab. In containers the engine already adds
`--no-sandbox` and `--disable-dev-shm-usage`; set `CHROMIUM_PATH` if auto
detection fails.

## Layout

- `shared/` is imported by both the server and the browser. Change validation
  there once and both sides pick it up. Do not fork those rules.
- `public/js/multi-view.js` is the studio; `public/js/testing.js` is the
  dashboard; `public/js/ui.js` holds toasts, dialogs, theme and clipboard.
- `server/lib/view-stats.js` + `server/lib/view-tracker.js` implement the
  read-only view tracker; snapshots are JSON files under `data/view-tracker/`.
- `server/testing/engine.js` owns run lifecycle and files;
  `server/testing/modes.js` owns what each mode measures.
- CSS: `public/css/base.css` holds tokens and primitives, `public/css/app.css`
  holds components and the metallic finish. `app.css` loads after `base.css`, so
  equal-specificity rules there win.
- Theme default is dark (`theme-init.js`); the toggle stores `syncloom-theme`.

## Conventions

- ES modules everywhere, no build step, no framework.
- `[hidden]` is forced to `display: none !important` in base.css because
  component `display` rules would otherwise reveal hidden controls.
- Buttons and inputs must do something. No decorative controls, no simulated
  success messages.
- Any new number in the testing UI must come from the engine, never from a
  client-side guess.

## Testing lab rules

- Never mark a test successful because a browser launched or a page opened.
  Success requires the mode's verification condition (document status, playhead
  advancement, expected HTTP status).
- Keep `views.jsonl` append-only and `summary.json` atomic.
- Keep the SSRF guard: private/loopback targets only when
  `ALLOW_PRIVATE_TARGETS=1`.
- Do not add anything that targets YouTube's view counting. See
  `docs/LIMITATIONS.md` for the reasoning; the multi-view player is for real
  people watching real embeds.

## Gotchas found during development

- `createApp()` returns `{ app, manager }`, not an Express app.
- The EJS footer must emit a real `<script type="module">`; an escaped
  `type` attribute silently stops the tool scripts from running.
- `.header-actions .nav-toggle` needs matching specificity in the mobile media
  query or the hamburger never appears.
- YouTube autoplay is per-player and browser-controlled. Sync reports how many
  players actually started instead of assuming all did.
