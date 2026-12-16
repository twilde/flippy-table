import { ArcadeAudio } from './audio.js';
import { FlippyTableGame } from './game.js';
import { WORLD_WIDTH, WORLD_HEIGHT } from './sprites.js';
import { normalizeMode, isGateMode, VALID_MODES } from './sim.js';
import {
  loadMode,
  saveMode,
  loadHighScore,
  saveHighScore,
  clearHighScore,
  loadBestCertificate,
  saveBestCertificate,
  loadTag,
  saveTag,
  isPersistentStorageAvailable,
  loadMuted,
  saveMuted,
} from './storage.js';
import {
  fetchPublicKeyInfo,
  requestRunChallenge,
  signRunReplay,
  verifyScoreCertificate,
  buildShareUrl,
  tamperTokenPayload,
  extractTokenString,
  getModeLabel,
} from './verify.js';

const isCoarsePointer = () => window.matchMedia?.('(pointer: coarse)').matches || false;

const MODE_META = {
  classic: {
    label: 'Classic Flip',
    short: 'CLASSIC FLIP',
    scoreLabel: 'GATES',
    summaryScoreLabel: 'Gates',
    auxLabel: 'FLIPS',
    summaryAuxLabel: 'Flips',
    copy: "Tap to flip your table through stacked office columns. +1 per gate cleared — don't touch the floor!",
    hintHtml:
      '<kbd>Space</kbd> / <kbd>↑</kbd> / <kbd>Click</kbd> / <kbd>Tap</kbd> — tap rhythmically to flip through gaps',
    touchHint: 'Tap anywhere on screen to flip through each gap',
    zeroScoreNote: 'Clear at least 1 gate to mint a signed certificate.',
    nextMode: 'fiendish',
    switchLabel: 'Try Fiendishly Hard',
  },
  fiendish: {
    label: 'Fiendishly Hard',
    short: 'FIENDISHLY HARD',
    scoreLabel: 'GATES',
    summaryScoreLabel: 'Gates',
    auxLabel: 'FLIPS',
    summaryAuxLabel: 'Flips',
    copy: 'Tighter gaps, blistering acceleration, moving office columns, and a lethal ceiling — built to make your next meeting feel easy.',
    hintHtml:
      '<kbd>Space</kbd> / <kbd>↑</kbd> / <kbd>Click</kbd> / <kbd>Tap</kbd> — thread moving gaps · ceiling & floor both burn',
    touchHint: 'Tap carefully — moving gaps, tight clearances, lethal ceiling',
    zeroScoreNote: 'Survive at least 1 gate to mint a signed Fiendish certificate.',
    nextMode: 'chaos',
    switchLabel: 'Try Office Chaos',
  },
  chaos: {
    label: 'Office Chaos',
    short: 'OFFICE CHAOS',
    scoreLabel: 'SCORE',
    summaryScoreLabel: 'Score',
    auxLabel: 'CHAIN',
    summaryAuxLabel: 'Max Chain',
    copy: 'Tap or hold to tumble-climb higher and rack up chain multipliers. Dodge chairs, lamps, flying mugs & printer lasers.',
    hintHtml:
      '<kbd>Space</kbd> / <kbd>↑</kbd> / <kbd>Click</kbd> / <kbd>Tap</kbd> — hold to keep flipping higher',
    touchHint: 'Tap & hold anywhere on screen to keep flipping higher',
    zeroScoreNote: 'Score above 0 to mint a signed certificate.',
    nextMode: 'classic',
    switchLabel: 'Try Classic Flip',
  },
};

const canvas = document.getElementById('game-canvas');
const stageWrap = document.getElementById('stage-wrap');
const shell = document.querySelector('.shell');

const hudScoreLabel = document.getElementById('hud-score-label');
const hudScore = document.getElementById('hud-score');
const hudBest = document.getElementById('hud-best');
const hudAuxLabel = document.getElementById('hud-aux-label');
const hudChain = document.getElementById('hud-chain');
const hudChainPill = document.getElementById('hud-chain-pill');

const btnClearBest = document.getElementById('btn-clear-best');
const btnOpenVerify = document.getElementById('btn-open-verify');
const btnPause = document.getElementById('btn-pause');
const btnMute = document.getElementById('btn-mute');
const modeButtons = Array.from(document.querySelectorAll('[data-mode-select]'));

const overlayReady = document.getElementById('overlay-ready');
const overlayPaused = document.getElementById('overlay-paused');
const overlayGameover = document.getElementById('overlay-gameover');

const readyModeCopy = document.getElementById('ready-mode-copy');
const readyControlHint = document.getElementById('ready-control-hint');

const btnStart = document.getElementById('btn-start');
const btnResume = document.getElementById('btn-resume');
const btnRestartPaused = document.getElementById('btn-restart-paused');
const btnRetry = document.getElementById('btn-retry');
const btnSwitchModeGameover = document.getElementById('btn-switch-mode-gameover');

const badgeGameoverMode = document.getElementById('badge-gameover-mode');
const badgeNewBest = document.getElementById('badge-new-best');
const summaryScoreLabel = document.getElementById('summary-score-label');
const summaryAuxLabel = document.getElementById('summary-aux-label');
const summaryScore = document.getElementById('summary-score');
const summaryBest = document.getElementById('summary-best');
const summaryChain = document.getElementById('summary-chain');
const summaryDistance = document.getElementById('summary-distance');
const storageNote = document.getElementById('storage-note');
const footerVersion = document.getElementById('footer-version');
const footerShaLink = document.getElementById('footer-sha-link');

// Signing UI elements
const certBox = document.getElementById('cert-box');
const certFormRow = document.getElementById('cert-form-row');
const inputTag = document.getElementById('input-tag');
const btnSignScore = document.getElementById('btn-sign-score');
const certSigned = document.getElementById('cert-signed');
const certTokenOutput = document.getElementById('cert-token-output');
const btnCopyToken = document.getElementById('btn-copy-token');
const btnCopyLink = document.getElementById('btn-copy-link');
const btnInspectCert = document.getElementById('btn-inspect-cert');
const certStatus = document.getElementById('cert-status');

// Verify Modal elements
const modalVerify = document.getElementById('modal-verify');
const btnCloseVerify = document.getElementById('btn-close-verify');
const verifyKeyMeta = document.getElementById('verify-key-meta');
const verifyInput = document.getElementById('verify-input');
const btnRunVerify = document.getElementById('btn-run-verify');
const btnLoadMyCert = document.getElementById('btn-load-my-cert');
const btnTestTamper = document.getElementById('btn-test-tamper');
const verifyResult = document.getElementById('verify-result');

const persistent = isPersistentStorageAvailable();
if (!persistent && storageNote) {
  storageNote.textContent =
    'No accounts, no tracking. Browser storage is disabled — high scores are kept for this session only.';
}

let activeMode = loadMode();
const audio = new ArcadeAudio(loadMuted());
inputTag.value = loadTag();

let signingAvailable = false;
let prefetchedChallenge = null;
let prefetchInFlight = false;
let latestSignedToken = '';
let lastVerifiedToken = '';
let verifySeq = 0;
let signSeq = 0;
let lastFocusedBeforeModal = null;
const copyResetTimers = new WeakMap();

async function prefetchNextChallenge() {
  if (prefetchInFlight) return;
  prefetchInFlight = true;
  try {
    const ch = await requestRunChallenge();
    if (ch) {
      prefetchedChallenge = ch;
      signingAvailable = true;
    }
  } finally {
    prefetchInFlight = false;
  }
}

function consumePrefetchedChallenge() {
  const ch = prefetchedChallenge;
  prefetchedChallenge = null;
  if (signingAvailable) {
    prefetchNextChallenge();
  }
  return ch;
}

async function initCryptoCapability() {
  const info = await fetchPublicKeyInfo();
  signingAvailable = info.available;
  if (info.available) {
    verifyKeyMeta.textContent = info.dev
      ? `Ed25519 · kid ${info.kid} · LOCAL DEV KEY`
      : `Ed25519 · kid ${info.kid} · stateless replay-verified`;
    prefetchNextChallenge();
  } else {
    verifyKeyMeta.textContent = 'Run via Cloudflare Worker (npm run dev) to sign & verify scores';
  }
  syncMyBestCertButton();
}

function syncMuteButton() {
  const muted = audio.isMuted();
  btnMute.classList.toggle('is-muted', muted);
  btnMute.setAttribute('aria-pressed', String(muted));
  btnMute.title = muted ? 'Unmute sound (M)' : 'Mute sound (M)';
}

function syncClearBestButton(best) {
  btnClearBest.hidden = best <= 0;
}

function getAvailableSavedCert() {
  const ordered = [activeMode, ...VALID_MODES.filter((m) => m !== activeMode)];
  for (const mode of ordered) {
    const cert = loadBestCertificate(mode);
    if (cert) return cert;
  }
  return '';
}

function syncMyBestCertButton() {
  btnLoadMyCert.hidden = !getAvailableSavedCert();
}

function syncModeUI(mode) {
  const meta = MODE_META[mode];
  hudScoreLabel.textContent = meta.scoreLabel;
  hudAuxLabel.textContent = meta.auxLabel;
  summaryScoreLabel.textContent = meta.summaryScoreLabel;
  summaryAuxLabel.textContent = meta.summaryAuxLabel;
  readyModeCopy.textContent = meta.copy;
  if (isCoarsePointer()) {
    readyControlHint.textContent = meta.touchHint;
  } else {
    readyControlHint.innerHTML = meta.hintHtml;
  }
  badgeGameoverMode.textContent = meta.short;
  badgeGameoverMode.classList.toggle('is-chaos', mode === 'chaos');
  badgeGameoverMode.classList.toggle('is-fiendish', mode === 'fiendish');
  stageWrap.classList.toggle('is-fiendish', mode === 'fiendish');
  btnSwitchModeGameover.textContent = meta.switchLabel;

  for (const btn of modeButtons) {
    const isMatch = btn.dataset.modeSelect === mode;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }
  syncMyBestCertButton();
}

function setCertStatus(message, tone = '') {
  certStatus.textContent = message;
  certStatus.classList.remove('is-ok', 'is-warn', 'is-err');
  if (tone) {
    certStatus.classList.add(tone);
  }
}

function resetCertPanel(summary) {
  signSeq++;
  latestSignedToken = '';
  certTokenOutput.value = '';
  certSigned.hidden = true;
  btnSignScore.disabled = false;
  btnSignScore.textContent = 'Sign Score (Ed25519)';
  setCertStatus('');

  if (!signingAvailable) {
    certBox.hidden = true;
    return;
  }

  certBox.hidden = false;
  const meta = MODE_META[summary.mode || activeMode];
  if (summary.score <= 0) {
    certFormRow.hidden = true;
    setCertStatus(meta.zeroScoreNote);
  } else if (!summary.hasRunToken) {
    certFormRow.hidden = true;
    setCertStatus('Run started before server seed arrived — play one more run to sign!', 'is-warn');
  } else {
    certFormRow.hidden = false;
  }
}

function flashButtonLabel(button, label) {
  if (!button.dataset.defaultLabel) {
    button.dataset.defaultLabel = button.textContent;
  }
  const prevTimer = copyResetTimers.get(button);
  if (prevTimer) {
    clearTimeout(prevTimer);
  }
  button.textContent = label;
  const timer = setTimeout(() => {
    button.textContent = button.dataset.defaultLabel;
    copyResetTimers.delete(button);
  }, 1500);
  copyResetTimers.set(button, timer);
}

function legacyCopyText(text) {
  const helper = document.createElement('textarea');
  helper.className = 'sr-only';
  helper.setAttribute('readonly', '');
  helper.value = text;
  document.body.appendChild(helper);
  helper.select();
  helper.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = Boolean(document.execCommand?.('copy'));
  } catch {
    copied = false;
  }
  helper.remove();
  return copied;
}

async function copyText(text, button, label) {
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }

  if (copied) {
    flashButtonLabel(button, label);
    return;
  }

  if (text === latestSignedToken || text === certTokenOutput.value) {
    certTokenOutput.value = text;
    certTokenOutput.focus();
    certTokenOutput.select();
    setCertStatus('Token selected — press Ctrl/Cmd+C to copy.', 'is-warn');
    return;
  }

  if (legacyCopyText(text)) {
    flashButtonLabel(button, label);
    return;
  }

  certTokenOutput.value = text;
  certTokenOutput.focus();
  certTokenOutput.select();
  setCertStatus('Verify link selected — press Ctrl/Cmd+C to copy.', 'is-warn');
}

function formatTimestamp(tsSec) {
  if (!Number.isFinite(tsSec)) return 'Unknown';
  try {
    return new Date(tsSec * 1000).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return new Date(tsSec * 1000).toISOString();
  }
}

function renderVerifyResult(res) {
  verifyResult.hidden = false;
  verifyResult.classList.remove('is-valid', 'is-dev', 'is-invalid');
  verifyResult.replaceChildren();

  if (!res.valid) {
    verifyResult.classList.add('is-invalid');
    btnTestTamper.hidden = true;
    lastVerifiedToken = '';

    const banner = document.createElement('div');
    banner.className = 'verify-banner';
    banner.textContent = '✗ INVALID CERTIFICATE';

    const msg = document.createElement('p');
    msg.className = 'verify-error-text';
    msg.textContent = res.error || 'Signature verification failed.';

    verifyResult.append(banner, msg);
    if (res.method) {
      const meta = document.createElement('p');
      meta.className = 'verify-meta';
      meta.textContent = `Checked via ${res.method}`;
      verifyResult.append(meta);
    }
    return;
  }

  const p = res.payload || {};
  const certMode = p.m === 'classic' ? 'classic' : p.m === 'fiendish' ? 'fiendish' : 'chaos';
  lastVerifiedToken = res.token || '';
  btnTestTamper.hidden = !lastVerifiedToken;
  verifyResult.classList.add(res.dev ? 'is-dev' : 'is-valid');

  const banner = document.createElement('div');
  banner.className = 'verify-banner';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = res.dev
    ? '✓ VALID SIGNATURE (LOCAL DEV KEY)'
    : '✓ VERIFIED HIGH SCORE';
  banner.append(titleSpan);

  const badges = document.createElement('span');
  badges.className = 'verify-badges';

  const modeChip = document.createElement('span');
  modeChip.className = `badge-mode${
    certMode === 'chaos' ? ' is-chaos' : certMode === 'fiendish' ? ' is-fiendish' : ''
  }`;
  modeChip.textContent = getModeLabel(certMode).toUpperCase();
  badges.append(modeChip);

  if (p.tag) {
    const chip = document.createElement('span');
    chip.className = 'verify-tag-chip';
    chip.textContent = p.tag;
    badges.append(chip);
  }
  banner.append(badges);

  const grid = document.createElement('dl');
  grid.className = 'verify-grid';
  const stats = isGateMode(certMode)
    ? [
        ['Gates', Number(p.sc || 0).toLocaleString()],
        ['Flips', Number(p.fl || 0).toLocaleString()],
        ['Distance', `${Number(p.d || 0)}m`],
        ['Peak Tap', `×${Number(p.mc || 0)}`],
      ]
    : [
        ['Score', Number(p.sc || 0).toLocaleString()],
        ['Distance', `${Number(p.d || 0)}m`],
        ['Max Chain', `×${Number(p.mc || 0)}`],
        ['Flips', Number(p.fl || 0).toLocaleString()],
      ];
  for (const [label, value] of stats) {
    const item = document.createElement('div');
    item.className = 'verify-stat';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    item.append(dt, dd);
    grid.append(item);
  }

  const meta = document.createElement('p');
  meta.className = 'verify-meta';
  meta.textContent =
    `Issued: ${formatTimestamp(p.ts)} · Key ID: ${res.kid || p.kid || 'unknown'} · ${
      res.method || 'Ed25519'
    }`;

  verifyResult.append(banner, grid, meta);
}

async function runVerification(tokenText) {
  const seq = ++verifySeq;
  const res = await verifyScoreCertificate(tokenText);
  if (seq !== verifySeq) return;
  renderVerifyResult(res);
}

function getModalFocusableElements() {
  const candidates = modalVerify.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  return Array.from(candidates).filter(
    (el) => !el.hidden && !el.closest('[hidden]') && el.offsetParent !== null
  );
}

function openVerifyModal(prefillToken = '') {
  if (modalVerify.hidden) {
    lastFocusedBeforeModal =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  if (game.state === 'playing') {
    game.togglePause();
  }
  modalVerify.hidden = false;
  if (shell) {
    shell.inert = true;
  }
  syncMyBestCertButton();

  if (prefillToken) {
    verifyInput.value = prefillToken;
    runVerification(prefillToken);
    btnCloseVerify.focus();
  } else {
    verifyInput.focus();
  }
}

function closeVerifyModal() {
  modalVerify.hidden = true;
  if (shell) {
    shell.inert = false;
  }
  if (window.location.hash.startsWith('#verify=')) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  if (lastFocusedBeforeModal && lastFocusedBeforeModal.isConnected) {
    lastFocusedBeforeModal.focus();
  }
  lastFocusedBeforeModal = null;
}

function isVerifyModalOpen() {
  return !modalVerify.hidden;
}

function resizeCanvas() {
  const rect = stageWrap.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
}

let lastDisplayedScore = -1;
let lastDisplayedBest = -1;
let lastDisplayedAux = '';

function selectMode(nextMode) {
  const clean = normalizeMode(nextMode);
  if (clean === activeMode && game.state === 'ready') return;
  activeMode = clean;
  saveMode(activeMode);
  lastDisplayedScore = -1;
  lastDisplayedBest = -1;
  lastDisplayedAux = '';
  syncModeUI(activeMode);
  const modeBest = loadHighScore(activeMode);
  game.setMode(activeMode, modeBest);
}

const game = new FlippyTableGame(canvas, {
  audio,
  initialMode: activeMode,
  initialHighScore: loadHighScore(activeMode),
  getNextChallenge: consumePrefetchedChallenge,
  onHudUpdate({ mode, score, highScore, chain, flipsCount }) {
    if (score !== lastDisplayedScore) {
      lastDisplayedScore = score;
      hudScore.textContent = score.toLocaleString();
    }
    if (highScore !== lastDisplayedBest) {
      lastDisplayedBest = highScore;
      hudBest.textContent = highScore.toLocaleString();
      syncClearBestButton(highScore);
    }
    const auxText = isGateMode(mode) ? String(flipsCount || 0) : `×${chain}`;
    if (auxText !== lastDisplayedAux) {
      lastDisplayedAux = auxText;
      hudChain.textContent = auxText;
      hudChainPill.classList.toggle('is-warm', mode === 'chaos' && chain >= 3 && chain < 6);
      hudChainPill.classList.toggle('is-hot', mode === 'chaos' && chain >= 6);
    }
  },
  onStateChange(state, summary) {
    overlayReady.hidden = state !== 'ready';
    overlayPaused.hidden = state !== 'paused';
    overlayGameover.hidden = state !== 'gameover';

    const isPaused = state === 'paused';
    btnPause.disabled = state !== 'playing' && !isPaused;
    btnPause.classList.toggle('is-paused', isPaused);
    btnPause.setAttribute('aria-pressed', String(isPaused));
    btnPause.setAttribute('aria-label', isPaused ? 'Resume game' : 'Pause game');
    btnPause.title = isPaused ? 'Resume (P)' : 'Pause (P)';

    if (state === 'gameover') {
      if (summary.highScore > 0) {
        saveHighScore(activeMode, summary.highScore);
      }
      summaryScore.textContent = summary.score.toLocaleString();
      summaryBest.textContent = summary.highScore.toLocaleString();
      summaryChain.textContent = isGateMode(activeMode)
        ? summary.flipsCount.toLocaleString()
        : `×${summary.maxChain}`;
      summaryDistance.textContent = `${summary.distance}m`;
      badgeNewBest.hidden = !summary.isNewBest;
      syncClearBestButton(summary.highScore);
      resetCertPanel(summary);
      if (signingAvailable && !prefetchedChallenge) {
        prefetchNextChallenge();
      }
    }
  },
});

syncModeUI(activeMode);
syncMuteButton();
syncClearBestButton(loadHighScore(activeMode));
resizeCanvas();
game.startLoop();

async function initFooterVersion() {
  if (!footerVersion || !footerShaLink) return;
  try {
    const res = await fetch('/version.json', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (!data?.short) return;
    footerShaLink.textContent = data.short;
    if (typeof data.sha === 'string' && /^[0-9a-f]{7,40}$/i.test(data.sha)) {
      footerShaLink.href = `https://github.com/twilde/flippy-table/commit/${data.sha}`;
      footerShaLink.title = `Deployed commit ${data.short}`;
    } else {
      footerShaLink.href = 'https://github.com/twilde/flippy-table';
      footerShaLink.title = 'Local development build';
    }
    footerVersion.hidden = false;
  } catch {
    // Keep version badge hidden if unavailable.
  }
}

initFooterVersion();
initCryptoCapability().then(() => {
  checkHashForCertificate();
});

function checkHashForCertificate() {
  if (!window.location.hash) return;
  const extracted = extractTokenString(window.location.hash);
  if (extracted && extracted.startsWith('FT1.')) {
    openVerifyModal(extracted);
  }
}

window.addEventListener('hashchange', checkHashForCertificate);
window.addEventListener('resize', resizeCanvas);
window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 80));
if (window.ResizeObserver) {
  new ResizeObserver(resizeCanvas).observe(stageWrap);
}

// Mode switcher buttons (topbar + start card)
for (const btn of modeButtons) {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectMode(btn.dataset.modeSelect);
    // Pointer clicks shouldn't trap Space/Enter on the mode button when starting a run
    if (e.detail > 0) {
      btn.blur();
    }
  });
}

btnSwitchModeGameover.addEventListener('click', (e) => {
  e.stopPropagation();
  selectMode(MODE_META[activeMode].nextMode);
  if (e.detail > 0) {
    btnSwitchModeGameover.blur();
  }
});

// Game overlay buttons
btnStart.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.ensureContext();
  btnStart.blur();
  game.beginRun(false);
});

btnRetry.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.ensureContext();
  btnRetry.blur();
  game.restart(false);
});

btnResume.addEventListener('click', (e) => {
  e.stopPropagation();
  btnResume.blur();
  game.togglePause();
});

btnRestartPaused.addEventListener('click', (e) => {
  e.stopPropagation();
  btnRestartPaused.blur();
  game.restart(false);
});

btnPause.addEventListener('click', (e) => {
  if (e.detail > 0) {
    btnPause.blur();
  }
  game.togglePause();
});

btnMute.addEventListener('click', (e) => {
  const next = !audio.isMuted();
  audio.setMuted(next);
  saveMuted(next);
  syncMuteButton();
  if (e.detail > 0) {
    btnMute.blur();
  }
});

btnClearBest.addEventListener('click', (e) => {
  clearHighScore(activeMode);
  game.setHighScore(0);
  summaryBest.textContent = '0';
  badgeNewBest.hidden = true;
  syncMyBestCertButton();
  if (e.detail > 0) {
    btnClearBest.blur();
  }
});

// Signing flow on Game Over
inputTag.addEventListener('input', () => {
  const cleaned = inputTag.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 8);
  if (inputTag.value !== cleaned) {
    inputTag.value = cleaned;
  }
  saveTag(cleaned);
});

btnSignScore.addEventListener('click', async (e) => {
  e.stopPropagation();
  const bundle = game.getReplayBundle();
  if (!bundle) {
    setCertStatus('No verifiable replay available for this run.', 'is-err');
    return;
  }

  const seq = ++signSeq;
  const expectedToken = bundle.runToken;
  const expectedMode = bundle.mode;

  btnSignScore.disabled = true;
  btnSignScore.textContent = 'Replaying & signing…';
  setCertStatus('Running deterministic physics replay on Worker…');

  const tag = inputTag.value.trim();
  saveTag(tag);

  const result = await signRunReplay({
    ...bundle,
    tag,
  });

  if (
    seq !== signSeq ||
    game.state !== 'gameover' ||
    game.getReplayBundle()?.runToken !== expectedToken
  ) {
    return;
  }

  if (!result.ok) {
    btnSignScore.disabled = false;
    btnSignScore.textContent = 'Sign Score (Ed25519)';
    setCertStatus(result.error || 'Could not sign score.', 'is-err');
    return;
  }

  latestSignedToken = result.token;
  certTokenOutput.value = result.token;
  certFormRow.hidden = true;
  certSigned.hidden = false;

  const currentBest = expectedMode === activeMode ? game.highScore : loadHighScore(expectedMode);
  if (result.payload.sc >= currentBest) {
    saveBestCertificate(expectedMode, result.token);
    syncMyBestCertButton();
  }

  setCertStatus(
    result.dev
      ? `✓ Replay verified · Signed with local dev key (kid ${result.kid})`
      : `✓ Replay verified · Ed25519 signed (kid ${result.kid})`,
    result.dev ? 'is-warn' : 'is-ok'
  );
});

btnCopyToken.addEventListener('click', (e) => {
  e.stopPropagation();
  if (latestSignedToken) {
    copyText(latestSignedToken, btnCopyToken, 'Copied!');
  }
});

btnCopyLink.addEventListener('click', (e) => {
  e.stopPropagation();
  if (latestSignedToken) {
    copyText(buildShareUrl(latestSignedToken), btnCopyLink, 'Link Copied!');
  }
});

btnInspectCert.addEventListener('click', (e) => {
  e.stopPropagation();
  if (latestSignedToken) {
    openVerifyModal(latestSignedToken);
  }
});

// Verify modal events
btnOpenVerify.addEventListener('click', () => {
  openVerifyModal('');
});

btnCloseVerify.addEventListener('click', () => {
  closeVerifyModal();
});

modalVerify.addEventListener('click', (e) => {
  if (e.target === modalVerify) {
    closeVerifyModal();
  }
});

btnRunVerify.addEventListener('click', () => {
  runVerification(verifyInput.value);
});

btnLoadMyCert.addEventListener('click', () => {
  const saved = getAvailableSavedCert();
  if (saved) {
    verifyInput.value = saved;
    runVerification(saved);
  }
});

btnTestTamper.addEventListener('click', () => {
  if (!lastVerifiedToken) return;
  const tampered = tamperTokenPayload(lastVerifiedToken);
  verifyInput.value = tampered;
  runVerification(tampered);
});

verifyInput.addEventListener('paste', () => {
  setTimeout(() => {
    if (verifyInput.value.trim()) {
      runVerification(verifyInput.value);
    }
  }, 20);
});

// Pointer / Touch input directly on the stage
let activePointerId = null;

stageWrap.addEventListener('pointerdown', (e) => {
  if (isVerifyModalOpen()) return;
  if (game.state !== 'playing' && e.target.closest('.overlay .card')) return;
  if (e.target.closest('button, a, input, textarea, .cert-box')) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;

  e.preventDefault();
  audio.ensureContext();
  activePointerId = e.pointerId;
  stageWrap.setPointerCapture?.(e.pointerId);
  game.pressFlip();
});

function handlePointerEnd(e) {
  if (activePointerId !== null && e.pointerId === activePointerId) {
    activePointerId = null;
    game.releaseFlip();
  }
}

stageWrap.addEventListener('pointerup', handlePointerEnd);
stageWrap.addEventListener('pointercancel', handlePointerEnd);

// Keyboard input
const FLIP_KEYS = new Set(['Space', 'ArrowUp', 'KeyW']);
let flipKeyDown = false;

function isTypingInField(target) {
  return Boolean(target && target.closest('input, textarea, [contenteditable="true"]'));
}

window.addEventListener('keydown', (e) => {
  if (isVerifyModalOpen()) {
    if (e.code === 'Escape') {
      e.preventDefault();
      closeVerifyModal();
      return;
    }
    if (e.key === 'Tab') {
      const focusable = getModalFocusableElements();
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !modalVerify.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !modalVerify.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }
    return;
  }

  if (isTypingInField(e.target)) {
    if (e.code === 'Enter' && e.target === inputTag && !btnSignScore.disabled) {
      e.preventDefault();
      btnSignScore.click();
    }
    return;
  }

  if (FLIP_KEYS.has(e.code)) {
    const interactive = e.target.closest('button, a, summary');
    const isAlreadyActiveModeBtn = Boolean(
      interactive && interactive.matches('[data-mode-select].is-active')
    );
    // ArrowUp / W never activate HTML buttons; Space should launch when playing,
    // when nothing interactive is focused, or when pressing Space on the already-selected mode.
    if (game.state === 'playing' || e.code !== 'Space' || !interactive || isAlreadyActiveModeBtn) {
      if (isAlreadyActiveModeBtn) {
        interactive.blur();
      }
      e.preventDefault();
      if (!flipKeyDown) {
        flipKeyDown = true;
        game.pressFlip();
      }
    }
    return;
  }

  if (e.code === 'Enter' && (game.state === 'ready' || game.state === 'gameover')) {
    const interactive = e.target.closest('button, a, summary');
    const isAlreadyActiveModeBtn = Boolean(
      interactive && interactive.matches('[data-mode-select].is-active')
    );
    if (!interactive || isAlreadyActiveModeBtn) {
      if (isAlreadyActiveModeBtn) {
        interactive.blur();
      }
      e.preventDefault();
      game.pressFlip();
      game.releaseFlip();
      return;
    }
  }

  if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) {
    if (game.state === 'playing' || game.state === 'paused') {
      e.preventDefault();
      game.togglePause();
    }
    return;
  }

  if (e.code === 'KeyM' && !e.repeat) {
    const next = !audio.isMuted();
    audio.setMuted(next);
    saveMuted(next);
    syncMuteButton();
  }
});

window.addEventListener('keyup', (e) => {
  if (FLIP_KEYS.has(e.code)) {
    flipKeyDown = false;
    game.releaseFlip();
  }
});

window.addEventListener('blur', () => {
  flipKeyDown = false;
  activePointerId = null;
  game.releaseFlip();
  if (game.state === 'playing') {
    game.togglePause();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    flipKeyDown = false;
    activePointerId = null;
    game.releaseFlip();
    if (game.state === 'playing') {
      game.togglePause();
    }
  }
});
