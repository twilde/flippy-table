# AGENTS.md

## Development & testing

```sh
npm run build        # Stamp gitignored public/version.json with current commit SHA
npm run serve        # Zero-dependency local Worker + static assets at http://localhost:8788
npm run dev          # Wrangler local preview (Cloudflare Workers runtime)
npm run check        # Syntax-check all client, Worker, and script ES modules
npm run test:crypto  # Automated deterministic replay + Ed25519 signing/tamper tests
```

No `npm install` or build step is required for local serving (`npm run serve`) or testing (Node.js >= 20); `npm run dev` and `npm run deploy` invoke `npx wrangler`.

## Architecture

- `public/` — Zero-dependency static frontend (HTML5 Canvas 2D, CSS, native ES modules, Web Audio synthesis).
  - `public/js/sim.js` — **Shared deterministic 60 Hz simulation** (`FlippySim` and `replayRun`) imported by both the browser (`public/js/game.js`) and the Cloudflare Worker (`worker/index.js`).
  - `public/js/game.js` — Browser game loop, fixed-timestep accumulator, input tape recording, visual particles (including the post-crash burning table), and popups.
  - `public/js/sprites.js` — Pure Canvas 2D rendering for all three modes (`classic`, `fiendish`, and `chaos`).
  - `public/js/audio.js` — Procedural Web Audio API sound effects (no external audio assets).
  - `public/js/storage.js` — Per-mode `localStorage` wrapper with graceful in-memory fallback when storage is disabled.
  - `public/js/verify.js` — In-browser Web Crypto Ed25519 certificate verification and Worker API client.
  - `public/_headers` — Strict same-origin Content-Security-Policy and security headers.
- `worker/` — Stateless Cloudflare Worker (`worker/index.js`, `worker/crypto.js`) handling `/api/public-key`, `/api/run/start`, `/api/score/sign`, and `/api/score/verify`. Static files are served directly by Cloudflare Assets (`wrangler.jsonc`).
- `scripts/` — Local Worker+Assets dev server (`dev-server.mjs`) and automated replay/crypto test suite (`test-signing.mjs`).

## Project invariants

- **Keep `public/js/sim.js` strictly deterministic**: Never use `Math.random()`, `Date.now()`, `performance.now()`, or platform-dependent transcendentals in physics/collision/scoring paths. Use only `this.rand()` (`mulberry32`) and fixed `FIXED_DT` (`1/60`) steps. Visual-only effects (particles, smoke, fire, screen shake, audio) belong in `game.js` / `sprites.js` / `audio.js`. Always run `npm run test:crypto` after touching `sim.js` or `worker/`.
- **Zero dependencies & strict CSP**: Do not add third-party scripts, fonts, CDNs, or inline `<script>` / `style="..."` attributes. Everything must load same-origin under `public/_headers`.
- **Stateless & privacy-first**: No user accounts, no analytics, no database, and no KV/D1 persistence. High scores and optional arcade tags stay in local browser storage only.
- **Original mode naming**: Keep game modes named **Classic Flip** (`classic`), **Fiendishly Hard** (`fiendish`), and **Office Chaos** (`chaos`) — do not use trademarked game titles in user-facing UI or docs.
- **Secrets & deployment**: Never commit `.dev.vars` or real signing keys. Production signing uses `wrangler secret put SCORE_SIGNING_KEY` (without it, the Worker uses a deterministic dev key and stamps `"dev": 1` into certificates). Deploy only when explicitly asked (`npm run deploy`).
- **Git commits**: Use the user's global git identity and include a `Co-Authored-By:` trailer crediting the model(s) on AI-assisted commits.
