import { FlippySim, FIXED_DT, MAX_CHAIN, normalizeMode, isGateMode } from './sim.js';
import {
  WORLD_WIDTH,
  WORLD_HEIGHT,
  CEILING_Y,
  FLOOR_Y,
  getZoneInfo,
  drawBackground,
  drawFlipperMascot,
  drawTable,
  drawObstacle,
  drawCollectible,
  drawParticles,
  drawPopups,
  drawZoneBanner,
  drawAltitudeMeter,
} from './sprites.js';

const TABLE_FLOOR_Y = FLOOR_Y - 21;
const GRAVITY = 1560;

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function randomLocalSeed() {
  if (window.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
}

export class FlippyTableGame {
  constructor(
    canvas,
    { audio, onHudUpdate, onStateChange, getNextChallenge, initialMode = 'classic', initialHighScore = 0 }
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.audio = audio;
    this.onHudUpdate = onHudUpdate;
    this.onStateChange = onStateChange;
    this.getNextChallenge = getNextChallenge;

    this.mode = normalizeMode(initialMode);
    this.highScore = initialHighScore;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;

    this.state = 'ready'; // 'ready' | 'playing' | 'paused' | 'gameover'
    this.rafId = null;
    this.lastTimestamp = 0;
    this.time = 0;
    this.accumulator = 0;
    this.crashLockout = 0;

    this.runToken = null;
    this.inputLog = [];
    this.pendingInputs = [];
    this.lastSummary = null;

    this.resetWorld(randomLocalSeed(), null);
  }

  setMode(mode, modeHighScore = 0) {
    const next = normalizeMode(mode);
    this.mode = next;
    this.highScore = Math.max(0, Math.floor(modeHighScore));
    this.state = 'ready';
    this.resetWorld(randomLocalSeed(), null);
    this.onStateChange?.('ready', this.getSummary());
  }

  resetWorld(seed, runToken) {
    this.runToken = runToken || null;
    this.inputLog = [];
    this.pendingInputs = [];
    this.accumulator = 0;
    this.isNewBest = false;
    this.lastSummary = null;

    this.shakeTime = 0;
    this.shakeStrength = 0;

    this.particles = [];
    this.popups = [];
    this.banner = null;
    this.ambientPaperTimer = 0.7;
    this.fireEmitTimer = 0;

    this.sim = new FlippySim(seed, (type, data) => this.handleSimEvent(type, data), this.mode);
    this.emitHud();
  }

  handleSimEvent(type, data) {
    if (type === 'flip') {
      this.audio?.playFlip(data.chain);
      this.spawnFlipBurst(data.x, data.y, data.chain);
      if (data.isOpening) {
        this.spawnLaunchClutter(data.x, data.y);
        this.addPopup(data.x + 24, data.y - 46, '(╯°□°)╯︵ ┻━┻', '#ffdf6b', 18);
      } else if (
        data.mode === 'chaos' &&
        (data.chain === 3 || data.chain === 5 || data.chain === 8 || data.chain === MAX_CHAIN)
      ) {
        const label = data.chain === MAX_CHAIN ? 'MAX FLIP ×12!' : `FLIP ×${data.chain}!`;
        this.addPopup(data.x + 12, data.y - 36, label, data.chain >= 6 ? '#ff8b4c' : '#ffcf56', 16);
      }
    } else if (type === 'gate') {
      this.audio?.playGateScore();
      this.addPopup(data.x + 16, data.y - 36, '+1', '#5ee6a8', 20);
      for (let p = 0; p < 6; p++) {
        const ang = (p / 6) * Math.PI * 2;
        this.particles.push({
          x: data.x,
          y: data.y,
          vx: Math.cos(ang) * 95,
          vy: Math.sin(ang) * 95,
          gravity: 110,
          size: 3.5,
          life: 0.34,
          maxLife: 0.34,
          shape: 'dot',
          color: '#5ee6a8',
        });
      }
    } else if (type === 'bounce') {
      this.audio?.playBounce();
      this.spawnFloorDust(data.x, data.y);
    } else if (type === 'skid') {
      if (Math.random() < 0.25) {
        this.spawnFloorDust(data.x - 16, data.y);
      }
    } else if (type === 'warning') {
      this.audio?.playWarning();
    } else if (type === 'collect') {
      this.audio?.playCollect(data.kind);
      const isCone = data.kind === 'cone';
      const isEspresso = data.kind === 'espresso';
      const label = isCone
        ? `CONE! +${data.pts}`
        : isEspresso
          ? `ESPRESSO! +${data.pts}`
          : `+${data.pts}`;
      const color = isCone ? '#ff822e' : isEspresso ? '#ffcf56' : '#ff8dc7';
      const size = isCone ? 19 : isEspresso ? 17 : 15;
      this.addPopup(data.x, data.y - 16, label, color, size);
      const burstCount = isCone ? 12 : 7;
      for (let p = 0; p < burstCount; p++) {
        const ang = (p / burstCount) * Math.PI * 2;
        const speed = isCone ? 145 : 110;
        this.particles.push({
          x: data.x,
          y: data.y,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          gravity: 120,
          size: isCone ? 4 : 3.5,
          life: isCone ? 0.45 : 0.35,
          maxLife: isCone ? 0.45 : 0.35,
          shape: 'dot',
          color: isCone && p % 2 === 1 ? '#f4f8ff' : color,
        });
      }
    } else if (type === 'nearMiss') {
      this.audio?.playNearMiss();
      this.addPopup(data.x + 12, data.y - 38, 'CLOSE! +25', '#64dfdf', 15);
    } else if (type === 'milestone') {
      this.audio?.playMilestone();
      const unit = data.unit || 'POINTS';
      this.showBanner(`${data.value} ${unit}! KEEP FLIPPING!`);
    } else if (type === 'zone') {
      this.audio?.playMilestone();
      const zone = getZoneInfo(this.sim.distance);
      this.showBanner(`ZONE: ${zone.name}`);
    } else if (type === 'crash') {
      this.onSimCrash(data.x, data.y);
    }
  }

  setHighScore(value) {
    this.highScore = Math.max(0, Math.floor(value));
    this.emitHud();
  }

  startLoop() {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - this.lastTimestamp) / 1000));
      this.lastTimestamp = now;
      this.update(dt);
      this.render();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  pressFlip() {
    if (this.state === 'paused') {
      this.togglePause();
      return;
    }
    if (this.state === 'gameover') {
      if (this.crashLockout <= 0) {
        this.beginRun(true);
      }
      return;
    }
    if (this.state === 'ready') {
      this.beginRun(true);
      return;
    }
    if (this.state === 'playing') {
      this.pendingInputs.push(1);
    }
  }

  releaseFlip() {
    if (this.state === 'playing') {
      this.pendingInputs.push(0);
    }
  }

  beginRun(holdAfterStart = false) {
    const challenge = this.getNextChallenge?.();
    const seed = challenge ? challenge.seed : randomLocalSeed();
    const token = challenge ? challenge.runToken : null;

    this.resetWorld(seed, token);
    this.state = 'playing';

    // Queue tick-0 opening flip (and release immediately if started via button click)
    this.pendingInputs.push(1);
    if (!holdAfterStart) {
      this.pendingInputs.push(0);
    }

    // Step tick 0 immediately for 0ms launch responsiveness
    this.stepSimulationOnce();
    this.emitHud();
    this.onStateChange?.('playing', this.getSummary());
  }

  restart(holdAfterStart = false) {
    this.beginRun(holdAfterStart);
  }

  togglePause() {
    if (this.state === 'playing') {
      // Ensure holding stops cleanly in the deterministic tape when pausing
      let effectiveHold = this.sim.isHolding;
      for (const action of this.pendingInputs) {
        if (action === 1) {
          effectiveHold = this.mode === 'chaos';
        } else if (action === 0) {
          effectiveHold = false;
        }
      }
      if (effectiveHold) {
        this.pendingInputs.push(0);
      }
      this.state = 'paused';
      this.onStateChange?.('paused', this.getSummary());
    } else if (this.state === 'paused') {
      this.state = 'playing';
      this.lastTimestamp = performance.now();
      this.accumulator = 0;
      this.onStateChange?.('playing', this.getSummary());
    }
  }

  getSummary() {
    const base = this.sim.getSummary();
    return {
      ...base,
      highScore: this.highScore,
      isNewBest: this.isNewBest,
      zoneName: getZoneInfo(this.sim.distance).name,
      hasRunToken: Boolean(this.runToken),
    };
  }

  getReplayBundle() {
    if (!this.runToken || !this.sim.crashed) {
      return null;
    }
    return {
      mode: this.mode,
      runToken: this.runToken,
      inputLog: this.inputLog,
      endTick: this.sim.ticks,
    };
  }

  emitHud() {
    this.onHudUpdate?.({
      mode: this.mode,
      score: Math.floor(this.sim.score),
      highScore: this.highScore,
      chain: this.sim.table.chain,
      flipsCount: this.sim.flipsCount,
      distance: Math.floor(this.sim.distance),
      zoneName: getZoneInfo(this.sim.distance).name,
    });
  }

  syncHighScore() {
    const currentIntScore = Math.floor(this.sim.score);
    if (currentIntScore > this.highScore) {
      this.highScore = currentIntScore;
      this.isNewBest = true;
    }
  }

  stepSimulationOnce() {
    if (this.sim.crashed) return;
    const currentTick = this.sim.ticks;
    let pressedThisTick = false;
    while (this.pendingInputs.length > 0) {
      const action = this.pendingInputs.shift();
      if (action === 1) {
        if (pressedThisTick || currentTick === this.sim.lastPressTick) {
          continue;
        }
        pressedThisTick = true;
      }
      this.inputLog.push([currentTick, action]);
      this.sim.applyInput(action);
    }
    this.sim.step();
    this.syncHighScore();
  }

  onSimCrash(x, y) {
    this.state = 'gameover';
    this.pendingInputs = [];
    this.crashLockout = 0.38;

    if (!this.reducedMotion) {
      this.shakeTime = 0.28;
      this.shakeStrength = 9;
    }

    this.audio?.playCrash();
    this.spawnCrashSplinters(x, y);
    this.spawnFireIgnitionBurst(x, y);

    this.syncHighScore();

    this.lastSummary = this.getSummary();
    this.emitHud();
    this.onStateChange?.('gameover', this.lastSummary);
  }

  spawnLaunchClutter(x, y) {
    for (let i = 0; i < 10; i++) {
      this.particles.push({
        x: x + randRange(-24, 24),
        y: y - 12,
        vx: randRange(-90, 140),
        vy: randRange(-310, -110),
        gravity: 340,
        size: randRange(4.5, 7),
        angle: randRange(0, Math.PI * 2),
        spin: randRange(-8, 8),
        life: randRange(0.55, 1.05),
        maxLife: 1.05,
        shape: 'paper',
        color: i % 3 === 0 ? '#ffe57f' : '#fffdf7',
      });
    }
  }

  spawnFlipBurst(x, y, chain) {
    this.particles.push({
      x: x - 10,
      y: y + 6,
      vx: -90,
      vy: 30,
      gravity: 0,
      size: 26 + Math.min(chain, 6) * 2,
      angle: randRange(-0.4, 0.4),
      spin: 2,
      life: 0.22,
      maxLife: 0.22,
      shape: 'arc',
      color: chain >= 6 ? '#ff8b4c' : '#ffcf56',
    });

    const count = 4 + Math.min(chain, 5);
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + randRange(-18, 18),
        y: y + 10,
        vx: randRange(-150, -30),
        vy: randRange(30, 150),
        gravity: 220,
        size: randRange(2.5, 5),
        angle: randRange(0, Math.PI * 2),
        spin: randRange(-6, 6),
        life: randRange(0.22, 0.45),
        maxLife: 0.45,
        shape: i % 2 === 0 ? 'wood' : 'dot',
        color: chain >= 5 && i % 2 === 1 ? '#ff9f43' : '#f4cf7a',
      });
    }
  }

  spawnFloorDust(x, y) {
    for (let i = 0; i < 4; i++) {
      this.particles.push({
        x: x + randRange(-16, 16),
        y: y + 12,
        vx: randRange(-160, -70),
        vy: randRange(-60, -15),
        gravity: 160,
        size: randRange(3, 5.5),
        life: randRange(0.22, 0.38),
        maxLife: 0.38,
        shape: 'dot',
        color: 'rgba(245, 236, 220, 0.85)',
      });
    }
  }

  spawnCrashSplinters(x, y) {
    const colors = ['#d98a4e', '#a35b2a', '#ffcf56', '#fffdf7', '#ff6b6b'];
    for (let i = 0; i < 24; i++) {
      const ang = randRange(0, Math.PI * 2);
      const spd = randRange(90, 340);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 100,
        gravity: 780,
        size: randRange(4, 8),
        angle: randRange(0, Math.PI * 2),
        spin: randRange(-12, 12),
        life: randRange(0.45, 0.9),
        maxLife: 0.9,
        shape: i % 3 === 0 ? 'paper' : 'wood',
        color: colors[i % colors.length],
      });
    }
  }

  spawnFireIgnitionBurst(x, y) {
    const flameColors = ['#ff4d1a', '#ff8c1a', '#ffd23f', '#fff3b0'];
    for (let i = 0; i < 18; i++) {
      const ang = randRange(-Math.PI, 0);
      const spd = randRange(50, 220);
      this.particles.push({
        x: x + randRange(-22, 22),
        y: y + randRange(-8, 6),
        vx: Math.cos(ang) * spd * 0.7,
        vy: Math.sin(ang) * spd - 40,
        gravity: -180,
        size: randRange(3, 6.5),
        life: randRange(0.35, 0.75),
        maxLife: 0.75,
        shape: 'ember',
        color: flameColors[i % flameColors.length],
      });
    }
  }

  emitContinuousTableFire(x, y) {
    // Rising charcoal smoke puff
    if (Math.random() < 0.65) {
      this.particles.push({
        x: x + randRange(-18, 18),
        y: y - randRange(18, 32),
        vx: randRange(-18, 22),
        vy: randRange(-72, -38),
        gravity: -28,
        size: randRange(6, 11),
        life: randRange(0.75, 1.35),
        maxLife: 1.35,
        shape: 'smoke',
        color: Math.random() < 0.5 ? 'rgba(54, 46, 58, 0.45)' : 'rgba(84, 74, 86, 0.36)',
      });
    }

    // Floating glowing embers
    const emberColors = ['#ff5a1f', '#ffaa2b', '#ffe066'];
    const count = this.reducedMotion ? 1 : 2;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + randRange(-24, 24),
        y: y - randRange(4, 26),
        vx: randRange(-38, 38),
        vy: randRange(-145, -70),
        gravity: -65,
        size: randRange(2, 4.2),
        life: randRange(0.45, 0.95),
        maxLife: 0.95,
        shape: 'ember',
        color: emberColors[Math.floor(Math.random() * emberColors.length)],
      });
    }
  }

  addPopup(x, y, text, color = '#ffdf6b', size = 18) {
    this.popups.push({
      x,
      y,
      vy: -56,
      text,
      color,
      size,
      life: 0.95,
      maxLife: 0.95,
    });
  }

  showBanner(text) {
    this.banner = { text, life: 2.1, maxLife: 2.1 };
  }

  update(dt) {
    this.time += dt;

    if (this.state === 'paused') {
      return;
    }

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
    if (this.crashLockout > 0) {
      this.crashLockout = Math.max(0, this.crashLockout - dt);
    }

    if (this.state === 'ready') {
      this.sim.scrollX += 48 * dt;
      if (isGateMode(this.mode)) {
        this.sim.table.y = 248 + Math.sin(this.time * 3.4) * 14;
        this.sim.table.angle = Math.sin(this.time * 3.4) * 0.16;
      } else {
        this.sim.table.y = TABLE_FLOOR_Y - Math.abs(Math.sin(this.time * 3.2)) * 8;
        this.sim.table.angle = Math.sin(this.time * 3.2) * 0.08;
      }
      this.updateParticles(dt);
      return;
    }

    if (this.state === 'gameover') {
      const t = this.sim.table;
      if (t.y < TABLE_FLOOR_Y) {
        t.vy += GRAVITY * dt;
        t.y += t.vy * dt;
        t.angle += t.angularVel * dt;
        if (t.y >= TABLE_FLOOR_Y) {
          t.y = TABLE_FLOOR_Y;
          t.vy = 0;
          t.angularVel = 0;
        }
      }
      // Keep the table merrily burning on the floor!
      this.fireEmitTimer -= dt;
      const fireInterval = this.reducedMotion ? 0.14 : 0.055;
      if (this.fireEmitTimer <= 0) {
        this.fireEmitTimer = fireInterval;
        this.emitContinuousTableFire(t.x, t.y);
      }
      this.updateParticles(dt);
      this.updatePopups(dt);
      return;
    }

    // Playing state: advance deterministic simulation in exact FIXED_DT steps
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 5 && this.state === 'playing') {
      this.stepSimulationOnce();
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === 5) {
      this.accumulator = 0;
    }

    // Visual-only ambient papers, particles, popups & banner
    this.ambientPaperTimer -= dt;
    if (this.ambientPaperTimer <= 0) {
      this.ambientPaperTimer = randRange(0.45, 1.1);
      this.particles.push({
        x: WORLD_WIDTH + 16,
        y: randRange(CEILING_Y + 30, FLOOR_Y - 50),
        vx: -this.sim.speed * randRange(0.45, 0.72),
        vy: randRange(-18, 22),
        gravity: 0,
        size: randRange(4, 6),
        angle: randRange(0, Math.PI * 2),
        spin: randRange(-3, 3),
        life: 3.4,
        maxLife: 3.4,
        shape: 'paper',
        color: Math.random() < 0.35 ? '#fff3a1' : 'rgba(255,253,248,0.75)',
      });
    }

    this.updateParticles(dt);
    this.updatePopups(dt);
    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }

    this.emitHud();
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += (p.gravity || 0) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.spin) p.angle = (p.angle || 0) + p.spin * dt;
    }
  }

  updatePopups(dt) {
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      if (pop.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      pop.y += pop.vy * dt;
    }
  }

  computeViewport() {
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const baseAspect = WORLD_WIDTH / WORLD_HEIGHT;

    if (aspect >= baseAspect - 0.05) {
      // Standard widescreen / desktop / landscape mobile: full 960x540 playfield
      return {
        scaleX: this.canvas.width / WORLD_WIDTH,
        scaleY: this.canvas.height / WORLD_HEIGHT,
        camX: 0,
        camY: 0,
        viewW: WORLD_WIDTH,
        viewH: WORLD_HEIGHT,
      };
    }

    // Portrait / narrow mobile: keep table large and readable with generous forward sightline!
    // Guarantee at least 460 logical px of horizontal playfield width while keeping aspect 1:1.
    const minViewW = 460;
    const scale = Math.min(this.canvas.height / WORLD_HEIGHT, this.canvas.width / minViewW);
    const viewW = this.canvas.width / scale;
    const viewH = this.canvas.height / scale;

    // Position the table ~24% from the left edge so incoming columns/obstacles have plenty of runway
    const desiredCamX = this.sim.table.x - viewW * 0.24;
    const maxCamX = Math.max(0, WORLD_WIDTH - viewW);
    const camX = Math.max(0, Math.min(maxCamX, desiredCamX));
    const camY = -(viewH - WORLD_HEIGHT) / 2;

    return {
      scaleX: scale,
      scaleY: scale,
      camX,
      camY,
      viewW,
      viewH,
    };
  }

  render() {
    const ctx = this.ctx;
    const view = this.computeViewport();

    ctx.save();
    ctx.scale(view.scaleX, view.scaleY);
    ctx.translate(-view.camX, -view.camY);

    if (this.shakeTime > 0) {
      const amt = this.shakeStrength * (this.shakeTime / 0.28);
      ctx.translate(randRange(-amt, amt), randRange(-amt, amt));
    }

    drawBackground(ctx, this.sim.scrollX, this.sim.distance, this.time, view, this.mode === 'fiendish');

    if (this.sim.mascotX > -120) {
      drawFlipperMascot(ctx, this.sim.mascotX, FLOOR_Y, this.sim.mascotLaunch);
    }

    for (const item of this.sim.collectibles) {
      drawCollectible(ctx, item, this.time);
    }

    for (const obs of this.sim.obstacles) {
      drawObstacle(ctx, obs, this.time, view);
    }

    drawParticles(ctx, this.particles);
    drawTable(ctx, this.sim.table, this.time);
    drawPopups(ctx, this.popups);

    if (this.state === 'playing' || this.state === 'paused') {
      drawAltitudeMeter(ctx, this.sim.table.y, this.sim.table.chain, view);
      drawZoneBanner(ctx, this.banner, view);
    }

    ctx.restore();
  }
}
