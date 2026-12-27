// Deterministic procedural endless terrain generator with drivable slope constraints,
// culling behind the vehicle, fuel canisters, and Sats coin arcs.

export const TERRAIN_STEP = 0.8; // meters per vertex
const FUEL_COIN_GAP = 2.2; // meters kept free of coins around each fuel can

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashInt(n, seed) {
  let x = (n ^ seed) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export class Terrain {
  constructor(stage) {
    this.stage = stage;
    this.seed = stage.seed;
    this.step = TERRAIN_STEP;

    // Ring/sliding window of vertices: heights[i] corresponds to x = (startIndex + i) * step
    this.startIndex = -40; // x = -32m
    this.heights = [];
    this.features = []; // structured hill/jump/crater features generated ahead
    this.featureGenX = 52; // approachable opening stretch before structured features begin

    // Pickups generated ahead and culled behind
    this.pickups = [];
    this.nextPickupId = 1;
    this.nextFuelX = stage.terrain.fuelBaseSpacing * 0.82;
    this.nextCoinGroupX = 24;

    // Deterministic RNG streams for features and pickups
    this.featureRng = mulberry32(this.seed + 101);
    this.pickupRng = mulberry32(this.seed + 202);

    // Anchor baseline noise at launch transition x=10 so terrain rolls out smoothly without a cliff
    this.startNoiseOffset = this.computeBaseNoise(10);

    // Pre-generate initial stretch
    this.ensureGenerated(240);
  }

  // Difficulty scales smoothly from 0 at 0m to 1 around 1600m+
  getDifficulty(x) {
    if (x <= 15) return 0;
    return Math.min(1, 1 - Math.exp(-(x - 15) / 680));
  }

  // Generate deterministic macro features (big climbs, launch ramps, valleys, whoops, craters)
  generateFeaturesUpTo(targetX) {
    const cfg = this.stage.terrain;
    while (this.featureGenX < targetX) {
      const x = this.featureGenX;
      const diff = this.getDifficulty(x);
      // Warm-up envelope so the first ~160m introduces hills & jumps gradually
      const earlyScale = 0.52 + 0.48 * smoothstep((x - 45) / 130);
      const r = this.featureRng();

      if (r < cfg.jumpChance) {
        // Launch crest + landing valley
        const width = 20 + this.featureRng() * 14;
        const height = (2.4 + diff * 4.4) * (0.75 + this.featureRng() * 0.5) * earlyScale;
        this.features.push({
          type: 'ramp',
          start: x,
          end: x + width,
          peak: x + width * 0.62,
          height,
        });
        this.featureGenX += width + 12 + this.featureRng() * 14;
      } else if (r < cfg.jumpChance + cfg.whoopsChance) {
        // Series of rhythmic rollers / whoops
        const count = 3 + Math.floor(this.featureRng() * 3);
        const waveLen = 11.5 + this.featureRng() * 5.0;
        const amp = (0.65 + diff * 1.05) * earlyScale;
        const width = count * waveLen;
        this.features.push({
          type: 'whoops',
          start: x,
          end: x + width,
          waveLen,
          amp,
        });
        this.featureGenX += width + 14 + this.featureRng() * 14;
      } else if (this.stage.id === 'lunar' && r < 0.72) {
        // Lunar crater bowl with raised rim
        const width = 24 + this.featureRng() * 18;
        const depth = (2.0 + diff * 3.8) * (0.8 + this.featureRng() * 0.45) * earlyScale;
        this.features.push({
          type: 'crater',
          start: x,
          end: x + width,
          depth,
        });
        this.featureGenX += width + 12 + this.featureRng() * 16;
      } else {
        // Big rolling hill or valley
        const width = 28 + this.featureRng() * 24;
        const dir = this.featureRng() < 0.55 ? 1 : -1;
        const height = dir * (2.5 + diff * 5.6) * (0.7 + this.featureRng() * 0.55) * earlyScale;
        this.features.push({
          type: 'hill',
          start: x,
          end: x + width,
          height,
        });
        this.featureGenX += width + 10 + this.featureRng() * 14;
      }
    }
  }

  // Smooth value noise in 1D
  noise1D(x, wavelength, salt) {
    const scaled = x / wavelength;
    const i0 = Math.floor(scaled);
    const f = smoothstep(scaled - i0);
    const v0 = hashInt(i0, this.seed + salt) * 2 - 1;
    const v1 = hashInt(i0 + 1, this.seed + salt) * 2 - 1;
    return v0 + (v1 - v0) * f;
  }

  // Multi-octave rolling noise layers (without launch blend)
  computeBaseNoise(x) {
    const cfg = this.stage.terrain;
    const diff = this.getDifficulty(x);
    const amp = cfg.baseAmp + (cfg.maxAmp - cfg.baseAmp) * diff;

    const macro = this.noise1D(x, 85, 11) * (4.5 + diff * 6.5);
    const primary = this.noise1D(x, 26 / (cfg.baseFreq / 0.042), 23) * amp * 0.65;
    const secondary = this.noise1D(x, 12.5, 37) * (0.65 + diff * 1.45);
    const detail = this.noise1D(x, 5.4, 53) * (0.14 + diff * 0.28);

    // Progressive gentle uphill bias on Alpine so it feels like a mountain climb
    const climbBias = this.stage.id === 'alpine' ? Math.sin(x * 0.012) * 3.2 + x * 0.028 : 0;

    return macro + primary + secondary + detail + climbBias;
  }

  // Raw unconstrained height at world x
  computeRawHeight(x) {
    if (x <= -12) {
      // Gentle backstop mound behind spawn so you can't drive backward forever
      const back = -12 - x;
      return Math.min(18, 0.08 * back * back);
    }

    // Launch flat zone smoothly blends out over x=10..38, with a gradual 150m difficulty ramp
    const blend = smoothstep((x - 10) / 28);
    if (blend <= 0) return 0;

    const earlyAmpScale = 0.45 + 0.55 * smoothstep((x - 10) / 145);
    let h = (this.computeBaseNoise(x) - this.startNoiseOffset) * earlyAmpScale;

    // Add deterministic structured features
    for (let i = 0; i < this.features.length; i++) {
      const f = this.features[i];
      if (x < f.start || x > f.end) continue;
      const u = (x - f.start) / (f.end - f.start);

      if (f.type === 'hill') {
        // Raised cosine bump/dip
        h += f.height * 0.5 * (1 - Math.cos(u * Math.PI * 2));
      } else if (f.type === 'ramp') {
        // Asymmetric launch ramp: smooth rise, steeper drop-off
        const peakU = (f.peak - f.start) / (f.end - f.start);
        if (u < peakU) {
          const t = u / peakU;
          h += f.height * (0.5 - 0.5 * Math.cos(t * Math.PI));
        } else {
          const t = (u - peakU) / (1 - peakU);
          h += f.height * (0.5 + 0.5 * Math.cos(t * Math.PI));
        }
      } else if (f.type === 'whoops') {
        const env = Math.sin(u * Math.PI);
        const phase = ((x - f.start) / f.waveLen) * Math.PI * 2;
        h += f.amp * env * Math.sin(phase);
      } else if (f.type === 'crater') {
        // Raised rim on edges, concave bowl in center
        const d = (u - 0.5) * 2; // -1 to 1
        const bowl = -f.depth * Math.pow(Math.max(0, 1 - d * d), 1.6);
        const rim = f.depth * 0.38 * Math.exp(-Math.pow((Math.abs(d) - 0.78) / 0.16, 2));
        h += bowl + rim;
      }
    }

    return h * blend;
  }

  ensureGenerated(targetX) {
    this.generateFeaturesUpTo(targetX + 80);

    const neededEndIndex = Math.ceil((targetX + 20) / this.step);
    let currentEndIndex = this.startIndex + this.heights.length - 1;
    const cfg = this.stage.terrain;

    while (currentEndIndex < neededEndIndex) {
      const nextIndex = currentEndIndex + 1;
      const x = nextIndex * this.step;
      let y = this.computeRawHeight(x);

      // Enforce drivable slope clamp & smooth curvature relative to previous vertex
      if (this.heights.length > 0 && x > -12) {
        const prevY = this.heights[this.heights.length - 1];
        const diff = this.getDifficulty(x);
        const earlyRamp = smoothstep((x - 10) / 150);
        const baseSlopeCap = 0.21 + 0.14 * earlyRamp; // gentle ~12 deg opening, ramping smoothly
        const maxSlope = Math.min(cfg.maxSlope, baseSlopeCap + diff * (cfg.maxSlope - 0.34));
        const maxDelta = maxSlope * this.step;
        const rawDelta = y - prevY;
        const clampedDelta = Math.max(-maxDelta, Math.min(maxDelta, rawDelta));

        // Limit extreme sudden concave kink (curvature smoothing)
        if (this.heights.length >= 2) {
          const prevPrevY = this.heights[this.heights.length - 2];
          const prevDelta = prevY - prevPrevY;
          const maxSlopeChange = (0.14 + 0.08 * earlyRamp) * this.step; // keeps transitions wheel-friendly
          const smoothDelta = Math.max(
            prevDelta - maxSlopeChange,
            Math.min(prevDelta + maxSlopeChange, clampedDelta)
          );
          y = prevY + smoothDelta;
        } else {
          y = prevY + clampedDelta;
        }
      }

      this.heights.push(y);
      currentEndIndex = nextIndex;
    }

    this.generatePickupsUpTo(targetX);
  }

  generatePickupsUpTo(targetX) {
    const cfg = this.stage.terrain;

    // Place fuel canisters deterministically at reachable intervals
    while (this.nextFuelX < targetX - 10) {
      const fx = this.nextFuelX;
      const fy = this.getHeight(fx) + 0.85;
      // A coin arc from the previous batch may already reach this far; keep the can clear
      this.pickups = this.pickups.filter(
        (p) => p.type !== 'coin' || Math.abs(p.x - fx) >= FUEL_COIN_GAP
      );
      this.pickups.push({
        id: this.nextPickupId++,
        type: 'fuel',
        x: fx,
        y: fy,
        radius: 0.78,
        collected: false,
        phase: this.pickupRng() * Math.PI * 2,
      });

      const diff = this.getDifficulty(fx);
      const spacing =
        cfg.fuelBaseSpacing + (cfg.fuelMaxSpacing - cfg.fuelBaseSpacing) * diff;
      const jitter = (this.pickupRng() - 0.5) * 18;
      this.nextFuelX += Math.max(125, spacing + jitter);
    }

    // Place Sats coin arcs along hills & jumps
    while (this.nextCoinGroupX < targetX - 10) {
      const startX = this.nextCoinGroupX;
      const count = 4 + Math.floor(this.pickupRng() * 4); // 4 to 7 coins
      const spacing = 2.1 + this.pickupRng() * 0.6;
      const elevated = this.pickupRng() < 0.35; // arc over hill/jump
      const arcBoost = elevated ? 1.4 + this.pickupRng() * 1.4 : 0;

      for (let i = 0; i < count; i++) {
        const cx = startX + i * spacing;
        // Skip coin if too close to any fuel can (cans are pushed before the whole coin batch,
        // so they can be far back in the list)
        const tooClose = this.pickups.some(
          (p) => p.type === 'fuel' && Math.abs(p.x - cx) < FUEL_COIN_GAP
        );
        if (tooClose) continue;

        const t = count > 1 ? i / (count - 1) : 0.5;
        const arc = Math.sin(t * Math.PI) * arcBoost;
        const cy = this.getHeight(cx) + 0.9 + arc;

        this.pickups.push({
          id: this.nextPickupId++,
          type: 'coin',
          x: cx,
          y: cy,
          radius: 0.62,
          collected: false,
          phase: i * 0.45,
        });
      }

      this.nextCoinGroupX += count * spacing + 14 + this.pickupRng() * 20;
    }
  }

  // Cull vertices, features, and pickups well behind the car
  cullBehind(minX) {
    const keepStartIndex = Math.floor(minX / this.step);
    if (keepStartIndex > this.startIndex + 64) {
      const removeCount = keepStartIndex - this.startIndex;
      if (removeCount < this.heights.length - 10) {
        this.heights.splice(0, removeCount);
        this.startIndex = keepStartIndex;
      }
    }

    // Cull old features
    while (this.features.length > 0 && this.features[0].end < minX - 20) {
      this.features.shift();
    }

    // Cull old/collected pickups behind camera
    if (this.pickups.length > 0) {
      let write = 0;
      for (let i = 0; i < this.pickups.length; i++) {
        const p = this.pickups[i];
        if (p.x >= minX - 15 && !p.collected) {
          this.pickups[write++] = p;
        }
      }
      this.pickups.length = write;
    }
  }

  getVertexY(worldIndex) {
    const local = worldIndex - this.startIndex;
    if (local <= 0) return this.heights[0] ?? 0;
    if (local >= this.heights.length - 1) return this.heights[this.heights.length - 1] ?? 0;
    return this.heights[local];
  }

  // Fast linear interpolation height lookup
  getHeight(x) {
    const fIdx = x / this.step;
    const i0 = Math.floor(fIdx);
    const t = fIdx - i0;
    const y0 = this.getVertexY(i0);
    const y1 = this.getVertexY(i0 + 1);
    return y0 + (y1 - y0) * t;
  }

  // Smooth outward terrain normal at x
  getNormal(x) {
    const hL = this.getHeight(x - 0.4);
    const hR = this.getHeight(x + 0.4);
    const dx = 0.8;
    const dy = hR - hL;
    const invLen = 1 / Math.hypot(dx, dy);
    return { x: -dy * invLen, y: dx * invLen };
  }

  // Circle vs terrain polyline collision query.
  // Returns the contact { hit, penetration, nx, ny, cx, cy } at the NEAREST surface point for a
  // circle at (px, py) with radius r. The terrain is a heightfield, so whether the centre is
  // above or below the surface at px gives an exact sign for that nearest distance.
  queryCircleContact(px, py, r) {
    const depthBelow = this.getHeight(px) - py;
    const centerBelow = depthBelow > 0;

    // A buried centre can have its nearest surface point further to the side
    const reach = r + this.step + (centerBelow ? Math.min(depthBelow, 6) : 0);
    const minIdx = Math.floor((px - reach) / this.step);
    const maxIdx = Math.ceil((px + reach) / this.step);

    let bestDistSq = Infinity;
    let bestNx = 0;
    let bestNy = 1;
    let bestCx = px;
    let bestCy = py - r;

    for (let idx = minIdx; idx < maxIdx; idx++) {
      const ax = idx * this.step;
      const ay = this.getVertexY(idx);
      const bx = (idx + 1) * this.step;
      const by = this.getVertexY(idx + 1);

      const abx = bx - ax;
      const aby = by - ay;
      const segLenSq = abx * abx + aby * aby;

      // Closest point on this segment to the circle center
      const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / segLenSq));
      const qx = ax + abx * t;
      const qy = ay + aby * t;
      const vx = px - qx;
      const vy = py - qy;
      const distSq = vx * vx + vy * vy;

      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestCx = qx;
        bestCy = qy;
        if (distSq > 1e-6) {
          // Outward direction: surface -> center when above, center -> surface when buried
          const inv = (centerBelow ? -1 : 1) / Math.sqrt(distSq);
          bestNx = vx * inv;
          bestNy = vy * inv;
        } else {
          // Center sits on the surface: fall back to the segment's upward normal
          const invLen = 1 / Math.sqrt(segLenSq);
          bestNx = -aby * invLen;
          bestNy = abx * invLen;
        }
      }
    }

    const bestDist = Math.sqrt(bestDistSq);
    const maxPen = r - (centerBelow ? -bestDist : bestDist);

    if (maxPen > 0) {
      // Slightly blend normal with smooth terrain normal to prevent micro-jolt at vertices
      const smoothN = this.getNormal(bestCx);
      const mixNx = bestNx * 0.72 + smoothN.x * 0.28;
      const mixNy = bestNy * 0.72 + smoothN.y * 0.28;
      const invLen = 1 / Math.hypot(mixNx, mixNy);
      return {
        hit: true,
        penetration: maxPen,
        nx: mixNx * invLen,
        ny: mixNy * invLen,
        cx: bestCx,
        cy: bestCy,
      };
    }

    return { hit: false, penetration: 0, nx: 0, ny: 1, cx: px, cy: py - r };
  }

  getNextFuelDistance(carX) {
    let best = null;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (!p.collected && p.type === 'fuel' && p.x > carX) {
        const d = p.x - carX;
        if (best === null || d < best) best = d;
      }
    }
    return best;
  }
}
