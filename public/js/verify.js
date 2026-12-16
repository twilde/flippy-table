// Client-side Ed25519 certificate verification and Worker signing API client.

const SCORE_PREFIX = 'FT1';
const SCORE_DOMAIN = 'flippy-table:score:v1:';
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let publicKeyCache = null;
let importedCryptoKey = null;

function fromBase64Url(str) {
  if (typeof str !== 'string' || !str.length || !BASE64URL_RE.test(str)) {
    return null;
  }
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function extractTokenString(rawInput) {
  if (typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  const hashMatch = trimmed.match(/[#?&]verify=([A-Za-z0-9._%-]+)/);
  if (hashMatch) {
    try {
      return decodeURIComponent(hashMatch[1]).trim();
    } catch {
      return hashMatch[1].trim();
    }
  }
  return trimmed;
}

export function buildShareUrl(token) {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#verify=${encodeURIComponent(token)}`;
}

export function tamperTokenPayload(rawInput) {
  const token = extractTokenString(rawInput);
  const parts = token.split('.');
  if (parts.length !== 3 || parts[1].length < 4) return token;
  const payload = parts[1];
  const idx = Math.floor(payload.length / 2);
  const ch = payload[idx];
  const replacement = ch === 'A' ? 'B' : 'A';
  parts[1] = payload.slice(0, idx) + replacement + payload.slice(idx + 1);
  return parts.join('.');
}

function clearPublicKeyCache() {
  publicKeyCache = null;
  importedCryptoKey = null;
}

export async function fetchPublicKeyInfo(forceRefresh = false) {
  if (publicKeyCache && !forceRefresh) {
    return publicKeyCache;
  }
  if (forceRefresh) {
    clearPublicKeyCache();
  }
  try {
    const res = await fetch('/api/public-key', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      clearPublicKeyCache();
      return { available: false };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      clearPublicKeyCache();
      return { available: false };
    }
    const data = await res.json();
    if (!data?.pub || !data?.kid) {
      clearPublicKeyCache();
      return { available: false };
    }
    publicKeyCache = {
      available: true,
      alg: data.alg || 'Ed25519',
      kid: data.kid,
      pub: data.pub,
      dev: Boolean(data.dev),
    };
    importedCryptoKey = null;
    return publicKeyCache;
  } catch {
    clearPublicKeyCache();
    return { available: false };
  }
}

async function getBrowserPublicKey(info) {
  if (importedCryptoKey) return importedCryptoKey;
  if (!window.crypto?.subtle) return null;
  try {
    importedCryptoKey = await window.crypto.subtle.importKey(
      'jwk',
      { kty: 'OKP', crv: 'Ed25519', x: info.pub },
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    return importedCryptoKey;
  } catch {
    return null;
  }
}

export async function requestRunChallenge() {
  try {
    const res = await fetch('/api/run/start', {
      method: 'POST',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.runToken || typeof data?.seed !== 'number') {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function getModeLabel(mode) {
  if (mode === 'classic') return 'Classic Flip';
  if (mode === 'fiendish') return 'Fiendishly Hard';
  return 'Office Chaos';
}

export async function signRunReplay({ mode, runToken, inputLog, endTick, tag }) {
  try {
    const res = await fetch('/api/score/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        mode: mode || 'classic',
        runToken,
        inputLog,
        endTick,
        tag: tag || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error || `Signing request failed (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      token: data.token,
      payload: data.payload,
      replay: data.replay,
      kid: data.kid,
      dev: Boolean(data.dev),
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach signing service.',
    };
  }
}

export async function verifyScoreCertificate(rawInput) {
  const token = extractTokenString(rawInput);
  if (!token) {
    return { valid: false, error: 'Paste an FT1.… score certificate or #verify= link.' };
  }

  const keyInfo = await fetchPublicKeyInfo();
  if (!keyInfo.available) {
    return {
      valid: false,
      error:
        'Signing Worker unavailable in pure static mode. Run with `npm run dev` (Wrangler) or deploy to Cloudflare Workers.',
    };
  }

  // Try native in-browser Web Crypto Ed25519 verification first!
  const browserKey = await getBrowserPublicKey(keyInfo);
  if (browserKey) {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return {
        valid: false,
        token,
        method: 'Web Crypto Ed25519 (in-browser)',
        error: 'Malformed token format (expected FT1.PAYLOAD.SIGNATURE).',
      };
    }
    const [prefix, payloadB64, sigB64] = parts;
    if (prefix !== SCORE_PREFIX) {
      return {
        valid: false,
        token,
        method: 'Web Crypto Ed25519 (in-browser)',
        error: `Unexpected prefix "${prefix}" (expected "FT1").`,
      };
    }
    const payloadBytes = fromBase64Url(payloadB64);
    const sigBytes = fromBase64Url(sigB64);
    if (!payloadBytes || !sigBytes || sigBytes.length !== 64) {
      return {
        valid: false,
        token,
        method: 'Web Crypto Ed25519 (in-browser)',
        error: 'Invalid base64url encoding or Ed25519 signature length.',
      };
    }

    const signingInput = textEncoder.encode(`${SCORE_DOMAIN}${payloadB64}`);
    const ok = await window.crypto.subtle.verify('Ed25519', browserKey, sigBytes, signingInput);
    if (!ok) {
      return {
        valid: false,
        token,
        method: 'Web Crypto Ed25519 (in-browser)',
        kid: keyInfo.kid,
        error: 'Ed25519 signature mismatch — this certificate was altered or signed with a different key.',
      };
    }

    try {
      const payload = JSON.parse(textDecoder.decode(payloadBytes));
      return {
        valid: true,
        token,
        payload,
        kid: payload.kid || keyInfo.kid,
        dev: keyInfo.dev || Boolean(payload.dev),
        method: 'Web Crypto Ed25519 (in-browser)',
      };
    } catch {
      return {
        valid: false,
        token,
        method: 'Web Crypto Ed25519 (in-browser)',
        error: 'Signed payload is not valid JSON.',
      };
    }
  }

  // Fallback for browsers without Web Crypto Ed25519: verify via Worker API
  try {
    const res = await fetch('/api/score/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ token }),
    });
    const data = await res.json();
    return {
      ...data,
      token: data.token || token,
      method: 'Worker API (Ed25519)',
    };
  } catch {
    return {
      valid: false,
      token,
      error: 'Unable to verify certificate.',
    };
  }
}
