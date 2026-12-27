// Crisp DPR-aware Canvas 2D renderer for parallax sky/landscapes, procedural terrain,
// pickups, articulated suspension buggy, driver, particles, and world popups.

import { TERRAIN_STEP } from './terrain.js';
import { VEHICLE_SPEC } from './physics.js';

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

// Deterministic pseudo-random helper for stars/pebbles/clouds
function detRand(i, seed) {
  let x = (i * 374761393 + seed * 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// Parallax layers scroll at a fixed scale so camera zoom never slides the background
const PARALLAX_PX_PER_M = 40;

// Camera framing (fractions of screen height)
const CAM_ANCHOR_Y = 0.6;
const CAM_CAR_TOP = 0.16; // keep the car's roof below this line
const CAM_GROUND_BOTTOM = 0.86; // keep the ground under the car above this line
const CAM_MIN_ZOOM_FRAC = 0.3; // of base zoom
const CAM_MAX_VIEW_WIDTH = 280; // meters; stays inside the generated/kept terrain window

// Offscreen sprite resolution: coin radius in sprite pixels (52 px/m max zoom * 0.36 * DPR 2)
const COIN_SPRITE_R = 38;
const GLOW_SPRITE_HALF = 48;
const GLOW_SPREAD = 3; // halo radius relative to the particle radius

function makeSprite(half, draw) {
  const c = document.createElement('canvas');
  c.width = half * 2;
  c.height = half * 2;
  const g = c.getContext('2d');
  g.translate(half, half);
  draw(g);
  return c;
}

function makeRadialSprite(half, stops) {
  return makeSprite(half, (g) => {
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, half);
    for (const [offset, color] of stops) grad.addColorStop(offset, color);
    g.fillStyle = grad;
    g.fillRect(-half, -half, half * 2, half * 2);
  });
}

function makeCoinSprite() {
  const r = COIN_SPRITE_R;
  return makeSprite(r + 2, (g) => {
    // Coin disc
    const grad = g.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, '#fde047');
    grad.addColorStop(0.5, '#f7931a');
    grad.addColorStop(1, '#c2410c');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();

    // Inner ring
    g.strokeStyle = 'rgba(254, 249, 195, 0.85)';
    g.lineWidth = r * 0.125;
    g.beginPath();
    g.arc(0, 0, r * 0.76, 0, Math.PI * 2);
    g.stroke();

    // Sats / Bitcoin symbol
    g.fillStyle = '#fffbeb';
    g.font = `900 ${Math.round(r * 1.18)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('₿', 0, r * 0.06);
  });
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.camX = 0;
    this.camY = 2;
    this.zoom = 40;
    this.initializedCam = false;

    this.popups = [];

    // Pre-rendered sprites (no per-frame gradients or shadowBlur)
    this.coinSprite = makeCoinSprite();
    this.coinGlowSprite = makeRadialSprite(GLOW_SPRITE_HALF, [
      [0, 'rgba(247, 147, 26, 0.36)'],
      [0.1, 'rgba(247, 147, 26, 0.36)'],
      [1, 'rgba(247, 147, 26, 0)'],
    ]);
    this.fuelGlowSprite = makeRadialSprite(GLOW_SPRITE_HALF, [
      [0, 'rgba(239, 68, 68, 0.42)'],
      [0.1, 'rgba(239, 68, 68, 0.42)'],
      [1, 'rgba(239, 68, 68, 0)'],
    ]);
    this.glowSprites = new Map(); // particle color -> sprite

    this.resize();
  }

  // Flame / spark sprite: solid core plus a soft halo. Expects a #rrggbb color.
  getGlowSprite(color) {
    let sprite = this.glowSprites.get(color);
    if (!sprite) {
      const core = 1 / GLOW_SPREAD;
      sprite = makeRadialSprite(GLOW_SPRITE_HALF, [
        [0, color],
        [core * 0.92, color],
        [core * 1.08, `${color}73`],
        [core * 1.8, `${color}2e`],
        [1, `${color}00`],
      ]);
      this.glowSprites.set(color, sprite);
    }
    return sprite;
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  resetCamera(x, y) {
    this.camX = x + 3.5;
    this.camY = y + 1.2;
    this.zoom = this.getBaseZoom();
    this.initializedCam = true;
    this.popups.length = 0;
  }

  getBaseZoom() {
    return clamp(Math.min(this.width / 26, this.height / 14.5), 26, 52);
  }

  addPopup(text, worldX, worldY, color = '#fef08a', size = 19) {
    this.popups.push({
      text,
      x: worldX,
      y: worldY,
      color,
      size,
      life: 1.35,
      maxLife: 1.35,
    });
  }

  updatePopups(dt) {
    let write = 0;
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.y += dt * 1.45;
      this.popups[write++] = p;
    }
    this.popups.length = write;
  }

  updateCamera(sim, interpCar, dt, isMenu = false) {
    const baseZoom = this.getBaseZoom();

    if (isMenu) {
      // Gentle scenic glide on menu screen
      this.camX = interpCar.x + 4.5;
      this.camY = interpCar.y + 1.4;
      this.zoom = baseZoom * 0.96;
      return;
    }

    const speed = Math.hypot(sim.car.vx, sim.car.vy);
    const groundY = sim.terrain.getHeight(interpCar.x);
    const altitude = Math.max(0, interpCar.y - groundY - 1.5);

    const lookAheadX = clamp(3.2 + sim.car.vx * 0.24, -1.5, 9.5);
    const targetX = interpCar.x + lookAheadX;

    // Zoom out slightly at high speed or high airtime so landings stay visible
    const speedFactor = clamp((speed - 10) / 36, 0, 0.22);
    const altFactor = clamp(altitude / 18, 0, 0.22);
    let targetZoom = baseZoom * (1 - Math.min(0.32, speedFactor + altFactor));

    // On big jumps, zoom out further until the car and the ground below both fit. Once clearly
    // airborne, also account for lower ground a little ahead, where the car will come down.
    const airBlend = clamp((altitude - 0.5) / 2, 0, 1);
    const aheadY = sim.terrain.getHeight(interpCar.x + sim.car.vx * 0.4);
    const lowGroundY = groundY + Math.min(0, aheadY - groundY) * airBlend;
    const carTopY = interpCar.y + 1.8;
    const span = Math.max(1, carTopY - (lowGroundY - 0.6));
    const fitZoom = ((CAM_GROUND_BOTTOM - CAM_CAR_TOP) * this.height) / span;
    const minZoom = Math.max(baseZoom * CAM_MIN_ZOOM_FRAC, this.width / CAM_MAX_VIEW_WIDTH);
    targetZoom = Math.max(minZoom, Math.min(targetZoom, fitZoom));

    // Lower the camera just enough to show the ground; keeping the car in view takes priority
    const maxCamY =
      lowGroundY - 0.6 + ((CAM_GROUND_BOTTOM - CAM_ANCHOR_Y) * this.height) / targetZoom;
    const minCamY = carTopY - ((CAM_ANCHOR_Y - CAM_CAR_TOP) * this.height) / targetZoom;
    const restY = interpCar.y + 1.1 - Math.min(2.2, altitude * 0.22);
    const targetY = Math.max(minCamY, Math.min(restY, maxCamY));

    if (!this.initializedCam) {
      this.camX = targetX;
      this.camY = targetY;
      this.zoom = targetZoom;
      this.initializedCam = true;
    } else {
      const kPos = 1 - Math.exp(-dt * 8.5);
      // Zoom out a bit faster than back in, so landings settle calmly
      const kZoom = 1 - Math.exp(-dt * (targetZoom < this.zoom ? 5 : 2.6));
      this.camX += (targetX - this.camX) * kPos;
      this.camY += (targetY - this.camY) * kPos;
      this.zoom += (targetZoom - this.zoom) * kZoom;

      // While easing toward the target, never let the car itself leave the screen
      this.camY = Math.max(
        this.camY,
        carTopY - ((CAM_ANCHOR_Y - 0.06) * this.height) / this.zoom
      );
    }
  }

  worldToScreen(wx, wy, shakeX = 0, shakeY = 0) {
    const anchorX = this.width * 0.36;
    const anchorY = this.height * CAM_ANCHOR_Y;
    return {
      x: anchorX + (wx - this.camX) * this.zoom + shakeX,
      y: anchorY - (wy - this.camY) * this.zoom + shakeY,
    };
  }

  render(sim, alpha, realDt, isMenu = false, allowShake = true) {
    const ctx = this.ctx;
    const stage = sim.stage;
    const palette = stage.palette;
    const car = sim.getInterpolatedCar(alpha);

    this.updateCamera(sim, car, realDt, isMenu);
    this.updatePopups(realDt);

    const shakeMag = allowShake ? sim.screenShake * 11 : 0;
    const shakeX = shakeMag > 0.1 ? (Math.random() - 0.5) * 2 * shakeMag : 0;
    const shakeY = shakeMag > 0.1 ? (Math.random() - 0.5) * 2 * shakeMag : 0;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Sky gradient + celestial elements + parallax layers
    this.drawSky(ctx, stage, sim.time);
    this.drawParallaxMountains(ctx, stage);

    // 2. Terrain cross-section & distance posts
    this.drawTerrain(ctx, sim.terrain, stage, shakeX, shakeY);

    // 3. Pickups (fuel cans & Sats coins)
    this.drawPickups(ctx, sim.terrain.pickups, sim.time, shakeX, shakeY);

    // 4. Particles behind/around car
    this.drawParticles(ctx, sim.particles.particles, shakeX, shakeY);

    // 5. Vehicle & Driver
    this.drawVehicle(ctx, car, stage, shakeX, shakeY);

    // 6. Floating score / trick popups
    this.drawPopups(ctx, shakeX, shakeY);

    ctx.restore();
  }

  drawSky(ctx, stage, time) {
    const { width: w, height: h } = this;
    const p = stage.palette;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, p.skyTop);
    grad.addColorStop(0.55, p.skyMid);
    grad.addColorStop(1, p.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Twinkling stars for Lunar stage
    if (p.stars) {
      const starCount = 110;
      for (let i = 0; i < starCount; i++) {
        const sx =
          ((detRand(i, 11) * (w + 200) - this.camX * (0.4 + (i % 3) * 0.25)) % (w + 40) +
            (w + 40)) %
            (w + 40) -
          20;
        const sy = detRand(i, 29) * h * 0.68;
        const r = 0.6 + detRand(i, 43) * 1.5;
        const twinkle = 0.55 + 0.45 * Math.sin(time * (1.2 + detRand(i, 59) * 2.5) + i);
        ctx.fillStyle = `rgba(241, 245, 249, ${(twinkle * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Sun (Alpine / Desert)
    if (p.sunPos) {
      const sx = w * p.sunPos.x - (this.camX * 0.12) % (w * 0.4);
      const sy = h * p.sunPos.y;
      const r = p.sunPos.r;

      const glow = ctx.createRadialGradient(sx, sy, r * 0.3, sx, sy, r * 4.2);
      glow.addColorStop(0, p.sunGlow);
      glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 4.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = p.sunColor;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Luminous Earth in Lunar sky
    if (p.earth) {
      const ex = w * p.earth.x;
      const ey = h * p.earth.y;
      const r = p.earth.r;

      // Atmosphere glow
      const glow = ctx.createRadialGradient(ex, ey, r * 0.8, ex, ey, r * 2.3);
      glow.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
      glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(ex, ey, r * 2.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.arc(ex, ey, r, 0, Math.PI * 2);
      ctx.clip();

      // Ocean base
      const ocean = ctx.createRadialGradient(ex - r * 0.35, ey - r * 0.3, r * 0.2, ex, ey, r);
      ocean.addColorStop(0, '#38bdf8');
      ocean.addColorStop(0.65, '#1d4ed8');
      ocean.addColorStop(1, '#0f172a');
      ctx.fillStyle = ocean;
      ctx.fillRect(ex - r, ey - r, r * 2, r * 2);

      // Stylized continents
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.ellipse(ex - r * 0.22, ey - r * 0.12, r * 0.42, r * 0.24, -0.35, 0, Math.PI * 2);
      ctx.ellipse(ex + r * 0.28, ey + r * 0.16, r * 0.32, r * 0.22, 0.4, 0, Math.PI * 2);
      ctx.fill();

      // Cloud wisps
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.beginPath();
      ctx.ellipse(ex - r * 0.05, ey - r * 0.36, r * 0.55, r * 0.12, 0.15, 0, Math.PI * 2);
      ctx.ellipse(ex + r * 0.1, ey + r * 0.32, r * 0.45, r * 0.1, -0.2, 0, Math.PI * 2);
      ctx.fill();

      // Terminator shadow crescent
      ctx.fillStyle = 'rgba(2, 6, 23, 0.48)';
      ctx.beginPath();
      ctx.arc(ex + r * 0.46, ey + r * 0.15, r * 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Parallax drifting clouds (Alpine & Desert)
    if (p.clouds) {
      ctx.fillStyle = p.clouds;
      const span = w + 320;
      for (let i = 0; i < 7; i++) {
        const speed = 2.5 + (i % 3) * 1.6;
        const cx =
          ((detRand(i, 71) * span - this.camX * (2.2 + (i % 3) * 1.1) - time * speed) % span +
            span) %
            span -
          160;
        const cy = h * (0.11 + detRand(i, 83) * 0.24);
        const cw = 75 + detRand(i, 97) * 95;
        const ch = 16 + detRand(i, 103) * 16;

        const puffs = [
          [cx, cy, cw * 0.48, ch * 0.52],
          [cx - cw * 0.26, cy + ch * 0.14, cw * 0.3, ch * 0.4],
          [cx + cw * 0.25, cy + ch * 0.14, cw * 0.32, ch * 0.38],
        ];
        for (let j = 0; j < puffs.length; j++) {
          ctx.beginPath();
          ctx.ellipse(puffs[j][0], puffs[j][1], puffs[j][2], puffs[j][3], 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  drawParallaxMountains(ctx, stage) {
    const { width: w, height: h } = this;
    const p = stage.palette;

    const layers = [
      {
        color: p.farMountain,
        snow: p.snowCaps,
        parallax: 0.08,
        baseY: h * 0.62,
        amp: h * 0.18,
        freq: 0.0042,
        sharpness: stage.id === 'alpine' ? 1.55 : stage.id === 'desert' ? 0.7 : 0.95,
        seed: stage.seed + 1,
      },
      {
        color: p.midMountain,
        snow: stage.id === 'alpine' ? 'rgba(226, 238, 248, 0.22)' : null,
        parallax: 0.17,
        baseY: h * 0.72,
        amp: h * 0.13,
        freq: 0.0065,
        sharpness: stage.id === 'alpine' ? 1.3 : stage.id === 'desert' ? 0.65 : 0.9,
        seed: stage.seed + 2,
      },
      {
        color: p.nearHill,
        snow: null,
        parallax: 0.32,
        baseY: h * 0.82,
        amp: h * 0.085,
        freq: 0.0105,
        sharpness: 0.85,
        seed: stage.seed + 3,
      },
    ];

    for (let l = 0; l < layers.length; l++) {
      const layer = layers[l];
      const offsetPx = this.camX * PARALLAX_PX_PER_M * layer.parallax;
      const stepPx = 18;

      // Vertical parallax eases to a limit so long climbs can't push a layer off screen
      const maxShiftY = h * 0.1;
      const shiftY =
        maxShiftY * Math.tanh(((this.camY - 2) * layer.parallax * 6) / maxShiftY);

      ctx.beginPath();
      ctx.moveTo(0, h);

      const ridgeY = [];
      for (let x = 0; x <= w + stepPx; x += stepPx) {
        const sample = (x + offsetPx) * layer.freq;
        let v =
          Math.sin(sample + layer.seed * 0.17) * 0.55 +
          Math.sin(sample * 2.13 + layer.seed * 0.41) * 0.3 +
          Math.sin(sample * 4.07 + layer.seed * 0.73) * 0.15;

        if (layer.sharpness > 1.0) {
          v = 1 - Math.abs(v) * layer.sharpness;
        } else if (stage.id === 'lunar') {
          // Slight crater dips on lunar silhouette
          v = v * 0.75 - Math.max(0, Math.sin(sample * 3.1) - 0.65) * 0.9;
        }

        const y = layer.baseY - v * layer.amp + shiftY;
        ridgeY.push({ x, y });
        ctx.lineTo(x, y);
      }

      ctx.lineTo(w + stepPx, h);
      ctx.closePath();
      ctx.fillStyle = layer.color;
      ctx.fill();

      // Subtle snow rim highlight on alpine peaks
      if (layer.snow) {
        ctx.beginPath();
        for (let i = 0; i < ridgeY.length; i++) {
          const pt = ridgeY[i];
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.lineWidth = 3;
        ctx.strokeStyle = layer.snow;
        ctx.stroke();
      }
    }
  }

  drawTerrain(ctx, terrain, stage, shakeX, shakeY) {
    const p = stage.palette;
    const anchorX = this.width * 0.36;
    const leftWorldX = this.camX - anchorX / this.zoom - 4;
    const rightWorldX = this.camX + (this.width - anchorX) / this.zoom + 4;

    const minIdx = Math.max(terrain.startIndex, Math.floor(leftWorldX / TERRAIN_STEP) - 1);
    const maxIdx = Math.min(
      terrain.startIndex + terrain.heights.length - 1,
      Math.ceil(rightWorldX / TERRAIN_STEP) + 1
    );
    if (maxIdx <= minIdx) return;

    // Collect screen points for visible terrain polyline
    const pts = [];
    let minScreenY = this.height;
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      const wx = idx * TERRAIN_STEP;
      const wy = terrain.getVertexY(idx);
      const sp = this.worldToScreen(wx, wy, shakeX, shakeY);
      pts.push({ idx, wx, wy, x: sp.x, y: sp.y });
      if (sp.y < minScreenY) minScreenY = sp.y;
    }

    // Main soil cross-section fill
    ctx.beginPath();
    ctx.moveTo(pts[0].x, this.height + 60);
    for (let i = 0; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.lineTo(pts[pts.length - 1].x, this.height + 60);
    ctx.closePath();

    const soilGrad = ctx.createLinearGradient(0, minScreenY, 0, this.height);
    soilGrad.addColorStop(0, p.soilTop);
    soilGrad.addColorStop(0.35, p.soilMid);
    soilGrad.addColorStop(1, p.soilDeep);
    ctx.fillStyle = soilGrad;
    ctx.fill();

    // Subsurface geological strata & pebbles (clipped to terrain fill)
    ctx.save();
    ctx.clip();

    // Strata waves parallel to surface
    ctx.strokeStyle = p.strata;
    ctx.lineWidth = Math.max(4, this.zoom * 0.24);
    for (let band = 1; band <= 4; band++) {
      const depthPx = band * this.zoom * 1.15;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const sy = pts[i].y + depthPx + Math.sin(pts[i].wx * 0.35 + band) * 5;
        if (i === 0) ctx.moveTo(pts[i].x, sy);
        else ctx.lineTo(pts[i].x, sy);
      }
      ctx.stroke();
    }

    // Deterministic rocks/pebbles inside soil
    ctx.fillStyle = p.pebble;
    for (let i = 0; i < pts.length; i += 2) {
      const idx = pts[i].idx;
      const r1 = detRand(idx, stage.seed + 301);
      if (r1 < 0.45) continue;
      const depth = (0.55 + detRand(idx, stage.seed + 307) * 3.8) * this.zoom;
      const rx = (0.14 + detRand(idx, stage.seed + 311) * 0.24) * this.zoom;
      const ry = rx * (0.55 + detRand(idx, stage.seed + 313) * 0.35);
      ctx.beginPath();
      ctx.ellipse(pts[i].x, pts[i].y + depth, rx, ry, r1 * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Thick top surface crust
    const crustThickness = Math.max(5, this.zoom * 0.22);
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i].x, pts[i].y + crustThickness * 0.3);
      else ctx.lineTo(pts[i].x, pts[i].y + crustThickness * 0.3);
    }
    ctx.lineWidth = crustThickness;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = p.surfaceEdge;
    ctx.stroke();

    // Bright upper surface rim
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
      else ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.lineWidth = Math.max(2.5, this.zoom * 0.11);
    ctx.strokeStyle = p.surfaceTop;
    ctx.stroke();

    // Stage-specific surface detail (grass blades / sand crests / lunar dust specks)
    if (p.surfaceType === 'grass') {
      ctx.strokeStyle = p.surfaceHighlight;
      ctx.lineWidth = 1.6;
      for (let i = 0; i < pts.length; i++) {
        const idx = pts[i].idx;
        if (detRand(idx, 501) > 0.55) {
          const bx = pts[i].x;
          const by = pts[i].y;
          const gh = (0.14 + detRand(idx, 509) * 0.14) * this.zoom;
          const lean = (detRand(idx, 521) - 0.5) * 6;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + lean, by - gh);
          ctx.stroke();
        }
      }
    }

    // Distance marker flags every 50m (starting at 50m)
    const firstMark = Math.max(50, Math.ceil(leftWorldX / 50) * 50);
    for (let mx = firstMark; mx <= rightWorldX; mx += 50) {
      const my = terrain.getHeight(mx);
      const sp = this.worldToScreen(mx, my, shakeX, shakeY);
      const poleH = this.zoom * 1.45;

      // Pole
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y + 2);
      ctx.lineTo(sp.x, sp.y - poleH);
      ctx.stroke();

      // Flag badge
      const label = `${mx}m`;
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(label).width;
      const bw = tw + 12;
      const bh = 18;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = stage.accent;
      ctx.lineWidth = 1.5;
      this.roundRect(ctx, sp.x, sp.y - poleH, bw, bh, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(label, sp.x + 6, sp.y - poleH + bh / 2 + 0.5);
    }
  }

  drawPickups(ctx, pickups, time, shakeX, shakeY) {
    const anchorX = this.width * 0.36;
    const leftX = this.camX - anchorX / this.zoom - 3;
    const rightX = this.camX + (this.width - anchorX) / this.zoom + 3;

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (p.collected || p.x < leftX || p.x > rightX) continue;

      const bob = Math.sin(time * 4.2 + p.phase) * 0.14;
      const sp = this.worldToScreen(p.x, p.y + bob, shakeX, shakeY);
      const scale = this.zoom;

      if (p.type === 'fuel') {
        // Pulsing warm glow behind fuel can
        const pulse = 0.85 + 0.15 * Math.sin(time * 6 + p.phase);
        const glowR = scale * 0.95 * pulse;
        ctx.drawImage(this.fuelGlowSprite, sp.x - glowR, sp.y - glowR, glowR * 2, glowR * 2);

        // Red jerrycan body
        const w = scale * 0.66;
        const h = scale * 0.78;
        ctx.save();
        ctx.translate(sp.x, sp.y);

        // Nozzle cap
        ctx.fillStyle = '#fde047';
        ctx.fillRect(w * 0.08, -h * 0.62, w * 0.26, h * 0.16);

        // Handle cutout outline
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(2, scale * 0.08);
        ctx.beginPath();
        ctx.moveTo(-w * 0.32, -h * 0.46);
        ctx.lineTo(-w * 0.32, -h * 0.6);
        ctx.lineTo(w * 0.04, -h * 0.6);
        ctx.lineTo(w * 0.04, -h * 0.46);
        ctx.stroke();

        // Can body
        ctx.fillStyle = '#dc2626';
        ctx.strokeStyle = '#fca5a5';
        ctx.lineWidth = 1.6;
        this.roundRect(ctx, -w / 2, -h / 2, w, h, Math.max(3, scale * 0.1));
        ctx.fill();
        ctx.stroke();

        // White embossed X / Fuel icon
        ctx.fillStyle = '#fef2f2';
        ctx.font = `800 ${Math.max(9, Math.round(scale * 0.34))}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('F', 0, scale * 0.03);

        ctx.restore();
      } else if (p.type === 'coin') {
        const r = scale * 0.36;
        const shimmer = 0.85 + 0.15 * Math.cos(time * 5 + p.phase);

        // Soft gold glow
        const glowR = r * 1.9;
        ctx.drawImage(this.coinGlowSprite, sp.x - glowR, sp.y - glowR, glowR * 2, glowR * 2);

        // Coin face, squeezed horizontally for the shimmer
        const halfH = (r * (COIN_SPRITE_R + 2)) / COIN_SPRITE_R;
        const halfW = halfH * shimmer;
        ctx.drawImage(this.coinSprite, sp.x - halfW, sp.y - halfH, halfW * 2, halfH * 2);
      }
    }
  }

  drawParticles(ctx, particles, shakeX, shakeY) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const frac = Math.max(0, p.life / p.maxLife);
      const sp = this.worldToScreen(p.x, p.y, shakeX, shakeY);
      const r = (p.sizeEnd + (p.size - p.sizeEnd) * frac) * this.zoom;
      if (r <= 0.3) continue;

      ctx.globalAlpha = p.alpha * frac;
      if (p.glow) {
        const half = r * GLOW_SPREAD;
        ctx.drawImage(this.getGlowSprite(p.color), sp.x - half, sp.y - half, half * 2, half * 2);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  drawVehicle(ctx, car, stage, shakeX, shakeY) {
    const sp = this.worldToScreen(car.x, car.y, shakeX, shakeY);
    const z = this.zoom;

    ctx.save();
    ctx.translate(sp.x, sp.y);
    // Physics +angle is counterclockwise (+y up); canvas +angle is clockwise (+y down)
    ctx.rotate(-car.angle);

    // Subtle headlight beam (extra dramatic on Lunar stage)
    const beamAlpha = stage.id === 'lunar' ? 0.22 : 0.08;
    const beamGrad = ctx.createLinearGradient(1.65 * z, -0.2 * z, 7.2 * z, -0.2 * z);
    beamGrad.addColorStop(0, `rgba(254, 249, 195, ${beamAlpha})`);
    beamGrad.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(1.65 * z, -0.28 * z);
    ctx.lineTo(7.2 * z, -1.35 * z);
    ctx.lineTo(7.2 * z, 0.85 * z);
    ctx.lineTo(1.65 * z, -0.1 * z);
    ctx.closePath();
    ctx.fill();

    // 1. Draw articulated suspension struts & coil springs behind chassis/wheels
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      const mx = w.mx * z;
      const my = -w.my * z;
      const hubX = mx;
      const hubY = my + w.ext * z; // +y down in canvas = suspension extension

      // Control arm link from center underbody to hub
      const pivotX = (i === 0 ? -0.45 : 0.45) * z;
      const pivotY = 0.12 * z;
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(3, z * 0.11);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pivotX, pivotY);
      ctx.lineTo(hubX, hubY);
      ctx.stroke();

      // Inner shock absorber shaft
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(2, z * 0.065);
      ctx.beginPath();
      ctx.moveTo(mx, my - 0.14 * z);
      ctx.lineTo(hubX, hubY);
      ctx.stroke();

      // Animated zigzag coil spring
      const coils = 5;
      const topY = my - 0.04 * z;
      const botY = hubY - 0.14 * z;
      const spanY = Math.max(4, botY - topY);
      const coilW = z * 0.11;
      ctx.strokeStyle = '#f7931a';
      ctx.lineWidth = Math.max(1.8, z * 0.055);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(mx, topY);
      for (let c = 1; c <= coils; c++) {
        const yMid = topY + ((c - 0.5) / coils) * spanY;
        const yEnd = topY + (c / coils) * spanY;
        const side = c % 2 === 0 ? 1 : -1;
        ctx.lineTo(mx + side * coilW, yMid);
        ctx.lineTo(mx, yEnd);
      }
      ctx.stroke();
    }

    // 2. Driver seated in cockpit (torso + arms + bobbing visor helmet)
    const bobX = car.headBobX * z;
    const bobY = -Math.min(0.05, car.headBobY) * z; // helmet stays under the roll cage

    // Seat back
    ctx.fillStyle = '#1e293b';
    this.roundRect(ctx, -0.62 * z, -0.78 * z, 0.24 * z, 0.62 * z, 0.06 * z);
    ctx.fill();

    // Driver torso
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(-0.24 * z, -0.58 * z, 0.22 * z, 0.3 * z, -0.18, 0, Math.PI * 2);
    ctx.fill();

    // Orange racing jacket stripe
    ctx.strokeStyle = '#f7931a';
    ctx.lineWidth = Math.max(2, z * 0.07);
    ctx.beginPath();
    ctx.moveTo(-0.34 * z, -0.45 * z);
    ctx.lineTo(-0.14 * z, -0.7 * z);
    ctx.stroke();

    // Arm reaching to steering wheel
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(3, z * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-0.18 * z, -0.64 * z);
    ctx.lineTo(0.28 * z, -0.56 * z);
    ctx.stroke();

    // Driver helmet
    const hx = VEHICLE_SPEC.driverHead.lx * z + bobX;
    const hy = -VEHICLE_SPEC.driverHead.ly * z + bobY;
    const hr = VEHICLE_SPEC.driverHead.r * z;

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(1.5, z * 0.045);
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Helmet racing stripe
    ctx.strokeStyle = '#f7931a';
    ctx.lineWidth = Math.max(2, z * 0.06);
    ctx.beginPath();
    ctx.arc(hx, hy, hr * 0.86, -Math.PI * 0.85, -Math.PI * 0.25);
    ctx.stroke();

    // Visor
    ctx.fillStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.moveTo(hx + hr * 0.15, hy - hr * 0.38);
    ctx.quadraticCurveTo(hx + hr * 1.05, hy - hr * 0.25, hx + hr * 0.92, hy + hr * 0.26);
    ctx.lineTo(hx + hr * 0.18, hy + hr * 0.22);
    ctx.closePath();
    ctx.fill();

    // 3. Roll cage & tubular frame
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = Math.max(2.5, z * 0.085);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-1.35 * z, -0.35 * z);
    // Top bar matches the physics roof points (top edge at 1.42, above the helmet)
    ctx.lineTo(-0.88 * z, -1.38 * z);
    ctx.lineTo(0.44 * z, -1.38 * z);
    ctx.lineTo(0.95 * z, -0.35 * z);
    // Cross brace
    ctx.moveTo(-0.88 * z, -1.38 * z);
    ctx.lineTo(-0.55 * z, -0.25 * z);
    ctx.stroke();

    // 4. Exhaust & Turbo Thruster Nozzle at rear
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    // Exhaust pipe
    ctx.beginPath();
    ctx.rect(-1.82 * z, -0.27 * z, 0.36 * z, 0.11 * z);
    ctx.fill();
    ctx.stroke();

    // Turbo thruster cone
    ctx.fillStyle = car.turboActive ? '#38bdf8' : '#334155';
    ctx.beginPath();
    ctx.moveTo(-1.55 * z, -0.45 * z);
    ctx.lineTo(-1.88 * z, -0.52 * z);
    ctx.lineTo(-1.88 * z, -0.28 * z);
    ctx.lineTo(-1.55 * z, -0.32 * z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 5. Sleek off-road buggy body shell
    const bodyGrad = ctx.createLinearGradient(0, -0.55 * z, 0, 0.25 * z);
    bodyGrad.addColorStop(0, '#334155');
    bodyGrad.addColorStop(0.55, '#1e293b');
    bodyGrad.addColorStop(1, '#0f172a');

    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = Math.max(1.5, z * 0.045);
    ctx.beginPath();
    ctx.moveTo(-1.68 * z, -0.05 * z);
    ctx.lineTo(-1.58 * z, -0.46 * z);
    ctx.lineTo(-0.82 * z, -0.5 * z);
    ctx.lineTo(-0.62 * z, -0.24 * z);
    ctx.lineTo(0.42 * z, -0.24 * z);
    ctx.lineTo(0.78 * z, -0.46 * z);
    ctx.lineTo(1.66 * z, -0.32 * z);
    ctx.lineTo(1.78 * z, -0.04 * z);
    ctx.lineTo(1.52 * z, 0.16 * z);
    ctx.lineTo(-1.48 * z, 0.16 * z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // SatsLab signature orange livery stripe along the side
    ctx.fillStyle = '#f7931a';
    ctx.beginPath();
    ctx.moveTo(-1.52 * z, -0.22 * z);
    ctx.lineTo(1.66 * z, -0.18 * z);
    ctx.lineTo(1.7 * z, -0.06 * z);
    ctx.lineTo(-1.56 * z, -0.08 * z);
    ctx.closePath();
    ctx.fill();

    // Headlight lens
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.ellipse(1.68 * z, -0.22 * z, 0.09 * z, 0.07 * z, 0.2, 0, Math.PI * 2);
    ctx.fill();

    // Front skid plate bumper
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(2, z * 0.07);
    ctx.beginPath();
    ctx.moveTo(1.48 * z, 0.16 * z);
    ctx.lineTo(1.84 * z, -0.02 * z);
    ctx.stroke();

    // 6. Rotating knobby tires (drawn on top of suspension struts)
    const wheelR = VEHICLE_SPEC.wheelRadius * z;
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      const hubX = w.mx * z;
      const hubY = -w.my * z + w.ext * z;
      this.drawWheel(ctx, hubX, hubY, wheelR, w.rot);
    }

    ctx.restore();
  }

  drawWheel(ctx, x, y, r, rot) {
    ctx.save();
    ctx.translate(x, y);
    // Positive forward spin rotates clockwise visually (rolling right)
    ctx.rotate(rot);

    // Outer knobby tire treads
    const lugs = 12;
    ctx.fillStyle = '#0f172a';
    for (let i = 0; i < lugs; i++) {
      const a = (i / lugs) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillRect(-r * 0.14, -r * 1.07, r * 0.28, r * 0.18);
      ctx.restore();
    }

    // Tire sidewall
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#020617';
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Sidewall accent ring
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = Math.max(1, r * 0.05);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
    ctx.stroke();

    // Alloy rim
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
    ctx.fill();

    // Inner dark dish
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
    ctx.fill();

    // 5 bright alloy spokes (makes rotation unmistakable)
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r * 0.48, Math.sin(a) * r * 0.48);
      ctx.stroke();
    }

    // Center hub cap with SatsLab orange bolt
    ctx.fillStyle = '#f7931a';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  drawPopups(ctx, shakeX, shakeY) {
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      const frac = clamp(p.life / p.maxLife, 0, 1);
      const sp = this.worldToScreen(p.x, p.y, shakeX, shakeY);
      const scale = frac > 0.85 ? 0.85 + ((1 - frac) / 0.15) * 0.3 : 1.0;

      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = clamp(frac * 1.5, 0, 1);
      ctx.font = `800 ${p.size || 19}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.88)';
      ctx.strokeText(p.text, 0, 0);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
  }

  roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}
