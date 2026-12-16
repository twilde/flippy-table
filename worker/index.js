import {
  replayRun,
  FIXED_DT,
  VALID_MODES,
  isGateMode,
  MAX_REPLAY_EVENTS,
  MAX_REPLAY_TICKS,
} from '../public/js/sim.js';
import {
  RUN_PREFIX,
  RUN_DOMAIN,
  SCORE_PREFIX,
  SCORE_DOMAIN,
  loadSigningKeys,
  signToken,
  verifyToken,
} from './crypto.js';

const MAX_BODY_BYTES = 262144; // 256 KB
const RUN_TTL_SECONDS = 3600; // 1 hour max run window
const CLOCK_SKEW_MARGIN_SECONDS = 4;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

const jsonDecoder = new TextDecoder();

async function readJsonBody(request) {
  const mediaType = (request.headers.get('content-type') || '')
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (mediaType !== 'application/json') {
    return { error: 'Content-Type must be application/json.', status: 415 };
  }

  const contentLength = Number.parseInt(request.headers.get('content-length') || '0', 10);
  if (contentLength > MAX_BODY_BYTES) {
    return { error: 'Request body too large.', status: 413 };
  }

  if (!request.body) {
    return { error: 'Invalid JSON request body.', status: 400 };
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return { error: 'Request body too large.', status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: 'Invalid JSON request body.', status: 400 };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return { data: JSON.parse(jsonDecoder.decode(merged)) };
  } catch {
    return { error: 'Invalid JSON request body.', status: 400 };
  }
}

function sanitizeTag(rawTag) {
  if (typeof rawTag !== 'string') return '';
  return rawTag
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 8);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/public-key') {
      if (request.method !== 'GET') {
        return jsonResponse({ error: 'Method not allowed.' }, 405);
      }
      const keys = await loadSigningKeys(env);
      return jsonResponse(
        {
          alg: 'Ed25519',
          kid: keys.kid,
          pub: keys.publicKeyB64,
          dev: keys.dev,
        },
        200,
        { 'Cache-Control': 'public, max-age=300' }
      );
    }

    if (pathname === '/api/run/start') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed.' }, 405);
      }
      const keys = await loadSigningKeys(env);
      const seedBuf = new Uint32Array(1);
      crypto.getRandomValues(seedBuf);
      const seed = seedBuf[0] >>> 0 || 1;
      const nowSec = Math.floor(Date.now() / 1000);
      const exp = nowSec + RUN_TTL_SECONDS;

      const runPayload = { v: 1, s: seed, iat: nowSec, exp };
      const runToken = await signToken(keys.privateKey, RUN_PREFIX, RUN_DOMAIN, runPayload);

      return jsonResponse({
        runToken,
        seed,
        iat: nowSec,
        exp,
        kid: keys.kid,
        dev: keys.dev,
      });
    }

    if (pathname === '/api/score/sign') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed.' }, 405);
      }
      const parsed = await readJsonBody(request);
      if (parsed.error) {
        return jsonResponse({ error: parsed.error }, parsed.status);
      }

      if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
      }

      const { runToken, inputLog, endTick, tag, mode: rawMode } = parsed.data;
      const mode = rawMode === undefined ? 'classic' : rawMode;
      if (typeof mode !== 'string' || !VALID_MODES.includes(mode)) {
        return jsonResponse({ error: 'Unsupported game mode.' }, 400);
      }
      if (typeof runToken !== 'string' || runToken.length === 0) {
        return jsonResponse({ error: 'Missing or invalid run challenge.' }, 400);
      }
      if (!Number.isInteger(endTick) || endTick < 1 || endTick > MAX_REPLAY_TICKS) {
        return jsonResponse({ error: 'Invalid run tick count.' }, 400);
      }
      if (!Array.isArray(inputLog) || inputLog.length === 0 || inputLog.length > MAX_REPLAY_EVENTS) {
        return jsonResponse({ error: 'Invalid input replay log.' }, 400);
      }

      const keys = await loadSigningKeys(env);

      const verifiedRun = await verifyToken(keys.publicKey, RUN_PREFIX, RUN_DOMAIN, runToken);
      if (!verifiedRun.ok) {
        return jsonResponse({ error: `Invalid run challenge: ${verifiedRun.error}` }, 400);
      }

      const { v, s: seed, iat, exp } = verifiedRun.payload;
      const nowSec = Math.floor(Date.now() / 1000);
      if (v !== 1 || typeof seed !== 'number' || typeof iat !== 'number' || typeof exp !== 'number') {
        return jsonResponse({ error: 'Malformed run challenge payload.' }, 400);
      }
      if (nowSec > exp) {
        return jsonResponse({ error: 'Run challenge expired. Play a fresh run to sign your score.' }, 400);
      }
      if (iat > nowSec + 5) {
        return jsonResponse({ error: 'Run challenge timestamp is in the future.' }, 400);
      }

      // Wall-clock plausibility check: simulated run time cannot outrun real time.
      const simDurationSec = (Number.isInteger(endTick) ? endTick : 0) * FIXED_DT;
      const elapsedWallSec = Math.max(0, nowSec - iat);
      if (simDurationSec > elapsedWallSec + CLOCK_SKEW_MARGIN_SECONDS) {
        return jsonResponse(
          { error: 'Simulated run duration exceeds elapsed real time since run start.' },
          400
        );
      }

      // Deterministic headless physics replay!
      const replay = replayRun(seed, inputLog, endTick, mode);
      if (!replay.ok) {
        return jsonResponse({ error: `Replay verification failed: ${replay.error}` }, 400);
      }
      if (replay.summary.score <= 0) {
        return jsonResponse(
          {
            error: isGateMode(mode)
              ? 'Clear at least 1 gate before signing your score.'
              : 'Score must be greater than zero to sign.',
          },
          400
        );
      }

      const cleanTag = sanitizeTag(tag);
      const certPayload = {
        v: 1,
        m: mode,
        sc: replay.summary.score,
        d: replay.summary.distance,
        mc: replay.summary.maxChain,
        fl: replay.summary.flipsCount,
        ts: nowSec,
        kid: keys.kid,
      };
      if (cleanTag) {
        certPayload.tag = cleanTag;
      }
      if (keys.dev) {
        certPayload.dev = 1;
      }

      const token = await signToken(keys.privateKey, SCORE_PREFIX, SCORE_DOMAIN, certPayload);

      return jsonResponse({
        token,
        payload: certPayload,
        replay: replay.summary,
        kid: keys.kid,
        dev: keys.dev,
      });
    }

    if (pathname === '/api/score/verify') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed.' }, 405);
      }
      const parsed = await readJsonBody(request);
      if (parsed.error) {
        return jsonResponse({ error: parsed.error }, parsed.status);
      }

      if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
      }

      const { token } = parsed.data;
      const keys = await loadSigningKeys(env);
      const result = await verifyToken(keys.publicKey, SCORE_PREFIX, SCORE_DOMAIN, token);
      if (!result.ok) {
        return jsonResponse({
          valid: false,
          error: result.error,
          kid: keys.kid,
          dev: keys.dev,
        });
      }

      return jsonResponse({
        valid: true,
        token: result.token,
        payload: result.payload,
        kid: keys.kid,
        dev: keys.dev || Boolean(result.payload.dev),
      });
    }

    if (pathname === '/version.json') {
      // Fallback only reached if public/version.json was not stamped during build.
      return jsonResponse({ sha: null, short: 'dev' });
    }

    if (pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not found.' }, 404);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not found', {
      status: 404,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
      },
    });
  },
};
