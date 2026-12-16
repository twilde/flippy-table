const LEGACY_HIGH_SCORE_KEY = 'flippy-table:high-score';
const LEGACY_BEST_CERT_KEY = 'flippy-table:best-cert';
const MODE_KEY = 'flippy-table:mode';
const TAG_KEY = 'flippy-table:tag';
const MUTED_KEY = 'flippy-table:muted';

const memoryHighScores = { classic: 0, fiendish: 0, chaos: 0 };
const memoryBestCerts = { classic: '', fiendish: '', chaos: '' };
let memoryMode = 'classic';
let memoryTag = '';
let memoryMuted = false;

function detectLocalStorage() {
  try {
    const probe = '__flippy_table_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

const storageAvailable = detectLocalStorage();

function normMode(mode) {
  if (mode === 'chaos') return 'chaos';
  if (mode === 'fiendish') return 'fiendish';
  return 'classic';
}

function highScoreKey(mode) {
  return `flippy-table:high-score:${normMode(mode)}`;
}

function bestCertKey(mode) {
  return `flippy-table:best-cert:${normMode(mode)}`;
}

// One-time migration of pre-dual-mode high score into "chaos" mode
function migrateLegacyIfNeeded() {
  if (!storageAvailable) return;
  try {
    const legacyScore = window.localStorage.getItem(LEGACY_HIGH_SCORE_KEY);
    if (legacyScore && !window.localStorage.getItem(highScoreKey('chaos'))) {
      window.localStorage.setItem(highScoreKey('chaos'), legacyScore);
      window.localStorage.removeItem(LEGACY_HIGH_SCORE_KEY);
    }
    const legacyCert = window.localStorage.getItem(LEGACY_BEST_CERT_KEY);
    if (legacyCert && !window.localStorage.getItem(bestCertKey('chaos'))) {
      window.localStorage.setItem(bestCertKey('chaos'), legacyCert);
      window.localStorage.removeItem(LEGACY_BEST_CERT_KEY);
    }
  } catch {
    // Ignore storage migration errors.
  }
}

migrateLegacyIfNeeded();

export function isPersistentStorageAvailable() {
  return storageAvailable;
}

export function loadMode() {
  if (!storageAvailable) {
    return memoryMode;
  }
  try {
    const raw = window.localStorage.getItem(MODE_KEY);
    memoryMode = normMode(raw);
    return memoryMode;
  } catch {
    return memoryMode;
  }
}

export function saveMode(mode) {
  const clean = normMode(mode);
  memoryMode = clean;
  if (!storageAvailable) return;
  try {
    window.localStorage.setItem(MODE_KEY, clean);
  } catch {
    // Ignore storage write failures.
  }
}

export function loadHighScore(mode = 'classic') {
  const m = normMode(mode);
  if (!storageAvailable) {
    return memoryHighScores[m];
  }
  try {
    const raw = window.localStorage.getItem(highScoreKey(m));
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    memoryHighScores[m] = parsed;
    return parsed;
  } catch {
    return memoryHighScores[m];
  }
}

export function saveHighScore(mode, score) {
  const m = normMode(mode);
  const clean = Math.max(0, Math.floor(score));
  memoryHighScores[m] = clean;
  if (!storageAvailable) {
    return false;
  }
  try {
    window.localStorage.setItem(highScoreKey(m), String(clean));
    return true;
  } catch {
    return false;
  }
}

export function loadBestCertificate(mode = 'classic') {
  const m = normMode(mode);
  if (!storageAvailable) {
    return memoryBestCerts[m];
  }
  try {
    const raw = window.localStorage.getItem(bestCertKey(m)) || '';
    memoryBestCerts[m] = raw;
    return raw;
  } catch {
    return memoryBestCerts[m];
  }
}

export function saveBestCertificate(mode, token) {
  const m = normMode(mode);
  const clean = typeof token === 'string' ? token.trim() : '';
  memoryBestCerts[m] = clean;
  if (!storageAvailable) {
    return false;
  }
  try {
    if (clean) {
      window.localStorage.setItem(bestCertKey(m), clean);
    } else {
      window.localStorage.removeItem(bestCertKey(m));
    }
    return true;
  } catch {
    return false;
  }
}

export function clearHighScore(mode = 'classic') {
  const m = normMode(mode);
  memoryHighScores[m] = 0;
  memoryBestCerts[m] = '';
  if (!storageAvailable) {
    return;
  }
  try {
    window.localStorage.removeItem(highScoreKey(m));
    window.localStorage.removeItem(bestCertKey(m));
  } catch {
    // Ignore storage removal failures in restricted environments.
  }
}

export function loadTag() {
  if (!storageAvailable) {
    return memoryTag;
  }
  try {
    const raw = window.localStorage.getItem(TAG_KEY) || '';
    memoryTag = raw;
    return raw;
  } catch {
    return memoryTag;
  }
}

export function saveTag(tag) {
  const clean =
    typeof tag === 'string'
      ? tag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8)
      : '';
  memoryTag = clean;
  if (!storageAvailable) {
    return;
  }
  try {
    if (clean) {
      window.localStorage.setItem(TAG_KEY, clean);
    } else {
      window.localStorage.removeItem(TAG_KEY);
    }
  } catch {
    // Ignore storage write failures.
  }
}

export function loadMuted() {
  if (!storageAvailable) {
    return memoryMuted;
  }
  try {
    const raw = window.localStorage.getItem(MUTED_KEY);
    memoryMuted = raw === '1';
    return memoryMuted;
  } catch {
    return memoryMuted;
  }
}

export function saveMuted(muted) {
  memoryMuted = Boolean(muted);
  if (!storageAvailable) {
    return;
  }
  try {
    window.localStorage.setItem(MUTED_KEY, memoryMuted ? '1' : '0');
  } catch {
    // Ignore storage write failures.
  }
}
