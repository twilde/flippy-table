# Flippy Table `(╯°□°)╯︵ ┻━┻`

**Play live at [tableflip.meme](https://tableflip.meme/)**

A lightweight, zero-dependency retro arcade web game built for **Cloudflare Workers Static Assets**, featuring **three original table-flipping modes**, a flaming-table crash effect, and **stateless Ed25519 cryptographic high-score certificates** backed by deterministic server-side replay verification.

![Flippy Table gameplay in Classic Flip mode](docs/screenshot.png)

## Game Modes

- **Classic Flip** *(default)*: One-tap rhythmic table flipping through stacked office column gates (filing cabinets, cardboard archive boxes, retro printer stacks, and hanging HVAC light banks). `+1` per gate cleared; touching a column or the floor ends the run in flames.
- **Fiendishly Hard**: Cranked-up one-tap gate threading with tighter gaps, heavier gravity, blistering acceleration, oscillating moving columns, and a lethal ceiling — guaranteed to make your next frustrating meeting feel easy by comparison.
- **Office Chaos**: Tap or hold to tumble-climb higher and build flip-chain multipliers (`×12` max), safely skidding across the floor while dodging rolling chairs, hanging lamps, telegraphed flying coffee mugs/staplers, and "PC LOAD LETTER" laser-printer beams.

Each mode tracks its own local high score and embeds its mode (`classic`, `fiendish`, or `chaos`) inside signed `FT1.…` certificates so runs cannot be cross-replayed between modes.

## Features

- **Zero dependencies & no build step**: Pure HTML, CSS, ES modules, Canvas 2D, and Web Audio synthesis in `public/`, plus a tiny stateless Worker in `worker/`.
- **Strict privacy**: No accounts, no database, no KV, no analytics, no third-party requests, strict same-origin CSP (`public/_headers`).
- **Optional local high scores**: Automatically saved per mode in `localStorage` with a one-click reset button, cleanly falling back to session-only memory if browser storage is disabled.
- **Cryptographic high-score signing & verification**:
  - **Stateless Run Challenges (`FTR1.…`)**: Before each run, `POST /api/run/start` mints an Ed25519-signed random PRNG seed and timestamp.
  - **Deterministic Headless Replay (`POST /api/score/sign`)**: Both the browser and Cloudflare Worker share the exact fixed-timestep (`60 Hz`) simulation in `public/js/sim.js` (`mulberry32` PRNG). When you click **Sign Score**, the Worker verifies the challenge signature and elapsed real-time window, replays your compact input log headlessly in ~1–3 ms, and signs the confirmed score as an **Ed25519 certificate (`FT1.…`)** with optional 8-char arcade initials.
  - **In-browser Verification**: Paste any `FT1.…` token or open a `#verify=FT1.…` link to verify the Ed25519 signature directly in the browser with Web Crypto (`GET /api/public-key`), or via `POST /api/score/verify`.

### Honest threat model

- **Prevents**: Editing `score` in DevTools, forging `FT1.…` tokens, modifying scores/modes/initials/timestamps in a shared certificate, submitting fake input logs, cross-replaying one mode's inputs as another, or fast-forwarding an offline run faster than real time.
- **Does not prevent**: A bot or AI playing the game at human speed, or re-signing the exact same valid run challenge with different initials before its 1-hour TTL expires (avoiding replay caches keeps the Worker 100% stateless with zero database). Ed25519 is also classical (not post-quantum).

## Local Development

Requires Node.js 20+ (`npm run build`, `npm run serve`, `npm run check`, and `npm run test:crypto` require zero `npm install`):

```sh
npm run build        # Stamp public/version.json (gitignored) with current commit SHA
npm run serve        # Full Worker + static assets at http://localhost:8788
npm run check        # Syntax-check all JS modules
npm run test:crypto  # Deterministic replay + Ed25519 signing/tamper tests
```

Or preview through Wrangler via `npx wrangler` (which downloads Wrangler if not installed; optionally copy `.dev.vars.example` to `.dev.vars` to test with a custom signing seed):

```sh
npm run dev
```

## Deploying to Cloudflare Workers

1. Generate a 32-byte Ed25519 signing seed and store it as a Wrangler secret:

```sh
openssl rand -base64 32 | npx wrangler secret put SCORE_SIGNING_KEY
```

*(Without `SCORE_SIGNING_KEY`, the Worker falls back to a deterministic local dev key and visibly stamps `"dev": 1` into certificates so dev signatures are never confused with production ones.)*

2. Deploy via `npx wrangler` (which downloads Wrangler if not installed; runs `npm run build` automatically via `predeploy`):

```sh
npm run deploy
```

For **Cloudflare Workers Builds** (Git auto-deploy), set the Build command to `npm run build && npm run check && npm run test:crypto` (with `NODE_VERSION=22`) so `public/version.json` is stamped from `WORKERS_CI_COMMIT_SHA` on every deploy.

Static files in `public/` are served directly by Cloudflare Assets, while unmatched requests (including `/api/*` and fallback `/version.json`) invoke `worker/index.js`.

## License

[MIT](LICENSE)
