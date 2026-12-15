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
const freshTokenForChaos = await mintAgedRunToken(chaosSeed, 0);
if (chaosSummary.ticks > 260) {
  const tooFastRes = await callWorker('/api/score/sign', 'POST', {
    mode: 'chaos',
    runToken: freshTokenForChaos,
    inputLog: chaosLog,
    endTick: chaosSummary.ticks,
  });
  assert.equal(tooFastRes.status, 400, 'Run faster than wall-clock time should be rejected');
}

// 6. Verify valid token & 1-byte tamper rejection
const verifyOk = await callWorker('/api/score/verify', 'POST', { token: classicSign.data.token });
assert.equal(verifyOk.data.valid, true);
assert.equal(verifyOk.data.payload.m, 'classic');

const parts = classicSign.data.token.split('.');
parts[1] = parts[1].slice(0, 5) + (parts[1][5] === 'A' ? 'B' : 'A') + parts[1].slice(6);
const verifyBad = await callWorker('/api/score/verify', 'POST', { token: parts.join('.') });
assert.equal(verifyBad.data.valid, false);

console.log('ALL DUAL-MODE CRYPTO & REPLAY TESTS PASSED:', {
  kid: pubRes.data.kid,
  classicGates: classicSummary.score,
  chaosScore: chaosSummary.score,
});
