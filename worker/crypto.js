// Stateless Ed25519 signing and verification helpers for Cloudflare Workers (Web Crypto API).

const PKCS8_ED25519_HEADER = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const RUN_PREFIX = 'FTR1';
export const RUN_DOMAIN = 'flippy-table:run:v1:';
export const SCORE_PREFIX = 'FT1';
export const SCORE_DOMAIN = 'flippy-table:score:v1:';

export function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str) {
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

function decodeSeedBytes(raw) {
  const trimmed = raw.trim();
  const normalized = trimmed.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const bytes = fromBase64Url(normalized);
  if (!bytes || bytes.length !== 32) {
    throw new Error('SCORE_SIGNING_KEY must be a 32-byte base64/base64url seed or an Ed25519 JWK.');
  }
  return bytes;
}

async function computeKeyId(publicKeyBytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKeyBytes));
  return Array.from(digest.slice(0, 4))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

let cachedSource = null;
let cachedKeysPromise = null;

async function buildKeyMaterial(secretRaw) {
  let privateKey;
  let dev = false;

  if (secretRaw && secretRaw.trim().length > 0) {
    const trimmed = secretRaw.trim();
    if (trimmed.startsWith('{')) {
      const jwk = JSON.parse(trimmed);
      privateKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'Ed25519' },
        true,
        ['sign']
      );
    } else {
      const seed = decodeSeedBytes(trimmed);
      const pkcs8 = new Uint8Array(48);
      pkcs8.set(PKCS8_ED25519_HEADER, 0);
      pkcs8.set(seed, 16);
      privateKey = await crypto.subtle.importKey(
        'pkcs8',
        pkcs8,
        { name: 'Ed25519' },
        true,
        ['sign']
      );
    }
  } else {
    // Local development fallback when SCORE_SIGNING_KEY secret is not configured.
    // Certificates signed with this key are explicitly marked `"dev": 1`.
    dev = true;
    const devSeed = new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        textEncoder.encode('flippy-table-local-dev-key-do-not-trust-in-prod')
      )
    );
    const pkcs8 = new Uint8Array(48);
    pkcs8.set(PKCS8_ED25519_HEADER, 0);
    pkcs8.set(devSeed, 16);
    privateKey = await crypto.subtle.importKey(
      'pkcs8',
      pkcs8,
      { name: 'Ed25519' },
      true,
      ['sign']
    );
  }

  const exportedJwk = await crypto.subtle.exportKey('jwk', privateKey);
  if (!exportedJwk.x) {
    throw new Error('Unable to derive Ed25519 public key.');
  }

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'OKP', crv: 'Ed25519', x: exportedJwk.x },
    { name: 'Ed25519' },
    true,
    ['verify']
  );

  const pubBytes = fromBase64Url(exportedJwk.x);
  const kid = await computeKeyId(pubBytes);

  return {
    privateKey,
    publicKey,
    publicKeyB64: exportedJwk.x,
    kid,
    dev,
  };
}

export function loadSigningKeys(env) {
  const secretRaw = env?.SCORE_SIGNING_KEY || '';
  if (cachedKeysPromise && cachedSource === secretRaw) {
    return cachedKeysPromise;
  }
  cachedSource = secretRaw;
  const pending = buildKeyMaterial(secretRaw).catch((err) => {
    if (cachedKeysPromise === pending) {
      cachedKeysPromise = null;
      cachedSource = null;
    }
    throw err;
  });
  cachedKeysPromise = pending;
  return pending;
}

export async function signToken(privateKey, prefix, domain, payloadObj) {
  const payloadBytes = textEncoder.encode(JSON.stringify(payloadObj));
  const payloadB64 = toBase64Url(payloadBytes);
  const signingInput = textEncoder.encode(`${domain}${payloadB64}`);
  const sigBuf = await crypto.subtle.sign('Ed25519', privateKey, signingInput);
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${prefix}.${payloadB64}.${sigB64}`;
}

export function extractTokenString(rawInput) {
  if (typeof rawInput !== 'string') return '';
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  // Support pasting a full shareable #verify=... URL directly!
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

export async function verifyToken(publicKey, expectedPrefix, domain, rawToken) {
  const token = extractTokenString(rawToken);
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, error: 'Malformed token format (expected PREFIX.PAYLOAD.SIGNATURE).' };
  }

  const [prefix, payloadB64, sigB64] = parts;
  if (prefix !== expectedPrefix) {
    return { ok: false, error: `Unexpected token prefix (expected "${expectedPrefix}").` };
  }

  const payloadBytes = fromBase64Url(payloadB64);
  const sigBytes = fromBase64Url(sigB64);
  if (!payloadBytes || !sigBytes || sigBytes.length !== 64) {
    return { ok: false, error: 'Invalid base64url encoding or Ed25519 signature length.' };
  }

  const signingInput = textEncoder.encode(`${domain}${payloadB64}`);
  const valid = await crypto.subtle.verify('Ed25519', publicKey, sigBytes, signingInput);
  if (!valid) {
    return { ok: false, error: 'Ed25519 signature verification failed (token modified or wrong key).' };
  }

  try {
    const payload = JSON.parse(textDecoder.decode(payloadBytes));
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'Invalid JSON payload.' };
    }
    return { ok: true, payload, token };
  } catch {
    return { ok: false, error: 'Payload is not valid JSON.' };
  }
}
