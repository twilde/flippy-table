// Shared deterministic fixed-timestep simulation for Flippy Table.
// Supports three modes:
//   - "classic": one-tap rhythmic table flipping through stacked office column gates (+1 per gate)
//   - "fiendish": brutally fast one-tap column threader with tighter gaps, moving gates, and lethal ceiling
//   - "chaos": tap-or-hold endless tumble-climber dodging office hazards with chain multipliers
// Imported directly by both the browser client and the Cloudflare Worker verifier.

export const WORLD_WIDTH = 960;
export const WORLD_HEIGHT = 540;
export const CEILING_Y = 38;
export const FLOOR_Y = 472;

export const FIXED_DT = 1 / 60;
export const ZONE_SPAN = 380;
export const ZONE_COUNT = 4;

export const VALID_MODES = ['classic', 'fiendish', 'chaos'];

// Shared constants
const TABLE_FLOOR_Y = FLOOR_Y - 21;
const TABLE_CEIL_Y = CEILING_Y + 24;
const AIR_ANGULAR_DAMP = 0.99543; // 0.76^(1/60)
const FLOOR_ANGULAR_DAMP = 0.9513; // 0.05^(1/60)
const TABLE_X_EASE = 0.1; // 6 * FIXED_DT
const SCALE_EASE = 0.23333333333333334; // 14 * FIXED_DT

// Chaos mode constants
const CHAOS_GRAVITY = 1560;
const CHAOS_BASE_SPEED = 320;
const CHAOS_MAX_SPEED = 690;
const CHAOS_TABLE_TARGET_X = 216;
const CHAOS_HOLD_INTERVAL = 0.21;
const CHAOS_MIN_FLIP_TICKS = 4;
const MISSILE_TRACK_EASE = 0.058333333333333334; // 3.5 * FIXED_DT
export const MAX_CHAIN = 12;

// Classic mode constants (tight, responsive one-tap arcade feel)
const CLASSIC_GRAVITY = 1440;
const CLASSIC_BASE_SPEED = 232;
const CLASSIC_MAX_SPEED = 296;
const CLASSIC_TABLE_TARGET_X = 248;
const CLASSIC_BASE_FLAP = 435;
const CLASSIC_GATE_WIDTH = 74;
const CLASSIC_HIT_RADIUS = 15.5;

// Fiendishly Hard mode constants (unforgiving one-tap torture test)
const FIENDISH_GRAVITY = 1820;
const FIENDISH_BASE_SPEED = 274;
const FIENDISH_MAX_SPEED = 415;
const FIENDISH_HARD_SPEED_CAP = 455;
const FIENDISH_BASE_FLAP = 474;
const FIENDISH_HIT_RADIUS = 17.5;

export const MAX_REPLAY_EVENTS = 16000;
export const MAX_REPLAY_TICKS = 108000; // 30 minutes at 60Hz

export function isGateMode(mode) {
  return mode === 'classic' || mode === 'fiendish';
}

export function normalizeMode(mode) {
  if (mode === 'chaos') return 'chaos';
  if (mode === 'fiendish') return 'fiendish';
  return 'classic';
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerpNum(a, b, t) {
  return a + (b - a) * t;
}

// Mulberry32 deterministic 32-bit PRNG (pure integer bit ops, identical across engines).
export function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Squared distance from point (px, py) to segment (x1, y1)-(x2, y2)
function pointToSegmentDistSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

// Circle vs AABB intersection check (pure multiplication, no sqrt)
function circleIntersectsRect(cx, cy, r, rx, ry, rw, rh) {
  const closestX = clamp(cx, rx, rx + rw);
  const closestY = clamp(cy, ry, ry + rh);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < r * r;
}

export class FlippySim {
  constructor(seed = 1, onEvent = null, mode = 'classic') {
    this.seed = seed >>> 0;
    this.mode = normalizeMode(mode);
    this.rand = createRng(this.seed);
    this.onEvent = onEvent;

    this.ticks = 0;
    this.started = false;
    this.crashed = false;

    this.isHolding = false;
    this.holdTimer = 0;
    this.lastPressTick = -1;
    this.lastChaosFlipTick = -1;

    const gateMode = isGateMode(this.mode);
    const fiendish = this.mode === 'fiendish';

    this.scrollX = 0;
    this.distance = 0;
    this.score = 0;
    this.speed = fiendish
      ? FIENDISH_BASE_SPEED
      : gateMode
        ? CLASSIC_BASE_SPEED
        : CHAOS_BASE_SPEED;
    this.maxChain = 0;
    this.flipsCount = 0;
    this.gatesCleared = 0;
    this.gatesSpawned = 0;
    this.donuts = 0;
    this.espressos = 0;
    this.cones = 0;
    this.nearMisses = 0;
    this.nextMilestone = fiendish ? 5 : gateMode ? 10 : 500;
    this.lastZoneIndex = 0;

    this.mascotX = 104;
    this.mascotLaunch = 0;

    const startY = gateMode ? 255 : TABLE_FLOOR_Y;
    this.table = {
      x: gateMode ? 185 : 158,
      y: startY,
      vy: 0,
      angle: 0,
      angularVel: 0,
      scaleX: 1,
      scaleY: 1,
      chain: 0,
      onFloor: this.mode === 'chaos',
      crashed: false,
      trail: [],
    };

    this.obstacles = [];
    this.collectibles = [];

    // Chaos spawner timers
    this.spawnTimer = 1.05;
    this.collectibleTimer = 1.6;
    this.missileTimer = 5.5;

    // Classic gate spawner state (first gate rolls in immediately from the right side)
    this.lastGateY = 250;
    this.nextGateX = WORLD_WIDTH - 140;
    this.classicRhythmTicks = 0;
    this.classicFlipStreak = 0;
  }

  randRange(min, max) {
    return min + this.rand() * (max - min);
  }

  emit(type, data) {
    if (this.onEvent) {
      this.onEvent(type, data);
    }
  }

  applyInput(action) {
    if (this.crashed) return;
    if (action === 1) {
      if (this.ticks === this.lastPressTick) {
        return;
      }
      this.lastPressTick = this.ticks;
      const isOpening = !this.started;
      this.started = true;
      if (isGateMode(this.mode)) {
        // Pure one-tap flipping: holding does NOT auto-repeat
        this.isHolding = false;
        if (isOpening) {
          this.mascotLaunch = 0.1;
        }
        this.executeClassicFlip(isOpening);
      } else {
        this.isHolding = true;
        if (!isOpening && this.lastChaosFlipTick >= 0 && this.ticks - this.lastChaosFlipTick < CHAOS_MIN_FLIP_TICKS) {
          if (this.holdTimer <= 0) {
            this.holdTimer = CHAOS_HOLD_INTERVAL;
          }
          return;
        }
        this.holdTimer = isOpening ? CHAOS_HOLD_INTERVAL + 0.04 : CHAOS_HOLD_INTERVAL;
        if (isOpening) {
          this.mascotLaunch = 0.1;
        }
        this.executeChaosFlip(isOpening);
      }
    } else if (action === 0) {
      this.isHolding = false;
    }
  }

  executeClassicFlip(isOpening) {
    const t = this.table;
    t.onFloor = false;
    this.flipsCount++;

    // Subtle rhythmic spin flair on rapid taps while keeping jump arc crisp & fair
    if (!isOpening && this.classicRhythmTicks <= 28) {
      this.classicFlipStreak = Math.min(6, this.classicFlipStreak + 1);
    } else {
      this.classicFlipStreak = 1;
    }
    this.classicRhythmTicks = 0;

    t.chain = this.classicFlipStreak;
    if (t.chain > this.maxChain) {
      this.maxChain = t.chain;
    }

    const fiendish = this.mode === 'fiendish';
    const baseFlap = fiendish ? FIENDISH_BASE_FLAP : CLASSIC_BASE_FLAP;
    const rhythmSnap = Math.min(this.classicFlipStreak - 1, 4) * (fiendish ? 8 : 7);
    const impulse = (isOpening ? baseFlap + 12 : baseFlap) + rhythmSnap;
    t.vy = -impulse;

    // Crisp clockwise table flip!
    t.angularVel = (fiendish ? 10.6 : 9.2) + Math.min(this.classicFlipStreak, 5) * 0.45;
    t.scaleX = 1.16;
    t.scaleY = 0.85;

    this.emit('flip', {
      x: t.x,
      y: t.y,
      chain: t.chain,
      isOpening,
      mode: this.mode,
    });
  }

  executeChaosFlip(isOpening) {
    this.lastChaosFlipTick = this.ticks;
    const t = this.table;
    t.onFloor = false;
    t.chain = Math.min(MAX_CHAIN, t.chain + 1);
    this.flipsCount++;
    if (t.chain > this.maxChain) {
      this.maxChain = t.chain;
    }

    // Each consecutive flip launches a bit higher!
    const chainEscalation = Math.min(t.chain - 1, 8) * 24;
    const baseImpulse = isOpening ? 530 : 475;
    let targetVy = -(baseImpulse + chainEscalation);

    if (t.y < CEILING_Y + 95) {
      targetVy *= 0.68;
    }
    t.vy = Math.min(t.vy * 0.25 + targetVy, targetVy);

    // Snappy clockwise flip spin (matches ︵ ┻━┻)
    t.angularVel = 8.4 + Math.min(t.chain, 8) * 0.65;
    t.scaleX = 1.18;
    t.scaleY = 0.84;

    if (!isOpening && t.chain >= 2) {
      this.score += t.chain * 3;
    }

    this.emit('flip', {
      x: t.x,
      y: t.y,
      chain: t.chain,
      isOpening,
      mode: 'chaos',
    });
  }

  spawnClassicGate(xPos) {
    const fiendish = this.mode === 'fiendish';
    const gateNum = this.gatesSpawned;
    this.gatesSpawned++;

    const difficulty = clamp(this.gatesCleared / (fiendish ? 20 : 30), 0, 1);
    const gapHeight = fiendish
      ? lerpNum(122, 94, difficulty)
      : lerpNum(156, 126, difficulty);
    const halfGap = gapHeight / 2;
    const pad = fiendish ? 44 : 54;
    const marginTop = CEILING_Y + pad + halfGap;
    const marginBottom = FLOOR_Y - pad - halfGap;

    // Keep consecutive gates reachable (fiendish allows much steeper dives & climbs)
    const maxDelta = fiendish ? 192 : 148;
    const minY = Math.max(marginTop, this.lastGateY - maxDelta);
    const maxY = Math.min(marginBottom, this.lastGateY + maxDelta);
    const gapCenterY = this.randRange(minY, maxY);
    this.lastGateY = gapCenterY;

    const style = Math.floor(this.rand() * 3); // 0: filing cabinets, 1: archive boxes, 2: server towers

    // Deterministic oscillating columns in Fiendishly Hard starting on the 4th gate!
    let moveVy = 0;
    let moveMinY = gapCenterY;
    let moveMaxY = gapCenterY;
    if (fiendish && gateNum >= 3) {
      const moveChance = lerpNum(0.46, 0.78, clamp((gateNum - 3) / 14, 0, 1));
      if (this.rand() < moveChance) {
        const travel = this.randRange(40, 72);
        moveMinY = Math.max(marginTop, gapCenterY - travel);
        moveMaxY = Math.min(marginBottom, gapCenterY + travel);
        if (moveMaxY - moveMinY >= 28) {
          const moveSpeed = this.randRange(48, 86 + difficulty * 38);
          moveVy = this.rand() < 0.5 ? moveSpeed : -moveSpeed;
        }
      }
    }

    this.obstacles.push({
      type: 'gate',
      x: xPos,
      w: CLASSIC_GATE_WIDTH,
      gapCenterY,
      halfGap,
      gapTop: gapCenterY - halfGap,
      gapBottom: gapCenterY + halfGap,
      moveVy,
      moveMinY,
      moveMaxY,
      style,
      scored: false,
      flash: 0,
    });
  }

  spawnObstaclePattern() {
    const dist = this.distance;
    const x = WORLD_WIDTH + 70;

    const pool = ['cabinet', 'chair', 'lamp'];
    if (dist > 90) pool.push('weave');
    if (dist > 170) pool.push('laser', 'laser');
    if (dist > 300) pool.push('cabinetPair');

    const pick = pool[Math.floor(this.rand() * pool.length)];

    if (pick === 'cabinet') {
      const h = this.randRange(74, 122);
      const w = this.randRange(48, 58);
      this.obstacles.push({
        type: 'cabinet',
        x,
        y: FLOOR_Y - h,
        w,
        h,
        hasCone: Math.round(h) % 7 === 0,
        coneCollected: false,
        nearMissed: false,
      });
    } else if (pick === 'chair') {
      const h = this.randRange(66, 78);
      const w = 44;
      const extraSpeed = this.randRange(35, 85);
      const phase = this.randRange(0, Math.PI * 2);
      const travelTime = (x - CHAOS_TABLE_TARGET_X) / (this.speed + extraSpeed);
      const catchup = extraSpeed * travelTime;
      let maxRightEdge = -Infinity;
      for (let i = 0; i < this.obstacles.length; i++) {
        const o = this.obstacles[i];
        if (o.type === 'missile') continue;
        const right = o.type === 'laser' ? Math.max(o.x1, o.x2) : o.x + o.w;
        if (right > maxRightEdge) maxRightEdge = right;
      }
      const chairX = Math.max(x, maxRightEdge + catchup + 90);
      this.obstacles.push({
        type: 'chair',
        x: chairX,
        y: FLOOR_Y - h,
        w,
        h,
        extraSpeed,
        phase,
        nearMissed: false,
      });
    } else if (pick === 'lamp') {
      const dropH = this.randRange(105, 185);
      const w = this.randRange(92, 124);
      this.obstacles.push({
        type: 'lamp',
        x,
        y: CEILING_Y,
        w,
        h: dropH,
        phase: this.randRange(0, Math.PI * 2),
        nearMissed: false,
      });
    } else if (pick === 'weave') {
      const cabH = this.randRange(78, 106);
      this.obstacles.push({
        type: 'cabinet',
        x,
        y: FLOOR_Y - cabH,
        w: 52,
        h: cabH,
        hasCone: Math.round(cabH) % 7 === 0,
        coneCollected: false,
        nearMissed: false,
      });
      this.obstacles.push({
        type: 'lamp',
        x: x + this.randRange(235, 295),
        y: CEILING_Y,
        w: 106,
        h: this.randRange(125, 165),
        phase: this.randRange(0, Math.PI * 2),
        nearMissed: false,
      });
    } else if (pick === 'cabinetPair') {
      const h1 = this.randRange(72, 98);
      const h2 = this.randRange(86, 118);
      this.obstacles.push({
        type: 'cabinet',
        x,
        y: FLOOR_Y - h1,
        w: 50,
        h: h1,
        hasCone: Math.round(h1) % 7 === 0,
        coneCollected: false,
        nearMissed: false,
      });
      this.obstacles.push({
        type: 'cabinet',
        x: x + 64,
        y: FLOOR_Y - h2,
        w: 50,
        h: h2,
        hasCone: Math.round(h2) % 7 === 0,
        coneCollected: false,
        nearMissed: false,
      });
    } else if (pick === 'laser') {
      const orient = this.rand();
      const x1 = x;
      let y1;
      let x2;
      let y2;

      if (orient < 0.36) {
        const topOrBottom = this.rand() < 0.5;
        const len = this.randRange(120, 165);
        y1 = topOrBottom ? CEILING_Y + 42 : FLOOR_Y - 46 - len;
        y2 = y1 + len;
        x2 = x1;
      } else if (orient < 0.7) {
        const len = this.randRange(130, 190);
        y1 = this.randRange(CEILING_Y + 110, FLOOR_Y - 115);
        y2 = y1;
        x2 = x1 + len;
      } else {
        const dx = this.randRange(105, 150);
        const dy = this.randRange(95, 145) * (this.rand() < 0.5 ? 1 : -1);
        const midY = this.randRange(CEILING_Y + 135, FLOOR_Y - 135);
        y1 = midY - dy / 2;
        y2 = midY + dy / 2;
        x2 = x1 + dx;
      }

      this.obstacles.push({
        type: 'laser',
        x1,
        y1,
        x2,
        y2,
        phase: this.randRange(0, Math.PI * 2),
        nearMissed: false,
      });
    }
  }

  spawnMissile() {
    const targetY = clamp(this.table.y + this.randRange(-50, 50), CEILING_Y + 58, FLOOR_Y - 62);
    this.obstacles.push({
      type: 'missile',
      state: 'warning',
      warningTimer: 0.92,
      x: WORLD_WIDTH + 34,
      y: targetY,
      speed: this.speed * 1.48 + 140,
      spin: 0,
      variant: this.rand() < 0.45 ? 'stapler' : 'mug',
      nearMissed: false,
    });
    this.emit('warning');
  }

  isPointBlockedByObstacle(px, py, pad = 28) {
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      if (obs.type === 'missile' || obs.type === 'gate') continue;
      if (obs.type === 'laser') {
        const hitPad = pad + 10;
        if (pointToSegmentDistSq(px, py, obs.x1, obs.y1, obs.x2, obs.y2) < hitPad * hitPad) {
          return true;
        }
      } else {
        const lead = obs.extraSpeed ? 120 : 0;
        if (circleIntersectsRect(px, py, pad, obs.x - lead, obs.y, obs.w + lead, obs.h)) {
          return true;
        }
      }
    }
    return false;
  }

  spawnCollectibleArc() {
    const startX = WORLD_WIDTH + 60;
    const isEspresso = this.rand() < 0.22;
    if (isEspresso) {
      const rawY = this.randRange(CEILING_Y + 86, FLOOR_Y - 110);
      const phase = this.randRange(0, Math.PI * 2);
      const offsets = [0, -70, 70, -130, 130, -190, 190];
      let chosenY = null;
      for (let i = 0; i < offsets.length; i++) {
        const candY = clamp(rawY + offsets[i], CEILING_Y + 60, FLOOR_Y - 70);
        if (!this.isPointBlockedByObstacle(startX, candY, 30)) {
          chosenY = candY;
          break;
        }
      }
      if (chosenY === null) return;
      this.collectibles.push({
        kind: 'espresso',
        x: startX,
        y: chosenY,
        phase,
      });
      return;
    }

    const count = 3 + (this.rand() < 0.45 ? 1 : 0);
    const rawBaseY = this.randRange(CEILING_Y + 120, FLOOR_Y - 140);
    const arcHeight = this.randRange(42, 74);

    const arcOffsets = [0, -75, 75, -140, 140];
    let bestPoints = [];
    let bestBlocked = count + 1;

    for (let s = 0; s < arcOffsets.length; s++) {
      const shiftedBaseY = rawBaseY + arcOffsets[s];
      const unblocked = [];
      let blockedCount = 0;
      for (let i = 0; i < count; i++) {
        const norm = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
        const offsetY = -arcHeight * (1 - norm * norm);
        const px = startX + i * 48;
        const py = clamp(shiftedBaseY + offsetY, CEILING_Y + 56, FLOOR_Y - 66);
        if (this.isPointBlockedByObstacle(px, py, 26)) {
          blockedCount++;
        } else {
          unblocked.push({
            kind: 'donut',
            x: px,
            y: py,
            phase: i * 0.65,
          });
        }
      }
      if (blockedCount < bestBlocked) {
        bestBlocked = blockedCount;
        bestPoints = unblocked;
        if (blockedCount === 0) break;
      }
    }

    for (let i = 0; i < bestPoints.length; i++) {
      this.collectibles.push(bestPoints[i]);
    }
  }

  triggerCrash() {
    this.crashed = true;
    this.isHolding = false;
    this.table.crashed = true;
    this.table.vy = -260;
    this.table.angularVel = -10;
    this.emit('crash', { x: this.table.x, y: this.table.y });
  }

  awardNearMiss() {
    this.score += 25;
    this.nearMisses++;
    this.emit('nearMiss', { x: this.table.x, y: this.table.y });
  }

  step() {
    if (this.crashed) return;
    if (isGateMode(this.mode)) {
      this.stepClassic();
    } else {
      this.stepChaos();
    }
  }

  stepClassic() {
    const dt = FIXED_DT;
    const fiendish = this.mode === 'fiendish';
    this.ticks++;
    this.classicRhythmTicks++;

    if (fiendish) {
      const diff = clamp(this.gatesCleared / 25, 0, 1);
      const extraCreep = Math.max(0, this.gatesCleared - 25) * 1.4;
      this.speed = Math.min(
        FIENDISH_HARD_SPEED_CAP,
        lerpNum(FIENDISH_BASE_SPEED, FIENDISH_MAX_SPEED, diff) + extraCreep
      );
    } else {
      const diff = clamp(this.gatesCleared / 40, 0, 1);
      this.speed = lerpNum(CLASSIC_BASE_SPEED, CLASSIC_MAX_SPEED, diff);
    }

    const dx = this.speed * dt;
    this.scrollX += dx;
    this.distance += dx * 0.032;

    if (this.mascotX > -140) {
      this.mascotLaunch = Math.min(1, this.mascotLaunch + dt * 5);
      this.mascotX -= dx * 0.85;
    }

    const zoneIdx = Math.floor(this.distance / ZONE_SPAN) % ZONE_COUNT;
    if (zoneIdx !== this.lastZoneIndex) {
      this.lastZoneIndex = zoneIdx;
      this.emit('zone', { index: zoneIdx });
    }

    const t = this.table;
    t.x += (CLASSIC_TABLE_TARGET_X - t.x) * TABLE_X_EASE;
    t.vy += (fiendish ? FIENDISH_GRAVITY : CLASSIC_GRAVITY) * dt;
    const maxFall = fiendish ? 760 : 640;
    if (t.vy > maxFall) t.vy = maxFall;
    t.y += t.vy * dt;
    t.angle += t.angularVel * dt;
    t.angularVel *= AIR_ANGULAR_DAMP;

    t.scaleX += (1 - t.scaleX) * SCALE_EASE;
    t.scaleY += (1 - t.scaleY) * SCALE_EASE;

    // Ceiling: lethal in Fiendishly Hard, gentle clamp in Classic Flip
    if (t.y < TABLE_CEIL_Y) {
      t.y = TABLE_CEIL_Y;
      if (fiendish) {
        this.triggerCrash();
        return;
      }
      if (t.vy < 0) t.vy = 0;
    }

    // Floor collision crashes in both gate modes!
    if (t.y >= TABLE_FLOOR_Y) {
      t.y = TABLE_FLOOR_Y;
      this.triggerCrash();
      return;
    }

    if (this.onEvent) {
      t.trail.push({ x: t.x, y: t.y, angle: t.angle });
      if (t.trail.length > 6) {
        t.trail.shift();
      }
    }

    // Spawn column gates smoothly spaced ahead of the right edge
    this.nextGateX -= dx;
    if (this.nextGateX <= WORLD_WIDTH + 40) {
      this.spawnClassicGate(this.nextGateX);
      const spacing = fiendish
        ? lerpNum(246, 196, clamp(this.gatesCleared / 24, 0, 1))
        : lerpNum(286, 246, clamp(this.gatesCleared / 35, 0, 1));
      this.nextGateX += spacing;
    }

    // Update gates, check scoring and collisions
    const hitRadius = fiendish ? FIENDISH_HIT_RADIUS : CLASSIC_HIT_RADIUS;
    const insetX = fiendish ? 2 : 4;
    const insetY = fiendish ? 1 : 2;
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const gate = this.obstacles[i];
      gate.x -= dx;

      // Deterministic vertical linear oscillation for moving Fiendish columns
      if (gate.moveVy) {
        gate.gapCenterY += gate.moveVy * dt;
        if (gate.gapCenterY <= gate.moveMinY) {
          gate.gapCenterY = gate.moveMinY;
          gate.moveVy = Math.abs(gate.moveVy);
        } else if (gate.gapCenterY >= gate.moveMaxY) {
          gate.gapCenterY = gate.moveMaxY;
          gate.moveVy = -Math.abs(gate.moveVy);
        }
        gate.gapTop = gate.gapCenterY - gate.halfGap;
        gate.gapBottom = gate.gapCenterY + gate.halfGap;
      }

      if (gate.flash > 0) {
        gate.flash = Math.max(0, gate.flash - dt * 3);
      }

      if (gate.x + gate.w < -40) {
        this.obstacles.splice(i, 1);
        continue;
      }

      // Score +1 as the center of the gate passes the table!
      if (!gate.scored && gate.x + gate.w / 2 < t.x) {
        gate.scored = true;
        gate.flash = 1;
        this.gatesCleared++;
        this.score = this.gatesCleared;
        this.emit('gate', {
          x: t.x,
          y: t.y,
          score: this.gatesCleared,
        });

        if (this.gatesCleared >= this.nextMilestone) {
          const milestone = this.nextMilestone;
          this.nextMilestone += fiendish ? 5 : 10;
          this.emit('milestone', {
            value: milestone,
            unit: fiendish ? 'FIENDISH GATES' : 'GATES',
          });
        }
      }

      // Collision against upper and lower office columns
      const colX = gate.x + insetX;
      const colW = gate.w - insetX * 2;
      const topH = Math.max(0, gate.gapTop - CEILING_Y - insetY);
      const botY = gate.gapBottom + insetY;
      const botH = Math.max(0, FLOOR_Y - botY);

      if (
        (topH > 0 && circleIntersectsRect(t.x, t.y, hitRadius, colX, CEILING_Y, colW, topH)) ||
        (botH > 0 && circleIntersectsRect(t.x, t.y, hitRadius, colX, botY, colW, botH))
      ) {
        this.triggerCrash();
        return;
      }
    }
  }

  stepChaos() {
    const dt = FIXED_DT;
    this.ticks++;

    this.speed = Math.min(CHAOS_MAX_SPEED, CHAOS_BASE_SPEED + this.distance * 0.24);
    const dx = this.speed * dt;
    this.scrollX += dx;
    this.distance += dx * 0.032;

    if (this.mascotX > -140) {
      this.mascotLaunch = Math.min(1, this.mascotLaunch + dt * 5);
      this.mascotX -= dx * 0.85;
    }

    const chainMultiplier = 1 + this.table.chain * 0.22;
    this.score += dx * 0.048 * chainMultiplier;

    if (this.score >= this.nextMilestone) {
      const milestone = this.nextMilestone;
      this.nextMilestone += 500;
      this.emit('milestone', { value: milestone, unit: 'POINTS' });
    }

    const zoneIdx = Math.floor(this.distance / ZONE_SPAN) % ZONE_COUNT;
    if (zoneIdx !== this.lastZoneIndex) {
      this.lastZoneIndex = zoneIdx;
      this.emit('zone', { index: zoneIdx });
    }

    if (this.isHolding) {
      this.holdTimer -= dt;
      if (this.holdTimer <= 0) {
        this.holdTimer = CHAOS_HOLD_INTERVAL;
        this.executeChaosFlip(false);
      }
    }

    const t = this.table;
    t.x += (CHAOS_TABLE_TARGET_X - t.x) * TABLE_X_EASE;
    t.vy += CHAOS_GRAVITY * dt;
    t.y += t.vy * dt;
    t.angle += t.angularVel * dt;

    t.scaleX += (1 - t.scaleX) * SCALE_EASE;
    t.scaleY += (1 - t.scaleY) * SCALE_EASE;

    if (t.y < TABLE_CEIL_Y) {
      t.y = TABLE_CEIL_Y;
      if (t.vy < 0) {
        t.vy = 95;
        t.scaleX = 1.15;
        t.scaleY = 0.85;
      }
    }

    if (t.y >= TABLE_FLOOR_Y) {
      if (!t.onFloor) {
        t.scaleX = 1.16;
        t.scaleY = 0.86;
        this.emit('bounce', { x: t.x, y: t.y });
      }
      t.y = TABLE_FLOOR_Y;
      t.vy = 0;
      t.onFloor = true;
      t.chain = 0;
      t.angularVel *= FLOOR_ANGULAR_DAMP;
      const nearestFlat = Math.round(t.angle / Math.PI) * Math.PI;
      t.angle += (nearestFlat - t.angle) * SCALE_EASE;
      this.emit('skid', { x: t.x, y: t.y });
    } else {
      t.onFloor = false;
      t.angularVel *= AIR_ANGULAR_DAMP;
    }

    if (this.onEvent) {
      t.trail.push({ x: t.x, y: t.y, angle: t.angle });
      if (t.trail.length > 7) {
        t.trail.shift();
      }
    }

    // Obstacle spawning
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnObstaclePattern();
      const speedRatio = (this.speed - CHAOS_BASE_SPEED) / (CHAOS_MAX_SPEED - CHAOS_BASE_SPEED);
      const minGap = lerpNum(1.22, 0.74, speedRatio);
      const maxGap = lerpNum(1.88, 1.18, speedRatio);
      this.spawnTimer = this.randRange(minGap, maxGap);
      let furthestRight = 0;
      for (let i = 0; i < this.obstacles.length; i++) {
        const o = this.obstacles[i];
        if (o.type === 'missile') continue;
        const right = o.type === 'laser' ? Math.max(o.x1, o.x2) : o.x + o.w;
        if (right > furthestRight) furthestRight = right;
      }
      if (furthestRight > WORLD_WIDTH + 120) {
        this.spawnTimer += (furthestRight - (WORLD_WIDTH + 120)) / this.speed;
      }
    }

    // Telegraphed flying mugs / staplers
    if (this.distance > 110) {
      this.missileTimer -= dt;
      if (this.missileTimer <= 0) {
        this.spawnMissile();
        const speedRatio = (this.speed - CHAOS_BASE_SPEED) / (CHAOS_MAX_SPEED - CHAOS_BASE_SPEED);
        this.missileTimer = this.randRange(
          lerpNum(5.2, 3.0, speedRatio),
          lerpNum(7.8, 4.6, speedRatio)
        );
      }
    }

    // Collectibles
    this.collectibleTimer -= dt;
    if (this.collectibleTimer <= 0) {
      this.spawnCollectibleArc();
      this.collectibleTimer = this.randRange(2.4, 4.1);
    }

    // Obstacles & collisions
    const hitRadius = 17.5;
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];

      if (obs.type === 'missile') {
        if (obs.state === 'warning') {
          obs.warningTimer -= dt;
          if (obs.warningTimer > 0.35) {
            obs.y += (t.y - obs.y) * MISSILE_TRACK_EASE;
            obs.y = clamp(obs.y, CEILING_Y + 54, FLOOR_Y - 58);
          }
          if (obs.warningTimer <= 0) {
            obs.state = 'flying';
          }
          continue;
        }
        obs.x -= obs.speed * dt;
        obs.spin -= 11 * dt;
        if (obs.x < -80) {
          this.obstacles.splice(i, 1);
          continue;
        }
        const mdx = t.x - obs.x;
        const mdy = t.y - obs.y;
        const distSq = mdx * mdx + mdy * mdy;
        const hitR = hitRadius + 14;
        if (distSq < hitR * hitR) {
          this.triggerCrash();
          return;
        }
        const nearR = hitRadius + 46;
        if (!obs.nearMissed && obs.x < t.x - 10 && distSq < nearR * nearR) {
          obs.nearMissed = true;
          this.awardNearMiss();
        }
      } else if (obs.type === 'laser') {
        obs.x1 -= dx;
        obs.x2 -= dx;
        if (Math.max(obs.x1, obs.x2) < -60) {
          this.obstacles.splice(i, 1);
          continue;
        }
        const distSq = pointToSegmentDistSq(t.x, t.y, obs.x1, obs.y1, obs.x2, obs.y2);
        const hitR = hitRadius + 7;
        if (distSq < hitR * hitR) {
          this.triggerCrash();
          return;
        }
        const nearR = hitRadius + 38;
        if (!obs.nearMissed && Math.max(obs.x1, obs.x2) < t.x && distSq < nearR * nearR) {
          obs.nearMissed = true;
          this.awardNearMiss();
        }
      } else {
        const move = dx + (obs.extraSpeed || 0) * dt;
        obs.x -= move;
        if (obs.x + obs.w < -60) {
          this.obstacles.splice(i, 1);
          continue;
        }

        let rx = obs.x + 5;
        let ry = obs.y + 5;
        let rw = obs.w - 10;
        let rh = obs.h - 8;
        if (obs.type === 'lamp') {
          rx = obs.x + 6;
          ry = obs.y;
          rw = obs.w - 12;
          rh = obs.h - 4;
        }

        if (circleIntersectsRect(t.x, t.y, hitRadius, rx, ry, rw, rh)) {
          this.triggerCrash();
          return;
        }

        // Collectible safety cone perched atop rare filing cabinets (risk-reward swoop!)
        if (obs.type === 'cabinet' && obs.hasCone && !obs.coneCollected) {
          const coneX = obs.x + obs.w / 2;
          const coneY = obs.y - 14;
          const cdx = t.x - coneX;
          const cdy = t.y - coneY;
          if (cdx * cdx + cdy * cdy < 40 * 40) {
            obs.coneCollected = true;
            const pts = 250 + t.chain * 20;
            this.score += pts;
            this.cones++;
            this.emit('collect', { kind: 'cone', x: coneX, y: coneY, pts });
          }
        }

        if (
          !obs.nearMissed &&
          obs.x + obs.w < t.x - 8 &&
          circleIntersectsRect(t.x, t.y, hitRadius + 30, rx, ry, rw, rh)
        ) {
          obs.nearMissed = true;
          this.awardNearMiss();
        }
      }
    }

    // Collectibles
    const collectR2 = 34 * 34;
    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const item = this.collectibles[i];
      item.x -= dx;
      if (item.x < -40) {
        this.collectibles.splice(i, 1);
        continue;
      }

      const cdx = t.x - item.x;
      const cdy = t.y - item.y;
      if (cdx * cdx + cdy * cdy < collectR2) {
        this.collectibles.splice(i, 1);
        if (item.kind === 'espresso') {
          const pts = 60 + t.chain * 10;
          this.score += pts;
          this.espressos++;
          t.chain = Math.min(MAX_CHAIN, t.chain + 2);
          if (t.chain > this.maxChain) this.maxChain = t.chain;
          this.emit('collect', { kind: 'espresso', x: item.x, y: item.y, pts });
        } else {
          const pts = 30 + t.chain * 5;
          this.score += pts;
          this.donuts++;
          this.emit('collect', { kind: 'donut', x: item.x, y: item.y, pts });
        }
      }
    }
  }

  getSummary() {
    return {
      mode: this.mode,
      ticks: this.ticks,
      crashed: this.crashed,
      score: Math.floor(this.score),
      distance: Math.floor(this.distance),
      maxChain: this.maxChain,
      flipsCount: this.flipsCount,
      gatesCleared: this.gatesCleared,
      donuts: this.donuts,
      espressos: this.espressos,
      cones: this.cones,
      nearMisses: this.nearMisses,
    };
  }
}

// Headless deterministic replay verifier used by the Cloudflare Worker.
export function replayRun(seed, inputLog, endTick, mode = 'classic') {
  if (!VALID_MODES.includes(mode)) {
    return { ok: false, error: `Unknown game mode "${mode}".` };
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    return { ok: false, error: 'Invalid run seed.' };
  }
  if (!Array.isArray(inputLog) || inputLog.length === 0 || inputLog.length > MAX_REPLAY_EVENTS) {
    return { ok: false, error: 'Invalid input replay log.' };
  }
  if (!Number.isInteger(endTick) || endTick < 1 || endTick > MAX_REPLAY_TICKS) {
    return { ok: false, error: 'Invalid run tick count.' };
  }

  let prevTick = 0;
  let lastPressTick = -1;
  for (let i = 0; i < inputLog.length; i++) {
    const entry = inputLog[i];
    if (!Array.isArray(entry) || entry.length !== 2) {
      return { ok: false, error: 'Malformed replay event.' };
    }
    const [tick, action] = entry;
    if (!Number.isInteger(tick) || tick < prevTick || tick > endTick) {
      return { ok: false, error: 'Non-monotonic or out-of-range replay tick.' };
    }
    if (action !== 0 && action !== 1) {
      return { ok: false, error: 'Unknown replay action.' };
    }
    if (action === 1) {
      if (tick === lastPressTick) {
        return { ok: false, error: 'Multiple flip inputs on the same tick.' };
      }
      lastPressTick = tick;
    }
    prevTick = tick;
  }

  const sim = new FlippySim(seed, null, mode);
  let idx = 0;

  for (let tick = 0; tick < endTick && !sim.crashed; tick++) {
    while (idx < inputLog.length && inputLog[idx][0] === tick) {
      sim.applyInput(inputLog[idx][1]);
      idx++;
    }
    sim.step();
  }

  if (!sim.crashed) {
    return { ok: false, error: 'Replay did not finish with a collision at endTick.' };
  }
  if (sim.ticks !== endTick) {
    return { ok: false, error: 'Replay crash tick did not match reported endTick.' };
  }

  return {
    ok: true,
    summary: sim.getSummary(),
  };
}
