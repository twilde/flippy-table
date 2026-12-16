// End-to-end unit test for deterministic replay + Ed25519 score signing & tamper detection
// across BOTH game modes ("classic" and "chaos").

import assert from 'node:assert/strict';
import { FlippySim, replayRun } from '../public/js/sim.js';
import { verifyScoreCertificate } from '../public/js/verify.js';
import { RUN_PREFIX, RUN_DOMAIN, loadSigningKeys, signToken } from '../worker/crypto.js';
import worker from '../worker/index.js';

const testSeedKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const env = { SCORE_SIGNING_KEY: testSeedKey };
const keys = await loadSigningKeys(env);

async function callWorker(path, method = 'GET', body = null, customEnv = env) {
  const req = new Request(`https://flippy.example${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, customEnv);
  return { status: res.status, headers: res.headers, data: await res.json() };
}

// Helper to mint a backdated valid run token so fast CI tests do not have to sleep real-time.
async function mintAgedRunToken(seed, ageSeconds = 60, customKeys = keys) {
  const nowSec = Math.floor(Date.now() / 1000);
  const iat = nowSec - ageSeconds;
  const payload = { v: 1, s: seed >>> 0, iat, exp: iat + 3600 };
  return signToken(customKeys.privateKey, RUN_PREFIX, RUN_DOMAIN, payload);
}

// 1. Public key endpoint
const pubRes = await callWorker('/api/public-key');
assert.equal(pubRes.status, 200);
assert.equal(pubRes.data.alg, 'Ed25519');
assert.equal(pubRes.data.dev, false);
assert.equal(pubRes.data.kid.length, 8);

// 2. Verify /api/run/start issues a valid FTR1 challenge
const startRes = await callWorker('/api/run/start', 'POST');
assert.equal(startRes.status, 200);
assert.ok(startRes.data.runToken.startsWith('FTR1.'));
assert.ok(Number.isInteger(startRes.data.seed));

// 3. Test CLASSIC FLIP mode: guide table cleanly through at least 1 gate, then crash into floor
const classicSeed = 0x51a9c0de;
const classicToken = await mintAgedRunToken(classicSeed, 30);
const classicSim = new FlippySim(classicSeed, null, 'classic');
const classicLog = [];
for (let tick = 0; tick < 300 && !classicSim.crashed; tick++) {
  if (tick === 0) {
    classicLog.push([0, 1], [0, 0]);
    classicSim.applyInput(1);
    classicSim.applyInput(0);
  } else if (classicSim.gatesCleared < 2) {
    const upcoming = classicSim.obstacles.find((g) => g.x + g.w > classicSim.table.x - 10);
    const targetY = upcoming ? (upcoming.gapTop + upcoming.gapBottom) / 2 + 12 : 255;
    if (classicSim.table.y > targetY && classicSim.table.vy > -40) {
      classicLog.push([tick, 1], [tick, 0]);
      classicSim.applyInput(1);
      classicSim.applyInput(0);
    }
  }
  classicSim.step();
}
while (!classicSim.crashed && classicSim.ticks < 500) {
  classicSim.step();
}
assert.ok(classicSim.crashed, 'Classic run should end in collision');
assert.ok(classicSim.gatesCleared >= 1, `Expected >= 1 gate cleared, got ${classicSim.gatesCleared}`);
const classicSummary = classicSim.getSummary();

const classicLocalReplay = replayRun(classicSeed, classicLog, classicSummary.ticks, 'classic');
assert.equal(classicLocalReplay.ok, true);
assert.deepEqual(classicLocalReplay.summary, classicSummary);

const classicSign = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: classicToken,
  inputLog: classicLog,
  endTick: classicSummary.ticks,
  tag: 'ace',
});
assert.equal(classicSign.status, 200, `Classic sign failed: ${JSON.stringify(classicSign.data)}`);
assert.equal(classicSign.data.payload.m, 'classic');
assert.equal(classicSign.data.payload.sc, classicSummary.score);
assert.equal(classicSign.data.payload.tag, 'ACE');

// Cross-mode replay attack check: submitting a classic input log as "chaos" must fail!
const crossModeRes = await callWorker('/api/score/sign', 'POST', {
  mode: 'chaos',
  runToken: classicToken,
  inputLog: classicLog,
  endTick: classicSummary.ticks,
});
assert.equal(crossModeRes.status, 400, 'Cross-mode replay should fail collision tick check');

// 4. Test OFFICE CHAOS mode
const chaosSeed = 0x1337beef;
const chaosToken = await mintAgedRunToken(chaosSeed, 60);
const chaosSim = new FlippySim(chaosSeed, null, 'chaos');
const chaosLog = [];
for (let tick = 0; tick < 1200 && !chaosSim.crashed; tick++) {
  if (tick === 0) {
    chaosLog.push([0, 1], [0, 0]);
    chaosSim.applyInput(1);
    chaosSim.applyInput(0);
  }
  chaosSim.step();
}
assert.ok(chaosSim.crashed, 'Chaos run should end in collision');
const chaosSummary = chaosSim.getSummary();

const chaosSign = await callWorker('/api/score/sign', 'POST', {
  mode: 'chaos',
  runToken: chaosToken,
  inputLog: chaosLog,
  endTick: chaosSummary.ticks,
  tag: 'flip',
});
assert.equal(chaosSign.status, 200, `Chaos sign failed: ${JSON.stringify(chaosSign.data)}`);
assert.equal(chaosSign.data.payload.m, 'chaos');
assert.equal(chaosSign.data.payload.sc, chaosSummary.score);
assert.equal(chaosSign.data.payload.tag, 'FLIP');

// 5. Verify wall-clock anti-fast-forward rejection (6+ second run on a 0s-old token must fail)
const longClassicSim = new FlippySim(classicSeed, null, 'classic');
const longClassicLog = [];
for (let tick = 0; tick < 800 && !longClassicSim.crashed; tick++) {
  if (tick === 0) {
    longClassicLog.push([0, 1], [0, 0]);
    longClassicSim.applyInput(1);
    longClassicSim.applyInput(0);
  } else if (longClassicSim.gatesCleared < 4) {
    const upcoming = longClassicSim.obstacles.find((g) => g.x + g.w > longClassicSim.table.x - 10);
    const targetY = upcoming ? (upcoming.gapTop + upcoming.gapBottom) / 2 + 12 : 255;
    if (longClassicSim.table.y > targetY && longClassicSim.table.vy > -40) {
      longClassicLog.push([tick, 1], [tick, 0]);
      longClassicSim.applyInput(1);
      longClassicSim.applyInput(0);
    }
  }
  longClassicSim.step();
}
assert.ok(longClassicSim.crashed, 'Long classic run should end in collision');
const longClassicSummary = longClassicSim.getSummary();
assert.ok(longClassicSummary.ticks > 300, `Expected > 300 ticks for fast-forward test, got ${longClassicSummary.ticks}`);

const freshTokenForClassic = await mintAgedRunToken(classicSeed, 0);
const tooFastRes = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: freshTokenForClassic,
  inputLog: longClassicLog,
  endTick: longClassicSummary.ticks,
});
assert.equal(tooFastRes.status, 400, 'Run faster than wall-clock time should be rejected');

// 6. Verify valid token & 1-byte tamper rejection
const verifyOk = await callWorker('/api/score/verify', 'POST', { token: classicSign.data.token });
assert.equal(verifyOk.data.valid, true);
assert.equal(verifyOk.data.payload.m, 'classic');

const parts = classicSign.data.token.split('.');
parts[1] = parts[1].slice(0, 5) + (parts[1][5] === 'A' ? 'B' : 'A') + parts[1].slice(6);
const verifyBad = await callWorker('/api/score/verify', 'POST', { token: parts.join('.') });
assert.equal(verifyBad.data.valid, false);

// 7. Enforce Content-Type: application/json (415) on JSON POST endpoints
for (const path of ['/api/score/sign', '/api/score/verify']) {
  const plainReq = new Request(`https://flippy.example${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ token: classicSign.data.token }),
  });
  const plainRes = await worker.fetch(plainReq, env);
  assert.equal(plainRes.status, 415, `${path} should reject text/plain with 415`);

  const noTypeReq = new Request(`https://flippy.example${path}`, {
    method: 'POST',
    body: new Uint8Array([123, 125]),
  });
  const noTypeRes = await worker.fetch(noTypeReq, env);
  assert.equal(noTypeRes.status, 415, `${path} should reject missing Content-Type with 415`);
}

// 8. Enforce streaming raw-byte body limit (413) without Content-Length, including multi-byte UTF-8
async function callStreamedWorker(path, chunks) {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  const req = new Request(`https://flippy.example${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: stream,
    duplex: 'half',
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

const enc = new TextEncoder();
const oversizedAsciiRes = await callStreamedWorker('/api/score/sign', [
  enc.encode('{"tag":"'),
  new Uint8Array(270000).fill(0x41),
  enc.encode('"}'),
]);
assert.equal(oversizedAsciiRes.status, 413, 'Streamed oversized ASCII body without Content-Length must return 413');

// 100,000 '€' chars => 100,000 UTF-16 code units (< 262,144) but 300,000 UTF-8 bytes (> 262,144)
const utf8Payload = enc.encode(JSON.stringify({ token: '€'.repeat(100000) }));
assert.ok(utf8Payload.byteLength > 262144);
const oversizedUtf8Res = await callStreamedWorker('/api/score/verify', [
  utf8Payload.subarray(0, 150000),
  utf8Payload.subarray(150000),
]);
assert.equal(oversizedUtf8Res.status, 413, 'Streamed oversized multi-byte UTF-8 body must return 413');

// 9. Reject malformed field types & non-object JSON payloads with 400
const invalidSignPayloads = [
  [],
  'string-body',
  { mode: 123, runToken: classicToken, inputLog: classicLog, endTick: classicSummary.ticks },
  { mode: { bad: true }, runToken: classicToken, inputLog: classicLog, endTick: classicSummary.ticks },
  { mode: 'classic', runToken: 12345, inputLog: classicLog, endTick: classicSummary.ticks },
  { mode: 'classic', runToken: '', inputLog: classicLog, endTick: classicSummary.ticks },
  { mode: 'classic', runToken: classicToken, inputLog: classicLog, endTick: '10' },
  { mode: 'classic', runToken: classicToken, inputLog: classicLog, endTick: 0 },
  { mode: 'classic', runToken: classicToken, inputLog: classicLog, endTick: 108001 },
  { mode: 'classic', runToken: classicToken, inputLog: 'not-an-array', endTick: classicSummary.ticks },
  { mode: 'classic', runToken: classicToken, inputLog: [], endTick: classicSummary.ticks },
];
for (const badBody of invalidSignPayloads) {
  const badRes = await callWorker('/api/score/sign', 'POST', badBody);
  assert.equal(badRes.status, 400, `Expected 400 for malformed sign body: ${JSON.stringify(badBody)}`);
}
for (const badVerifyBody of [[], 'string-body', 42]) {
  const badRes = await callWorker('/api/score/verify', 'POST', badVerifyBody);
  assert.equal(badRes.status, 400, `Expected 400 for non-object verify body: ${JSON.stringify(badVerifyBody)}`);
}

// 10. Reject same-tick action === 1 spam and enforce Chaos 4-tick flip cooldown
for (const spamLog of [
  [
    [0, 1],
    [0, 1],
    ...chaosLog.slice(2),
  ],
  [
    [0, 1],
    [0, 0],
    [0, 1],
    ...chaosLog.slice(2),
  ],
]) {
  const replaySpam = replayRun(chaosSeed, spamLog, chaosSummary.ticks, 'chaos');
  assert.equal(replaySpam.ok, false, 'replayRun must reject same-tick action === 1 spam');

  const signSpam = await callWorker('/api/score/sign', 'POST', {
    mode: 'chaos',
    runToken: chaosToken,
    inputLog: spamLog,
    endTick: chaosSummary.ticks,
  });
  assert.equal(signSpam.status, 400, '/api/score/sign must reject same-tick action === 1 spam');
}

const singleFlipSim = new FlippySim(chaosSeed, null, 'chaos');
singleFlipSim.applyInput(1);
singleFlipSim.applyInput(0);
for (let t = 0; t < 3; t++) singleFlipSim.step();

const rapidTapSim = new FlippySim(chaosSeed, null, 'chaos');
for (let t = 0; t < 3; t++) {
  rapidTapSim.applyInput(1);
  rapidTapSim.applyInput(0);
  rapidTapSim.step();
}
assert.equal(rapidTapSim.flipsCount, 1, 'Chaos 4-tick cooldown must suppress rapid sub-cooldown taps');
assert.equal(rapidTapSim.score, singleFlipSim.score, 'Suppressed sub-cooldown taps must not inflate Chaos score');

const holdThenTapSim = new FlippySim(chaosSeed, null, 'chaos');
holdThenTapSim.applyInput(1);
while (!holdThenTapSim.crashed && holdThenTapSim.flipsCount < 2 && holdThenTapSim.ticks < 30) {
  holdThenTapSim.step();
}
assert.equal(holdThenTapSim.flipsCount, 2, 'Chaos hold auto-repeat should trigger a second flip within 30 ticks');
holdThenTapSim.applyInput(0);
for (let offset = 0; offset < 4; offset++) {
  holdThenTapSim.applyInput(1);
  holdThenTapSim.applyInput(0);
  holdThenTapSim.step();
}
assert.equal(holdThenTapSim.flipsCount, 2, 'Manual tap within 4 ticks of hold auto-repeat must be suppressed');
holdThenTapSim.applyInput(1);
holdThenTapSim.applyInput(0);
assert.equal(holdThenTapSim.flipsCount, 3, 'Manual tap after 4-tick cooldown should be allowed');

// 11. Test FIENDISHLY HARD mode: tighter moving gates, lethal ceiling, replay & Ed25519 signing
const fiendishSeed = 0xf1e4d154;
const fiendishToken = await mintAgedRunToken(fiendishSeed, 60);
const fiendishSim = new FlippySim(fiendishSeed, null, 'fiendish');
const fiendishLog = [];
let sawMovingGate = false;
for (let tick = 0; tick < 900 && !fiendishSim.crashed; tick++) {
  if (tick === 0) {
    fiendishLog.push([0, 1], [0, 0]);
    fiendishSim.applyInput(1);
    fiendishSim.applyInput(0);
  } else if (fiendishSim.gatesCleared < 5) {
    const upcoming = fiendishSim.obstacles.find((g) => g.x + g.w > fiendishSim.table.x - 10);
    if (fiendishSim.obstacles.some((g) => g.moveVy !== 0)) {
      sawMovingGate = true;
    }
    const targetY = upcoming ? (upcoming.gapTop + upcoming.gapBottom) / 2 + 8 : 255;
    if (fiendishSim.table.y > targetY && fiendishSim.table.vy > -35) {
      fiendishLog.push([tick, 1], [tick, 0]);
      fiendishSim.applyInput(1);
      fiendishSim.applyInput(0);
    }
  }
  fiendishSim.step();
}
while (!fiendishSim.crashed && fiendishSim.ticks < 1100) {
  fiendishSim.step();
}
assert.ok(fiendishSim.crashed, 'Fiendish run should end in collision');
assert.ok(fiendishSim.gatesCleared >= 1, `Expected >= 1 Fiendish gate cleared, got ${fiendishSim.gatesCleared}`);
assert.ok(sawMovingGate, 'Fiendish mode should spawn at least one moving column gate');
const fiendishSummary = fiendishSim.getSummary();

const fiendishReplay = replayRun(fiendishSeed, fiendishLog, fiendishSummary.ticks, 'fiendish');
assert.equal(fiendishReplay.ok, true);
assert.deepEqual(fiendishReplay.summary, fiendishSummary);

const fiendishSign = await callWorker('/api/score/sign', 'POST', {
  mode: 'fiendish',
  runToken: fiendishToken,
  inputLog: fiendishLog,
  endTick: fiendishSummary.ticks,
  tag: 'doom',
});
assert.equal(fiendishSign.status, 200, `Fiendish sign failed: ${JSON.stringify(fiendishSign.data)}`);
assert.equal(fiendishSign.data.payload.m, 'fiendish');
assert.equal(fiendishSign.data.payload.sc, fiendishSummary.score);

// Cross-mode check: Fiendish replay cannot be signed as Classic!
const fiendishAsClassic = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: fiendishToken,
  inputLog: fiendishLog,
  endTick: fiendishSummary.ticks,
});
assert.equal(fiendishAsClassic.status, 400, 'Fiendish replay must not verify as Classic');

// Verify ceiling is lethal in Fiendish mode
const ceilCrashSim = new FlippySim(fiendishSeed, null, 'fiendish');
for (let tick = 0; tick < 60 && !ceilCrashSim.crashed; tick++) {
  if (tick % 6 === 0) {
    ceilCrashSim.applyInput(1);
    ceilCrashSim.applyInput(0);
  }
  ceilCrashSim.step();
}
assert.ok(ceilCrashSim.crashed, 'Hitting the ceiling must crash in Fiendishly Hard mode');

// Verify collectible safety cone atop Office Chaos filing cabinets awards bonus cleanly
const coneSim = new FlippySim(chaosSeed, null, 'chaos');
coneSim.applyInput(1);
coneSim.applyInput(0);
coneSim.table.x = 216;
coneSim.table.y = 355;
coneSim.table.vy = 0;
coneSim.table.chain = 3;
coneSim.obstacles = [
  {
    type: 'cabinet',
    x: 196,
    y: 382,
    w: 50,
    h: 90,
    hasCone: true,
    coneCollected: false,
    nearMissed: false,
  },
];
const scoreBeforeCone = coneSim.score;
coneSim.step();
assert.equal(coneSim.crashed, false, 'Skimming over a cone cabinet should not crash');
assert.equal(coneSim.cones, 1, 'Skimming over a cone cabinet should collect the cone');
assert.equal(coneSim.obstacles[0].coneCollected, true, 'Cabinet cone should be marked collected');
assert.ok(coneSim.score - scoreBeforeCone >= 310, 'Cone bonus should be 250 + chain * 20 (310 at chain 3)');

// 12. Security headers, Cache-Control, and 405 method enforcement
assert.equal(pubRes.headers.get('cache-control'), 'public, max-age=300');
for (const res of [pubRes, startRes, classicSign, verifyOk]) {
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
}
for (const res of [startRes, classicSign, verifyOk]) {
  assert.equal(res.headers.get('cache-control'), 'no-store');
}
for (const [path, badMethod] of [
  ['/api/public-key', 'POST'],
  ['/api/run/start', 'GET'],
  ['/api/score/sign', 'GET'],
  ['/api/score/verify', 'GET'],
]) {
  const methodRes = await callWorker(path, badMethod);
  assert.equal(methodRes.status, 405, `${badMethod} ${path} should return 405`);
}

// 13. Cross-domain rejection, non-reflecting prefix error, URL extraction, sig tampering, expired/future tokens
const ftrAsCert = await callWorker('/api/score/verify', 'POST', { token: classicToken });
assert.equal(ftrAsCert.status, 200);
assert.equal(ftrAsCert.data.valid, false, 'FTR1 run token must not verify as FT1 score certificate');

const certAsRun = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: classicSign.data.token,
  inputLog: classicLog,
  endTick: classicSummary.ticks,
});
assert.equal(certAsRun.status, 400, 'FT1 score certificate must not verify as FTR1 run token');

const longBadPrefixRes = await callWorker('/api/score/verify', 'POST', {
  token: `${'X'.repeat(500)}.abc.def`,
});
assert.equal(longBadPrefixRes.data.valid, false);
assert.equal(longBadPrefixRes.data.error.includes('XXXX'), false, 'Error must not reflect user token prefix');

for (const shareUrl of [
  `https://tableflip.meme/#verify=${encodeURIComponent(classicSign.data.token)}`,
  `https://tableflip.meme/#verify=${classicSign.data.token.replaceAll('.', '%2E')}`,
]) {
  const urlVerify = await callWorker('/api/score/verify', 'POST', { token: shareUrl });
  assert.equal(urlVerify.data.valid, true, `Share URL should verify: ${shareUrl}`);
}

const sigTamperParts = classicSign.data.token.split('.');
sigTamperParts[2] =
  sigTamperParts[2].slice(0, 10) +
  (sigTamperParts[2][10] === 'A' ? 'B' : 'A') +
  sigTamperParts[2].slice(11);
const verifySigBad = await callWorker('/api/score/verify', 'POST', { token: sigTamperParts.join('.') });
assert.equal(verifySigBad.data.valid, false, '1-byte signature tamper must fail verification');

const nowSecForTtl = Math.floor(Date.now() / 1000);
const expiredToken = await signToken(keys.privateKey, RUN_PREFIX, RUN_DOMAIN, {
  v: 1,
  s: classicSeed,
  iat: nowSecForTtl - 4000,
  exp: nowSecForTtl - 10,
});
const expiredRes = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: expiredToken,
  inputLog: classicLog,
  endTick: classicSummary.ticks,
});
assert.equal(expiredRes.status, 400, 'Expired runToken must be rejected');

const futureToken = await signToken(keys.privateKey, RUN_PREFIX, RUN_DOMAIN, {
  v: 1,
  s: classicSeed,
  iat: nowSecForTtl + 10,
  exp: nowSecForTtl + 3610,
});
const futureRes = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: futureToken,
  inputLog: classicLog,
  endTick: classicSummary.ticks,
});
assert.equal(futureRes.status, 400, 'Future-dated runToken must be rejected');

// 14. Tag sanitization and zero-score classic rejection
const sanitizedTagSign = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: classicToken,
  inputLog: classicLog,
  endTick: classicSummary.ticks,
  tag: '  ab!@#_12-9999  ',
});
assert.equal(sanitizedTagSign.status, 200);
assert.equal(sanitizedTagSign.data.payload.tag, 'AB_12-99');

const zeroSim = new FlippySim(classicSeed, null, 'classic');
const zeroLog = [[0, 1], [0, 0]];
zeroSim.applyInput(1);
zeroSim.applyInput(0);
while (!zeroSim.crashed && zeroSim.ticks < 300) {
  zeroSim.step();
}
assert.ok(zeroSim.crashed && zeroSim.getSummary().score === 0);
const zeroSignRes = await callWorker('/api/score/sign', 'POST', {
  mode: 'classic',
  runToken: classicToken,
  inputLog: zeroLog,
  endTick: zeroSim.ticks,
});
assert.equal(zeroSignRes.status, 400, 'Zero-score classic run must be rejected');

// 15. Dev fallback key, JWK SCORE_SIGNING_KEY, and rejected loadSigningKeys recovery
const devEnv = {};
const devPubRes = await callWorker('/api/public-key', 'GET', null, devEnv);
assert.equal(devPubRes.status, 200);
assert.equal(devPubRes.data.dev, true);
const devKeys = await loadSigningKeys(devEnv);
const devRunToken = await mintAgedRunToken(classicSeed, 30, devKeys);
const devSignRes = await callWorker(
  '/api/score/sign',
  'POST',
  {
    mode: 'classic',
    runToken: devRunToken,
    inputLog: classicLog,
    endTick: classicSummary.ticks,
  },
  devEnv
);
assert.equal(devSignRes.status, 200);
assert.equal(devSignRes.data.dev, true);
assert.equal(devSignRes.data.payload.dev, 1);
const devVerifyRes = await callWorker('/api/score/verify', 'POST', { token: devSignRes.data.token }, devEnv);
assert.equal(devVerifyRes.data.valid, true);
assert.equal(devVerifyRes.data.dev, true);

const jwkKp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const jwkSecret = JSON.stringify(await crypto.subtle.exportKey('jwk', jwkKp.privateKey));
const jwkEnv = { SCORE_SIGNING_KEY: jwkSecret };
const jwkKeys = await loadSigningKeys(jwkEnv);
assert.equal(jwkKeys.dev, false);
const jwkRunToken = await mintAgedRunToken(classicSeed, 30, jwkKeys);
const jwkSignRes = await callWorker(
  '/api/score/sign',
  'POST',
  {
    mode: 'classic',
    runToken: jwkRunToken,
    inputLog: classicLog,
    endTick: classicSummary.ticks,
  },
  jwkEnv
);
assert.equal(jwkSignRes.status, 200);
assert.equal(jwkSignRes.data.dev, false);
assert.equal(jwkSignRes.data.payload.dev, undefined);
const jwkVerifyRes = await callWorker('/api/score/verify', 'POST', { token: jwkSignRes.data.token }, jwkEnv);
assert.equal(jwkVerifyRes.data.valid, true);
assert.equal(jwkVerifyRes.data.dev, false);

await assert.rejects(() => loadSigningKeys({ SCORE_SIGNING_KEY: '{bad' }));
await assert.rejects(() => loadSigningKeys({ SCORE_SIGNING_KEY: '{bad' }));
const recoveredKeys = await loadSigningKeys(env);
assert.equal(recoveredKeys.kid, keys.kid);

// 16. In-browser Web Crypto verification path in public/js/verify.js (including transient 500 recovery)
const prevWindow = globalThis.window;
const prevFetch = globalThis.fetch;
let failPublicKeyOnce = true;
globalThis.window = {
  crypto: globalThis.crypto,
  location: { origin: 'https://flippy.example', pathname: '/' },
};
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' && input.startsWith('/') ? `https://flippy.example${input}` : String(input);
  if (failPublicKeyOnce && url.endsWith('/api/public-key')) {
    failPublicKeyOnce = false;
    return new Response(JSON.stringify({ error: 'transient failure' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return worker.fetch(new Request(url, init), env);
};
try {
  const transientFail = await verifyScoreCertificate(classicSign.data.token);
  assert.equal(transientFail.valid, false, 'Transient /api/public-key 500 should fail verification');

  const browserOk = await verifyScoreCertificate(classicSign.data.token);
  assert.equal(browserOk.valid, true, 'verifyScoreCertificate must recover after transient 500');
  assert.equal(browserOk.method, 'Web Crypto Ed25519 (in-browser)');
  assert.equal(browserOk.payload.sc, classicSummary.score);

  const browserTampered = await verifyScoreCertificate(parts.join('.'));
  assert.equal(browserTampered.valid, false);
  assert.equal(browserTampered.method, 'Web Crypto Ed25519 (in-browser)');

  const browserBadPrefix = await verifyScoreCertificate(`${'X'.repeat(500)}.abc.def`);
  assert.equal(browserBadPrefix.valid, false);
  assert.equal(browserBadPrefix.error.includes('XXXX'), false);
} finally {
  if (prevWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = prevWindow;
  }
  globalThis.fetch = prevFetch;
}

console.log('ALL TRI-MODE CRYPTO & REPLAY TESTS PASSED:', {
  kid: pubRes.data.kid,
  classicGates: classicSummary.score,
  fiendishGates: fiendishSummary.score,
  chaosScore: chaosSummary.score,
});
