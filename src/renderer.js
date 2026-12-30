// Crisp DPR-aware Canvas 2D renderer: camera, terrain, pickups, articulated suspension buggy,
// particles, speed effects and popups. Sprites come from sprites.js, backgrounds from scenery.js,
// ground detail and props from props.js; all of them are baked once per stage.

import { TERRAIN_STEP } from './terrain.js';
import { VEHICLE_SPEC } from './physics.js';
import { nextGateAfter } from './modes.js';
import {
  COIN_SPRITE_R,
  FUEL_SPRITE_HALF_M,
  GLOW_SPREAD,
  PUFF_SPREAD,
  ParticleSprites,
  WHEEL_SPRITE_SCALE,
  clamp,
  detRand,
  drawProp,
  makeCoinSprite,
  makeFlameSprite,
  makeFuelBeamSprite,
  makeFuelCanSprite,
  makeRadialSprite,
  makeShadowSprite,
  makeTrackSprites,
  makeWheelSprites,
  smooth01,
} from './sprites.js';
import { Scenery } from './scenery.js';
import { bakeDetails, bakeProps, bakeTumbleweed, drawDetails, drawProps } from './props.js';

// Camera framing (fractions of screen size)
const CAM_ANCHOR_X = 0.36;
const CAM_ANCHOR_Y = 0.6;
const CAM_CAR_TOP = 0.16; // keep the car's roof below this line
const CAM_GROUND_BOTTOM = 0.86; // keep the ground under the car above this line
const CAM_MIN_ZOOM_FRAC = 0.3; // of base zoom
const CAM_MAX_VIEW_WIDTH = 280; // meters; stays inside the generated/kept terrain window

// Menu framing: the buggy parks in the gutter left of the centred card (see .menu-card)
const MENU_CARD_WIDTH = 780;
const MENU_CARD_MARGIN = 20;
const MENU_MIN_GUTTER = 84; // px; narrower screens have no usable gutter
const CAR_LENGTH = 4.1; // meters, bumper to exhaust plus breathing room

// Popups
const POPUP_FOLLOW = 0.9; // fraction of car velocity, so text stays with the action
const POPUP_LIFE = 1.35;
const POPUP_MARGIN = { side: 14, top: 142, bottom: 118 }; // clear of the HUD panels
const POPUP_MERGE_TIME = 0.6; // seconds in which "+N" pickups add up into one popup

// Wheel spin (rad/s) range over which the sharp sprite hands over to the blurred one
const WHEEL_BLUR_START = 18;
const WHEEL_BLUR_FULL = 32;

const FUEL_BEAM_WIDTH = 1.5; // meters
const FUEL_BEAM_EXTRA = 1.1; // from the reach of the car's centre down to its wheels
const ZONE_SIGN_LEAD = 5; // meters between a zone's warning sign and the zone

const STREAK_COUNT = 12;
const STREAK_MIN_SPEED = 22; // m/s
const RESIZE_SETTLE_MS = 180;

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
    this.fxTime = 0; // visual clock: stops on pause, keeps running on the game-over screen
    this.landingKick = 0;
    this.streakLevel = 0;
    this.turboLevel = 0;
    this.wheelBlur = [0, 0];
    this.tumbleweed = null;
    this.tumbleweedDelay = 3;

    this.reducedMotion = false;
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (motionQuery) {
      this.reducedMotion = motionQuery.matches;
      motionQuery.addEventListener?.('change', (e) => {
        this.reducedMotion = e.matches;
      });
    }

    // Stage-independent sprites
    this.coinSprite = makeCoinSprite();
    this.fuelSprite = makeFuelCanSprite();
    this.coinGlowSprite = makeRadialSprite(48, [
      [0, 'rgba(247, 147, 26, 0.36)'],
      [0.1, 'rgba(247, 147, 26, 0.36)'],
      [1, 'rgba(247, 147, 26, 0)'],
    ]);
    this.fuelGlowSprite = makeRadialSprite(48, [
      [0, 'rgba(239, 68, 68, 0.42)'],
      [0.1, 'rgba(239, 68, 68, 0.42)'],
      [1, 'rgba(239, 68, 68, 0)'],
    ]);
    this.fuelBeamSprite = makeFuelBeamSprite();
    this.trackSprites = makeTrackSprites();
    this.shadowSprite = makeShadowSprite();
    this.wheelSprites = makeWheelSprites();
    this.flameOuter = makeFlameSprite('#fbbf24', '#f97316', '#dc2626');
    this.flameCore = makeFlameSprite('#ffffff', '#bae6fd', '#fde047');
    this.particleSprites = new ParticleSprites();

    // Stage sprites, baked on first use (see ensureStageAssets)
    this.scenery = null;
    this.details = null;
    this.props = null;
    this.tumbleweedSprite = null;
    this.resizedAt = -Infinity;

    this.resize();
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.resizedAt = performance.now();
  }

  // Bake everything on a stage change; after a resize only the strips are redone, once it settles
  ensureStageAssets(stage) {
    if (!this.scenery || this.scenery.stage.id !== stage.id) {
      this.scenery = new Scenery(stage, this.height, this.dpr);
      this.details = bakeDetails(stage);
      this.props = bakeProps(stage);
      this.tumbleweedSprite = stage.palette.weather === 'dust' ? bakeTumbleweed(stage) : null;
      return;
    }
    const stale = this.scenery.height !== this.height || this.scenery.dpr !== this.dpr;
    if (stale && performance.now() - this.resizedAt > RESIZE_SETTLE_MS) {
      this.scenery.bakeStrips(this.height, this.dpr);
    }
  }

  resetCamera(x, y) {
    this.camX = x + 3.5;
    this.camY = y + 1.2;
    this.zoom = this.getBaseZoom();
    this.initializedCam = true;
    this.popups.length = 0;
    this.landingKick = 0;
    this.streakLevel = 0;
    this.turboLevel = 0;
    this.wheelBlur.fill(0);
    this.tumbleweed = null;
    this.tumbleweedDelay = 3;
  }

  getBaseZoom() {
    return clamp(Math.min(this.width / 26, this.height / 14.5), 26, 52);
  }

  // ---------- Popups ----------

  addPopup(text, worldX, worldY, color = '#fef08a', size = 19) {
    const amount = /^\+(\d+)$/.exec(text);
    if (amount) {
      // Popups travel with the car, so a coin arc would stack up; add the amounts instead
      const open = this.popups.find((p) => p.amount && p.maxLife - p.life < POPUP_MERGE_TIME);
      if (open) {
        open.amount += Number(amount[1]);
        open.text = `+${open.amount}`;
        open.life = open.maxLife;
        open.x = worldX;
        open.y = Math.max(open.y, worldY);
        open.halfW = 0;
        return;
      }
    }

    // Start above any fresh popup already sitting in the same spot
    let y = worldY;
    for (const p of this.popups) {
      if (Math.abs(p.x - worldX) < 4 && Math.abs(p.y - y) < 0.7) y = p.y + 0.75;
    }

    this.popups.push({
      text,
      x: worldX,
      y,
      color,
      size,
      amount: amount ? Number(amount[1]) : 0,
      halfW: 0, // measured on first draw
      life: POPUP_LIFE,
      maxLife: POPUP_LIFE,
    });
  }

  updatePopups(dt, carVx) {
    let write = 0;
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += carVx * POPUP_FOLLOW * dt;
      p.y += dt * 1.45;
      this.popups[write++] = p;
    }
    this.popups.length = write;
  }

  // ---------- Camera ----------

  updateMenuCamera(car) {
    const baseZoom = this.getBaseZoom() * 0.96;
    const cardW = Math.min(MENU_CARD_WIDTH, this.width - MENU_CARD_MARGIN * 2);
    const gutter = (this.width - cardW) / 2;
    if (gutter >= MENU_MIN_GUTTER) {
      // Shrink to fit the gutter if needed, then centre the car in it
      this.zoom = Math.min(baseZoom, (gutter * 0.9) / CAR_LENGTH);
      this.camX = car.x + (CAM_ANCHOR_X * this.width - gutter / 2) / this.zoom;
    } else {
      this.zoom = baseZoom;
      this.camX = car.x + 4.5;
    }
    this.camY = car.y + 1.4;
  }

  updateCamera(sim, interpCar, dt, isMenu = false) {
    if (isMenu) {
      this.updateMenuCamera(interpCar);
      return;
    }

    const baseZoom = this.getBaseZoom();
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
    return {
      x: this.width * CAM_ANCHOR_X + (wx - this.camX) * this.zoom + shakeX,
      y: this.height * CAM_ANCHOR_Y - (wy - this.camY) * this.zoom + shakeY,
    };
  }

  // Layered sines instead of per-frame noise, plus a short downward dip on impacts.
  // sim.screenShake supplies the decay.
  getShake(sim, dt, allowShake) {
    if (!allowShake || this.reducedMotion) {
      this.landingKick = 0;
      return { x: 0, y: 0 };
    }
    const s = clamp(sim.screenShake, 0, 1);
    this.landingKick += (s * 9 - this.landingKick) * (1 - Math.exp(-dt * 26));
    if (s <= 0.005) return { x: 0, y: this.landingKick };

    const t = this.fxTime;
    const amp = 3 * s + 7 * s * s;
    return {
      x: amp * 0.8 * (0.6 * Math.sin(t * 43 + 1.3) + 0.4 * Math.sin(t * 71 + 4.1)),
      y: amp * (0.6 * Math.sin(t * 51 + 2.6) + 0.4 * Math.sin(t * 83 + 0.4)) + this.landingKick,
    };
  }

  // ---------- Frame ----------

  // dt drives every visual effect: pass 0 to freeze them (pause).
  // carFrozen: the simulation has stopped (game over) but effects still play out.
  render(sim, alpha, dt, { isMenu = false, allowShake = true, carFrozen = false } = {}) {
    const ctx = this.ctx;
    const { width: w, height: h } = this;
    const stage = sim.stage;
    const car = sim.getInterpolatedCar(alpha);
    const vx = carFrozen ? 0 : sim.car.vx;
    const speed = carFrozen ? 0 : Math.hypot(sim.car.vx, sim.car.vy);

    this.ensureStageAssets(stage);
    this.fxTime += dt;
    this.updateCamera(sim, car, dt, isMenu);
    this.updatePopups(dt, vx);
    const { x: shakeX, y: shakeY } = this.getShake(sim, dt, allowShake);

    const ease = 1 - Math.exp(-dt * 9);
    this.turboLevel += ((car.turboActive && !carFrozen ? 1 : 0) - this.turboLevel) * ease;
    const streakTarget = Math.max(
      clamp((speed - STREAK_MIN_SPEED) / 10, 0, 1),
      car.turboActive && !carFrozen ? 0.75 : 0
    );
    this.streakLevel += (streakTarget - this.streakLevel) * ease;

    const view = {
      ox: w * CAM_ANCHOR_X - this.camX * this.zoom + shakeX,
      oy: h * CAM_ANCHOR_Y + this.camY * this.zoom + shakeY,
      zoom: this.zoom,
      left: this.camX - (w * CAM_ANCHOR_X) / this.zoom,
      right: this.camX + (w * (1 - CAM_ANCHOR_X)) / this.zoom,
    };

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Sky and baked parallax landscape
    this.scenery.drawSky(ctx, w, h, this.camX, sim.time, this.fxTime, this.reducedMotion);
    this.scenery.drawStrips(ctx, w, h, this.camX, this.camY);

    // 2. Background props, their feet hidden by the terrain drawn next
    drawProps(ctx, this.props, stage, sim.terrain, view);
    this.drawTumbleweed(ctx, sim.terrain, view, dt);

    // 3. Terrain cross-section with its zones, posts, gates, finish line; weather, car shadow
    this.drawTerrain(ctx, sim.terrain, stage, view);
    this.drawTrackMarkers(ctx, sim, view);
    this.scenery.drawWeather(ctx, w, h, this.camX, this.camY, this.fxTime);
    this.drawCarShadow(ctx, sim.terrain, car, view);

    // 4. Pickups (fuel cans & Sats coins)
    this.drawPickups(ctx, sim.terrain.pickups, sim.time, view, stage.fuelReachUp);

    // 5. Particles behind/around car
    this.drawParticles(ctx, sim.particles.particles, stage, view);

    // 6. Vehicle & Driver
    this.drawVehicle(ctx, car, stage, shakeX, shakeY, dt, carFrozen);

    // 7. Speed streaks and floating popups
    this.drawSpeedStreaks(ctx);
    this.drawPopups(ctx, shakeX, shakeY);

    ctx.restore();
  }

  // Now and then a tumbleweed rolls through the desert background
  drawTumbleweed(ctx, terrain, view, dt) {
    if (!this.tumbleweedSprite || this.reducedMotion) return;
    if (!this.tumbleweed) {
      this.tumbleweedDelay -= dt;
      if (this.tumbleweedDelay > 0) return;
      this.tumbleweed = { x: view.right + 2, rot: 0, speed: 3.5 + Math.random() * 3 };
    }
    const t = this.tumbleweed;
    t.x -= t.speed * dt;
    t.rot -= (t.speed / 0.45) * dt;
    if (t.x < view.left - 3 || t.x > view.right + 30) {
      this.tumbleweed = null;
      this.tumbleweedDelay = 5 + Math.random() * 9;
      return;
    }
    const y = terrain.getHeight(t.x) + 0.42 + Math.abs(Math.sin(t.x * 0.55)) * 0.55;
    drawProp(ctx, this.tumbleweedSprite, view.ox + t.x * view.zoom, view.oy - y * view.zoom, view.zoom, t.rot);
  }

  drawTerrain(ctx, terrain, stage, view) {
    const p = stage.palette;
    const zoom = this.zoom;
    const leftWorldX = view.left - 4;
    const rightWorldX = view.right + 4;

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
      const y = view.oy - wy * zoom;
      pts.push({ idx, wx, wy, x: view.ox + wx * zoom, y });
      if (y < minScreenY) minScreenY = y;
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
    ctx.lineWidth = Math.max(2, zoom * 0.24);
    for (let band = 1; band <= 4; band++) {
      const depthPx = band * zoom * 1.15;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const sy = pts[i].y + depthPx + Math.sin(pts[i].wx * 0.35 + band) * zoom * 0.11;
        if (i === 0) ctx.moveTo(pts[i].x, sy);
        else ctx.lineTo(pts[i].x, sy);
      }
      ctx.stroke();
    }

    // Deterministic rocks/pebbles inside soil
    ctx.fillStyle = p.pebble;
    for (let i = 0; i < pts.length; i++) {
      const idx = pts[i].idx;
      if (idx % 2 !== 0) continue; // by world index, so pebbles don't flicker while scrolling
      const r1 = detRand(idx, stage.seed + 301);
      if (r1 < 0.45) continue;
      const depth = (0.55 + detRand(idx, stage.seed + 307) * 3.8) * zoom;
      const rx = (0.14 + detRand(idx, stage.seed + 311) * 0.24) * zoom;
      const ry = rx * (0.55 + detRand(idx, stage.seed + 313) * 0.35);
      ctx.beginPath();
      ctx.ellipse(pts[i].x, pts[i].y + depth, rx, ry, r1 * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Thick top surface crust
    const crustThickness = Math.max(5, zoom * 0.22);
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
    ctx.lineWidth = Math.max(2.5, zoom * 0.11);
    ctx.strokeStyle = p.surfaceTop;
    ctx.stroke();

    // Grass and stones / sand ripples and lips / craters and regolith rocks
    drawDetails(ctx, this.details, stage, pts, zoom, terrain.zones.list);
    this.drawZones(ctx, terrain, pts, view);

    // Distance marker flags every 50m (starting at 50m)
    const firstMark = Math.max(50, Math.ceil(leftWorldX / 50) * 50);
    for (let mx = firstMark; mx <= rightWorldX; mx += 50) {
      const sx = view.ox + mx * zoom;
      const sy = view.oy - terrain.getHeight(mx) * zoom;
      const poleH = zoom * 1.45;

      // Pole, with a dark edge so it reads against bright skies
      ctx.beginPath();
      ctx.moveTo(sx, sy + 2);
      ctx.lineTo(sx, sy - poleH);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.9)';
      ctx.lineWidth = 2;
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
      this.roundRect(ctx, sx, sy - poleH, bw, bh, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(label, sx + 6, sy - poleH + bh / 2 + 0.5);
    }
  }

  // Path along the surface of one zone, `lower` pixels below it, reusing the visible points
  traceZone(ctx, terrain, pts, zone, view, lower) {
    const z = view.zoom;
    const from = Math.max(zone.start, pts[0].wx);
    const to = Math.min(zone.end, pts[pts.length - 1].wx);
    ctx.beginPath();
    ctx.moveTo(view.ox + from * z, view.oy - terrain.getHeight(from) * z + lower);
    for (let i = Math.max(0, Math.ceil(from / TERRAIN_STEP) - pts[0].idx); i < pts.length; i++) {
      if (pts[i].wx >= to) break;
      ctx.lineTo(pts[i].x, pts[i].y + lower);
    }
    ctx.lineTo(view.ox + to * z, view.oy - terrain.getHeight(to) * z + lower);
  }

  // Each zone has its own shape as well as its own colour: spiky glossy ice, humped soft sand, or a
  // plate with chevrons. A warning sign stands just ahead of each.
  drawZones(ctx, terrain, pts, view) {
    const z = view.zoom;
    const first = pts[0].wx;
    const last = pts[pts.length - 1].wx;
    const surfaceY = (x) => view.oy - terrain.getHeight(x) * z;

    for (const zone of terrain.zones.list) {
      if (zone.end < first || zone.start - ZONE_SIGN_LEAD > last) continue;

      const signX = zone.start - ZONE_SIGN_LEAD;
      drawProp(ctx, this.trackSprites.signs[zone.type], view.ox + signX * z, surfaceY(signX), z);
      if (zone.start > last) continue;

      if (zone.type === 'pad') {
        const x = (zone.start + zone.end) / 2;
        const slope = (terrain.getHeight(x + 1) - terrain.getHeight(x - 1)) / 2;
        drawProp(ctx, this.trackSprites.pad, view.ox + x * z, surfaceY(x), z, -Math.atan(slope));
        continue;
      }

      const ice = zone.type === 'ice';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'butt';
      this.traceZone(ctx, terrain, pts, zone, view, z * 0.17);
      ctx.strokeStyle = ice ? '#38a3d8' : '#7c3a0c';
      ctx.lineWidth = z * 0.46;
      ctx.stroke();

      // Icicles below the crust, or humps of loose sand on top of it
      ctx.fillStyle = ice ? '#7dd3fc' : '#a8601a';
      ctx.beginPath();
      const spacing = ice ? 0.9 : 1.15;
      const count = Math.floor((zone.end - zone.start) / spacing);
      for (let i = 0; i < count; i++) {
        const x0 = zone.start + i * spacing;
        const x1 = x0 + spacing;
        if (x1 < first || x0 > last) continue;
        const px0 = view.ox + x0 * z;
        const px1 = view.ox + x1 * z;
        const y0 = surfaceY(x0);
        const y1 = surfaceY(x1);
        const mid = (y0 + y1) / 2;
        if (ice) {
          const depth = (0.65 + 0.4 * detRand(i, 877)) * z;
          ctx.moveTo(px0, y0 + z * 0.3);
          ctx.lineTo((px0 + px1) / 2, mid + depth);
          ctx.lineTo(px1, y1 + z * 0.3);
        } else {
          ctx.moveTo(px0, y0 + z * 0.12);
          ctx.quadraticCurveTo((px0 + px1) / 2, mid - z * 0.3, px1, y1 + z * 0.12);
        }
      }
      ctx.fill();
      if (!ice) {
        ctx.strokeStyle = '#4a2006';
        ctx.lineWidth = Math.max(1, z * 0.04);
        ctx.stroke();
        continue;
      }

      this.traceZone(ctx, terrain, pts, zone, view, z * 0.05);
      ctx.strokeStyle = '#d5f3ff';
      ctx.lineWidth = z * 0.2;
      ctx.stroke();
      // Broken highlight reads as gloss
      this.traceZone(ctx, terrain, pts, zone, view, 0);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, z * 0.06);
      ctx.setLineDash([z * 1.1, z * 0.45, z * 0.3, z * 0.45]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Confirmation gates, the finish line and the best-distance flag
  drawTrackMarkers(ctx, sim, view) {
    const { gateWaiting, gatePassed, finish, bestFlag } = this.trackSprites;
    const place = (sprite, x) => {
      const y = view.oy - sim.terrain.getHeight(x) * view.zoom;
      drawProp(ctx, sprite, view.ox + x * view.zoom, y, view.zoom);
    };
    const right = view.right + 3;

    let gate = nextGateAfter(Math.max(0, view.left - 3), sim.rules);
    while (gate <= right) {
      place(gate < sim.nextGateX ? gatePassed : gateWaiting, gate);
      gate = nextGateAfter(gate, sim.rules);
    }
    const { length } = sim.rules;
    if (length !== null && length > view.left - 4 && length <= right) place(finish, length);
    if (sim.flagX > 0 && sim.flagX > view.left - 3 && sim.flagX <= right) place(bestFlag, sim.flagX);
  }

  // Soft shadow on the ground below the car: tilts with the slope, widens and fades with height
  drawCarShadow(ctx, terrain, car, view) {
    const z = view.zoom;
    const groundY = terrain.getHeight(car.x);
    const altitude = Math.max(0, car.y - groundY - 1.3);
    const n = terrain.getNormal(car.x);
    const width = (4.3 + altitude * 0.28) * z;
    const height = (0.62 + altitude * 0.03) * z;

    ctx.save();
    ctx.translate(view.ox + car.x * z, view.oy - groundY * z);
    ctx.rotate(-Math.atan2(-n.x, n.y));
    ctx.globalAlpha = 0.62 / (1 + altitude * 0.2);
    ctx.drawImage(this.shadowSprite, -width / 2, -height * 0.34, width, height);
    ctx.restore();
  }

  drawPickups(ctx, pickups, time, view, fuelReachUp) {
    const scale = view.zoom;
    const leftX = view.left - 3;
    const rightX = view.right + 3;

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (p.collected || p.x < leftX || p.x > rightX) continue;

      const bob = Math.sin(time * 4.2 + p.phase) * 0.14;
      const x = view.ox + p.x * scale;
      const y = view.oy - (p.y + bob) * scale;

      if (p.type === 'fuel') {
        if (fuelReachUp > 0) {
          // Low gravity: the can may be grabbed from anywhere in this beam
          const beamW = FUEL_BEAM_WIDTH * scale;
          const beamH = (fuelReachUp + FUEL_BEAM_EXTRA) * scale;
          ctx.drawImage(this.fuelBeamSprite, x - beamW / 2, view.oy - p.y * scale - beamH, beamW, beamH);
        }
        // Pulsing warm glow behind fuel can
        const pulse = 0.85 + 0.15 * Math.sin(time * 6 + p.phase);
        const glowR = scale * 0.95 * pulse;
        ctx.drawImage(this.fuelGlowSprite, x - glowR, y - glowR, glowR * 2, glowR * 2);
        const half = scale * FUEL_SPRITE_HALF_M;
        ctx.drawImage(this.fuelSprite, x - half, y - half, half * 2, half * 2);
      } else if (p.type === 'coin') {
        const r = scale * 0.36;
        const shimmer = 0.85 + 0.15 * Math.cos(time * 5 + p.phase);

        // Soft gold glow
        const glowR = r * 1.9;
        ctx.drawImage(this.coinGlowSprite, x - glowR, y - glowR, glowR * 2, glowR * 2);

        // Coin face, squeezed horizontally for the shimmer
        const halfH = (r * (COIN_SPRITE_R + 2)) / COIN_SPRITE_R;
        const halfW = halfH * shimmer;
        ctx.drawImage(this.coinSprite, x - halfW, y - halfH, halfW * 2, halfH * 2);
      }
    }
  }

  drawParticles(ctx, particles, stage, view) {
    const { ox, oy, zoom } = view;
    const sprites = this.particleSprites;
    const daylight = Boolean(stage.palette.daylight);
    let glowCount = 0;

    // Solid and soft particles
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const frac = Math.max(0, p.life / p.maxLife);
      const r = (p.sizeEnd + (p.size - p.sizeEnd) * frac) * zoom;
      const x = ox + p.x * zoom;
      const y = oy - p.y * zoom;

      if (p.shape === 'glow') {
        glowCount++;
        // Additive light alone vanishes on a bright sky, so lay down a normal copy first
        if (daylight && r > 0.3) {
          const half = r * GLOW_SPREAD;
          ctx.globalAlpha = p.alpha * frac * 0.8;
          ctx.drawImage(sprites.glow(p.color), x - half, y - half, half * 2, half * 2);
        }
      } else if (p.shape === 'puff') {
        const half = r * PUFF_SPREAD;
        ctx.globalAlpha = p.alpha * Math.min(1, frac * 1.4);
        ctx.drawImage(sprites.puff(p.color), x - half, y - half, half * 2, half * 2);
      } else if (r > 0.3) {
        // Angular chip: an uneven rotated quad
        const c = Math.cos(p.rot) * r;
        const s = Math.sin(p.rot) * r;
        ctx.globalAlpha = p.alpha * Math.min(1, frac * 2.5);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(x + c * 1.15, y + s * 1.15);
        ctx.lineTo(x - s * 0.75, y + c * 0.75);
        ctx.lineTo(x - c * 0.8 - s * 0.2, y - s * 0.8 + c * 0.2);
        ctx.lineTo(x + s * 0.85, y - c * 0.85);
        ctx.closePath();
        ctx.fill();
      }
    }

    // All glows in one additive batch
    if (glowCount > 0) {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (p.shape !== 'glow') continue;
        const frac = Math.max(0, p.life / p.maxLife);
        const r = (p.sizeEnd + (p.size - p.sizeEnd) * frac) * zoom;
        if (r <= 0.3) continue;
        const half = r * GLOW_SPREAD;
        ctx.globalAlpha = p.alpha * frac * (daylight ? 0.5 : 1);
        ctx.drawImage(sprites.glow(p.color), ox + p.x * zoom - half, oy - p.y * zoom - half, half * 2, half * 2);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Vehicle ----------

  drawVehicle(ctx, car, stage, shakeX, shakeY, dt, carFrozen) {
    const sp = this.worldToScreen(car.x, car.y, shakeX, shakeY);
    const z = this.zoom;
    const rim = stage.palette.rimLight;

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

    // 1. Control arms from the centre underbody to each hub, behind everything
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(3, z * 0.11);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo((i === 0 ? -0.45 : 0.45) * z, 0.12 * z);
      ctx.lineTo(w.mx * z, (w.ext - w.my) * z);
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
    ctx.beginPath();
    ctx.moveTo(-1.35 * z, -0.35 * z);
    // Top bar matches the physics roof points (top edge at 1.42, above the helmet)
    ctx.lineTo(-0.88 * z, -1.38 * z);
    ctx.lineTo(0.44 * z, -1.38 * z);
    ctx.lineTo(0.95 * z, -0.35 * z);
    // Cross brace
    ctx.moveTo(-0.88 * z, -1.38 * z);
    ctx.lineTo(-0.55 * z, -0.25 * z);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = Math.max(3.5, z * 0.115);
    ctx.stroke();
    ctx.strokeStyle = '#a9b6c8';
    ctx.lineWidth = Math.max(2, z * 0.07);
    ctx.stroke();

    // 4. Exhaust & Turbo Thruster Nozzle at rear, flame first so it comes out from inside
    this.drawTurboFlame(ctx, z);

    ctx.fillStyle = '#64748b';
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    // Exhaust pipe
    ctx.beginPath();
    ctx.rect(-1.82 * z, -0.27 * z, 0.36 * z, 0.11 * z);
    ctx.fill();
    ctx.stroke();

    // Turbo thruster cone
    ctx.fillStyle = car.turboActive ? '#f59e0b' : '#475569';
    ctx.beginPath();
    ctx.moveTo(-1.55 * z, -0.45 * z);
    ctx.lineTo(-1.88 * z, -0.52 * z);
    ctx.lineTo(-1.88 * z, -0.28 * z);
    ctx.lineTo(-1.55 * z, -0.32 * z);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 5. Sleek off-road buggy body shell in light silver
    const bodyGrad = ctx.createLinearGradient(0, -0.5 * z, 0, 0.18 * z);
    bodyGrad.addColorStop(0, '#e2e8f0');
    bodyGrad.addColorStop(0.5, '#a3b1c5');
    bodyGrad.addColorStop(1, '#4d5d76');

    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = '#162033';
    ctx.lineWidth = Math.max(1.5, z * 0.05);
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

    // Stage-coloured rim light along the upper edges
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(1.3, z * 0.042);
    ctx.beginPath();
    ctx.moveTo(-1.55 * z, -0.475 * z);
    ctx.lineTo(-0.82 * z, -0.515 * z);
    ctx.lineTo(-0.61 * z, -0.255 * z);
    ctx.lineTo(0.42 * z, -0.255 * z);
    ctx.lineTo(0.78 * z, -0.475 * z);
    ctx.lineTo(1.65 * z, -0.335 * z);
    ctx.moveTo(-0.86 * z, -1.415 * z);
    ctx.lineTo(0.44 * z, -1.415 * z);
    ctx.lineTo(0.72 * z, -0.86 * z);
    ctx.stroke();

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

    // 6. Wheels, then the coilovers in front of them
    const wheelR = VEHICLE_SPEC.wheelRadius * z;
    const blurEase = 1 - Math.exp(-dt * 14);
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      const spin = carFrozen ? 0 : Math.abs(w.spin);
      const target = smooth01((spin - WHEEL_BLUR_START) / (WHEEL_BLUR_FULL - WHEEL_BLUR_START));
      this.wheelBlur[i] += (target - this.wheelBlur[i]) * blurEase;
      this.drawWheel(ctx, w.mx * z, (w.ext - w.my) * z, wheelR, w.rot, this.wheelBlur[i], car.angle);
    }
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      const towerX = Math.sign(w.mx) * 1.05 * z;
      this.drawCoilover(ctx, towerX, -0.38 * z, w.mx * z, (w.ext - w.my) * z, z);
    }

    ctx.restore();
  }

  // Layered flame at the turbo nozzle, flickering in length and width
  drawTurboFlame(ctx, z) {
    const level = this.turboLevel;
    if (level < 0.03) return;
    const t = this.fxTime;
    const wild = this.reducedMotion ? 0.25 : 1;
    const flickA = 1 + wild * (0.16 * Math.sin(t * 61) + 0.1 * Math.sin(t * 97 + 1));
    const flickB = 1 + wild * (0.18 * Math.sin(t * 83 + 2) + 0.1 * Math.sin(t * 127));
    const x = -1.8 * z;
    const y = -0.4 * z;

    ctx.globalAlpha = Math.min(1, level * 1.2);
    const outerL = 2.1 * z * level * flickA;
    const outerH = 0.62 * z * (0.7 + 0.3 * flickB);
    ctx.drawImage(this.flameOuter, x - outerL, y - outerH / 2, outerL, outerH);
    const coreL = 1.15 * z * level * flickB;
    const coreH = 0.32 * z * (0.7 + 0.3 * flickA);
    ctx.drawImage(this.flameCore, x - coreL, y - coreH / 2, coreL, coreH);
    ctx.globalAlpha = 1;
  }

  // blur: 0 sharp .. 1 fully motion-blurred. The backing and highlight don't rotate.
  drawWheel(ctx, x, y, r, rot, blur, carAngle) {
    const { backing, sharp, blurred, shine } = this.wheelSprites;
    const half = r * WHEEL_SPRITE_SCALE;
    const size = half * 2;

    ctx.save();
    ctx.translate(x, y);
    ctx.drawImage(backing, -half, -half, size, size);

    // Positive forward spin rotates clockwise visually (rolling right)
    ctx.save();
    ctx.rotate(rot);
    if (blur < 0.99) {
      ctx.globalAlpha = 1 - blur;
      ctx.drawImage(sharp, -half, -half, size, size);
    }
    if (blur > 0.01) {
      ctx.globalAlpha = blur;
      ctx.drawImage(blurred, -half, -half, size, size);
    }
    ctx.restore();

    // Highlight stays fixed relative to the world, not the car
    ctx.rotate(carAngle);
    ctx.drawImage(shine, -half, -half, size, size);
    ctx.restore();
  }

  // Shock from body tower (tx, ty) to wheel hub (hx, hy); its length shows suspension travel
  drawCoilover(ctx, tx, ty, hx, hy, z) {
    const dx = hx - tx;
    const dy = hy - ty;
    const len = Math.hypot(dx, dy);
    const coils = 6;
    const coilTop = 0.07 * z;
    const pitch = (len - 0.17 * z - coilTop) / coils;
    const half = 0.135 * z;

    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(Math.atan2(dy, dx) - Math.PI / 2); // local +y now points at the hub
    ctx.lineCap = 'round';

    // Far side of the coil
    ctx.strokeStyle = '#9a3412';
    ctx.lineWidth = Math.max(1.4, z * 0.05);
    ctx.beginPath();
    for (let c = 0; c < coils; c++) {
      ctx.moveTo(half, coilTop + c * pitch);
      ctx.lineTo(-half, coilTop + (c + 0.5) * pitch);
    }
    ctx.stroke();

    // Chrome shaft
    ctx.beginPath();
    ctx.moveTo(0, 0.3 * z);
    ctx.lineTo(0, len);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(2.6, z * 0.1);
    ctx.stroke();
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = Math.max(1.4, z * 0.055);
    ctx.stroke();

    // Damper body
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-0.08 * z, 0, 0.16 * z, 0.38 * z);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0.02 * z, 0.02 * z, 0.03 * z, 0.34 * z);

    // Near side of the coil
    ctx.strokeStyle = '#ffa733';
    ctx.lineWidth = Math.max(1.8, z * 0.062);
    ctx.beginPath();
    for (let c = 0; c < coils; c++) {
      ctx.moveTo(-half, coilTop + (c + 0.5) * pitch);
      ctx.lineTo(half, coilTop + (c + 1) * pitch);
    }
    ctx.stroke();

    // Spring perches
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(1.6, z * 0.055);
    ctx.beginPath();
    ctx.moveTo(-half * 1.1, coilTop - 0.03 * z);
    ctx.lineTo(half * 1.1, coilTop - 0.03 * z);
    ctx.moveTo(-half * 1.1, len - 0.14 * z);
    ctx.lineTo(half * 1.1, len - 0.14 * z);
    ctx.stroke();

    // Mount bolts
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(1, z * 0.03);
    for (const by of [0, len]) {
      ctx.beginPath();
      ctx.arc(0, by, 0.065 * z, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- Screen-space effects ----------

  // Thin streaks along the top and bottom edges only, clear of the driving line
  drawSpeedStreaks(ctx) {
    const level = this.streakLevel;
    if (level < 0.02 || this.reducedMotion) return;
    const { width: w, height: h } = this;

    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < STREAK_COUNT; i++) {
      const cycle = this.fxTime * (1.5 + detRand(i, 811) * 1.3) + detRand(i, 821);
      const n = Math.floor(cycle);
      const u = cycle - n;
      const roll = detRand(n * 16 + i, 823);
      const y = i % 2 === 0 ? h * (0.02 + roll * 0.2) : h * (0.84 + roll * 0.14);
      const len = w * (0.1 + detRand(n * 16 + i, 827) * 0.14) * (0.6 + 0.4 * level);
      const x = w - u * (w + len);
      const thick = 1 + detRand(i, 829) * 1.4;
      ctx.globalAlpha = level * (0.1 + 0.16 * detRand(n * 16 + i, 831));
      // Tapered: pointed at the trailing end
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y + thick / 2);
      ctx.lineTo(x, y + thick);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawPopups(ctx, shakeX, shakeY) {
    const { width: w, height: h } = this;
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      const frac = clamp(p.life / p.maxLife, 0, 1);
      const sp = this.worldToScreen(p.x, p.y, shakeX, shakeY);
      const scale = frac > 0.85 ? 0.85 + ((1 - frac) / 0.15) * 0.3 : 1.0;

      ctx.font = `800 ${p.size}px system-ui, -apple-system, sans-serif`;
      if (!p.halfW) p.halfW = ctx.measureText(p.text).width / 2 + 4;

      // Stay fully on screen and clear of the HUD (clamp favours the left / top edge if tiny)
      const minX = POPUP_MARGIN.side + p.halfW * 1.15;
      const minY = Math.min(POPUP_MARGIN.top, h * 0.25);
      const x = Math.max(minX, Math.min(sp.x, w - minX));
      const y = Math.max(minY, Math.min(sp.y, h - Math.min(POPUP_MARGIN.bottom, h * 0.25)));

      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = clamp(frac * 1.5, 0, 1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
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
