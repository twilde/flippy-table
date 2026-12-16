// End-to-end unit test for deterministic replay + Ed25519 score signing & tamper detection
// across BOTH game modes ("classic" and "chaos").

import assert from 'node:assert/strict';
import { FlippySim, replayRun } from '../public/js/sim.js';
import { RUN_PREFIX, RUN_DOMAIN, loadSigningKeys, signToken } from '../worker/crypto.js';
import worker from '../worker/index.js';

const testSeedKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const env = { SCORE_SIGNING_KEY: testSeedKey };
const keys = await loadSigningKeys(env);

async function callWorker(path, method = 'GET', body = null) {
  const req = new Request(`https://flippy.example${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, env);
  return { status: res.status, data: await res.json() };
}

// Helper to mint a backdated valid run token so fast CI tests do not have to sleep real-time.
async function mintAgedRunToken(seed, ageSeconds = 60) {
  const nowSec = Math.floor(Date.now() / 1000);
  const iat = nowSec - ageSeconds;
  const payload = { v: 1, s: seed >>> 0, iat, exp: iat + 3600 };
  return signToken(keys.privateKey, RUN_PREFIX, RUN_DOMAIN, payload);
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

console.log('ALL TRI-MODE CRYPTO & REPLAY TESTS PASSED:', {
  kid: pubRes.data.kid,
  classicGates: classicSummary.score,
  fiendishGates: fiendishSummary.score,
  chaosScore: chaosSummary.score,
});
