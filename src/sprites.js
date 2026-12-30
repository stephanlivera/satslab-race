// Offscreen sprite helpers plus the small shared sprites (pickups, wheels, particles, sky objects).
// Everything here is baked once and then only drawn with drawImage.

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function smooth01(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

// Positive modulo
export function mod(v, m) {
  return ((v % m) + m) % m;
}

// Deterministic pseudo-random helper (0..1) for scenery placement
export function detRand(i, seed) {
  let x = (i * 374761393 + seed * 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// '#rrggbb' + alpha -> css rgba()
export function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

// Square sprite with the origin at its centre
export function makeSprite(half, draw) {
  const c = makeCanvas(half * 2, half * 2);
  const g = c.getContext('2d');
  g.translate(half, half);
  draw(g);
  return c;
}

export function makeRadialSprite(half, stops) {
  return makeSprite(half, (g) => {
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, half);
    for (const [offset, color] of stops) grad.addColorStop(offset, color);
    g.fillStyle = grad;
    g.fillRect(-half, -half, half * 2, half * 2);
  });
}

// ---------- World-scaled props ----------
// draw() works in meters with the origin at the prop's ground point (y down, so up is negative).
// `down` meters below the origin are kept so bases can sink into sloped ground.
// An optional haze tint pushes the prop toward the background colour.

export function bakeProp({ w, up, down = 0, ppm = 72, haze = null, hazeAlpha = 0.2 }, draw) {
  const canvas = makeCanvas(w * ppm, (up + down) * ppm);
  const g = canvas.getContext('2d');
  g.scale(ppm, ppm);
  g.translate(w / 2, up);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g);
  if (haze) {
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = rgba(haze, hazeAlpha);
    g.fillRect(-w / 2, -up, w, up + down);
  }
  return { canvas, w, up, down };
}

export function drawProp(ctx, prop, x, y, scale, angle = 0, flip = false) {
  const w = prop.w * scale;
  const h = (prop.up + prop.down) * scale;
  if (!angle && !flip) {
    ctx.drawImage(prop.canvas, x - w / 2, y - prop.up * scale, w, h);
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(prop.canvas, -w / 2, -prop.up * scale, w, h);
  ctx.restore();
}

// ---------- Pickups ----------

// Coin radius in sprite pixels (52 px/m max zoom * 0.36 * DPR 2)
export const COIN_SPRITE_R = 38;

export function makeCoinSprite() {
  const r = COIN_SPRITE_R;
  return makeSprite(r + 2, (g) => {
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

export const FUEL_SPRITE_HALF_M = 0.6; // sprite half extent in meters

export function makeFuelCanSprite() {
  const s = 104; // sprite pixels per meter
  return makeSprite(Math.ceil(FUEL_SPRITE_HALF_M * s), (g) => {
    const w = s * 0.66;
    const h = s * 0.78;

    // Nozzle cap
    g.fillStyle = '#fde047';
    g.fillRect(w * 0.08, -h * 0.62, w * 0.26, h * 0.16);

    // Handle
    g.strokeStyle = '#ef4444';
    g.lineWidth = s * 0.08;
    g.beginPath();
    g.moveTo(-w * 0.32, -h * 0.46);
    g.lineTo(-w * 0.32, -h * 0.6);
    g.lineTo(w * 0.04, -h * 0.6);
    g.lineTo(w * 0.04, -h * 0.46);
    g.stroke();

    // Can body
    const grad = g.createLinearGradient(-w / 2, 0, w / 2, 0);
    grad.addColorStop(0, '#b91c1c');
    grad.addColorStop(0.6, '#dc2626');
    grad.addColorStop(1, '#f05252');
    g.fillStyle = grad;
    g.strokeStyle = '#fca5a5';
    g.lineWidth = s * 0.035;
    g.lineJoin = 'round';
    const r = s * 0.1;
    g.beginPath();
    g.moveTo(-w / 2 + r, -h / 2);
    g.arcTo(w / 2, -h / 2, w / 2, h / 2, r);
    g.arcTo(w / 2, h / 2, -w / 2, h / 2, r);
    g.arcTo(-w / 2, h / 2, -w / 2, -h / 2, r);
    g.arcTo(-w / 2, -h / 2, w / 2, -h / 2, r);
    g.closePath();
    g.fill();
    g.stroke();

    g.fillStyle = '#fef2f2';
    g.font = `800 ${Math.round(s * 0.36)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('F', 0, s * 0.03);
  });
}

// ---------- Track markers ----------
// All in meters with the origin at the ground point, baked once and shared by every stage.

function pole(g, x, top, width = 0.12) {
  g.fillStyle = '#0f172a';
  g.fillRect(x - width / 2 - 0.03, -top, width + 0.06, top + 0.35);
  g.fillStyle = '#cbd5e1';
  g.fillRect(x - width / 2, -top, width, top + 0.35);
  g.fillStyle = '#f8fafc';
  g.fillRect(x - width / 2, -top, width * 0.35, top + 0.35);
}

function outlined(g, fill, stroke, width) {
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = stroke;
  g.lineWidth = width;
  g.stroke();
}

// Confirmation gate: a hexagonal block on a tall pole. Waiting = hollow with ₿, passed = green tick.
function bakeGate(passed) {
  return bakeProp({ w: 2.2, up: 4.6, down: 0.4 }, (g) => {
    pole(g, 0, 3.2);
    const cy = -3.65;
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i / 6) * Math.PI * 2;
      g.lineTo(Math.cos(a) * 0.8, cy + Math.sin(a) * 0.8);
    }
    g.closePath();
    outlined(g, passed ? '#15803d' : '#1e293b', passed ? '#86efac' : '#f7931a', 0.11);
    if (passed) {
      g.strokeStyle = '#f0fdf4';
      g.lineWidth = 0.17;
      g.beginPath();
      g.moveTo(-0.34, cy + 0.02);
      g.lineTo(-0.08, cy + 0.28);
      g.lineTo(0.38, cy - 0.28);
      g.stroke();
    } else {
      g.fillStyle = '#fdba74';
      g.scale(0.02, 0.02); // sub-pixel font sizes are unreliable
      g.font = '900 48px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('₿', 0, (cy + 0.05) * 50);
    }
  });
}

function bakeFinish() {
  return bakeProp({ w: 5.4, up: 5.6, down: 0.6 }, (g) => {
    pole(g, -2.4, 5.2, 0.16);
    pole(g, 2.4, 5.2, 0.16);
    const cell = 0.4;
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 12; col++) {
        g.fillStyle = (row + col) % 2 ? '#f8fafc' : '#0f172a';
        g.fillRect(-2.4 + col * cell, -5.2 + row * cell, cell + 0.01, cell + 0.01);
      }
    }
    g.strokeStyle = '#f7931a';
    g.lineWidth = 0.1;
    g.strokeRect(-2.4, -5.2, 4.8, 1.2);
  });
}

// Gold flag at the best distance: a swallow-tail pennant with a star
function bakeBestFlag() {
  return bakeProp({ w: 3.4, up: 3.7, down: 0.4 }, (g) => {
    pole(g, 0, 3.5);
    g.beginPath();
    g.moveTo(0.08, -3.45);
    g.lineTo(1.6, -3.45);
    g.lineTo(1.25, -2.95);
    g.lineTo(1.6, -2.45);
    g.lineTo(0.08, -2.45);
    g.closePath();
    outlined(g, '#fbbf24', '#78350f', 0.06);
    g.fillStyle = '#78350f';
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
      const r = i % 2 ? 0.14 : 0.33;
      g.lineTo(0.66 + Math.cos(a) * r, -2.93 + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  });
}

// Warning diamond in front of a surface zone, with a different symbol for each kind
function bakeZoneSign(type) {
  const colors = { ice: ['#e0f2fe', '#0369a1'], sand: ['#fde68a', '#7c2d12'], pad: ['#cffafe', '#0e7490'] };
  const [fill, ink] = colors[type];
  return bakeProp({ w: 1.6, up: 2.5, down: 0.4 }, (g) => {
    pole(g, 0, 1.5, 0.09);
    const cy = -1.75;
    g.beginPath();
    g.moveTo(0, cy - 0.66);
    g.lineTo(0.66, cy);
    g.lineTo(0, cy + 0.66);
    g.lineTo(-0.66, cy);
    g.closePath();
    outlined(g, fill, ink, 0.09);
    g.strokeStyle = ink;
    g.lineWidth = 0.085;
    g.beginPath();
    if (type === 'ice') {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI + Math.PI / 6;
        g.moveTo(Math.cos(a) * 0.34, cy + Math.sin(a) * 0.34);
        g.lineTo(-Math.cos(a) * 0.34, cy - Math.sin(a) * 0.34);
      }
    } else if (type === 'sand') {
      for (const dy of [-0.18, 0.02, 0.22]) {
        g.moveTo(-0.32, cy + dy);
        g.quadraticCurveTo(-0.16, cy + dy - 0.14, 0, cy + dy);
        g.quadraticCurveTo(0.16, cy + dy + 0.14, 0.32, cy + dy);
      }
    } else {
      for (const dy of [-0.06, 0.2]) {
        g.moveTo(-0.26, cy + dy);
        g.lineTo(0, cy + dy - 0.24);
        g.lineTo(0.26, cy + dy);
      }
    }
    g.stroke();
  });
}

// Jump pad: a glowing plate with three chevrons pointing up
function bakeJumpPad() {
  return bakeProp({ w: 3.8, up: 1.5, down: 0.4 }, (g) => {
    const glow = g.createLinearGradient(0, -1.4, 0, 0.1);
    glow.addColorStop(0, 'rgba(34, 211, 238, 0)');
    glow.addColorStop(1, 'rgba(34, 211, 238, 0.5)');
    g.fillStyle = glow;
    g.fillRect(-1.5, -1.4, 3, 1.5);
    g.beginPath();
    g.rect(-1.5, -0.1, 3, 0.24);
    outlined(g, '#155e75', '#67e8f9', 0.06);
    for (const x of [-0.95, 0, 0.95]) {
      for (const [color, width] of [['#083344', 0.26], ['#a5f3fc', 0.14]]) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(x - 0.3, -0.3);
        g.lineTo(x, -0.68);
        g.lineTo(x + 0.3, -0.3);
        g.stroke();
      }
    }
  });
}

export function makeTrackSprites() {
  return {
    gateWaiting: bakeGate(false),
    gatePassed: bakeGate(true),
    finish: bakeFinish(),
    bestFlag: bakeBestFlag(),
    pad: bakeJumpPad(),
    signs: { ice: bakeZoneSign('ice'), sand: bakeZoneSign('sand'), pad: bakeZoneSign('pad') },
  };
}

// Soft column above a fuel can showing how high it can be grabbed from (stretched when drawn)
export function makeFuelBeamSprite() {
  const w = 64;
  const h = 128;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const across = g.createLinearGradient(0, 0, w, 0);
  across.addColorStop(0, 'rgba(248, 113, 113, 0)');
  across.addColorStop(0.5, 'rgba(254, 202, 202, 0.62)');
  across.addColorStop(1, 'rgba(248, 113, 113, 0)');
  g.fillStyle = across;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-in';
  const down = g.createLinearGradient(0, 0, 0, h);
  down.addColorStop(0, 'rgba(0, 0, 0, 0)');
  down.addColorStop(0.25, 'rgba(0, 0, 0, 0.75)');
  down.addColorStop(1, 'rgba(0, 0, 0, 1)');
  g.fillStyle = down;
  g.fillRect(0, 0, w, h);
  return c;
}

// ---------- Wheels ----------
// Layers: static backing (tire body, dish, brake) -> rotating sharp/blurred face -> static shine.

const WHEEL_SPRITE_R = 64;
const WHEEL_SPRITE_HALF = 72;
export const WHEEL_SPRITE_SCALE = WHEEL_SPRITE_HALF / WHEEL_SPRITE_R; // half extent / wheel radius
const BLUR_STAMPS = 16;

export function makeWheelSprites() {
  const r = WHEEL_SPRITE_R;
  const TAU = Math.PI * 2;

  const backing = makeSprite(WHEEL_SPRITE_HALF, (g) => {
    g.fillStyle = '#172033';
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.fill();
    // Dish
    g.fillStyle = '#28344a';
    g.beginPath();
    g.arc(0, 0, r * 0.54, 0, TAU);
    g.fill();
    // Brake disc
    g.strokeStyle = '#8492a6';
    g.lineWidth = r * 0.13;
    g.beginPath();
    g.arc(0, 0, r * 0.32, 0, TAU);
    g.stroke();
    // Caliper
    g.strokeStyle = '#dc2626';
    g.lineWidth = r * 0.17;
    g.beginPath();
    g.arc(0, 0, r * 0.34, -Math.PI * 0.95, -Math.PI * 0.62);
    g.stroke();
  });

  const sharp = makeSprite(WHEEL_SPRITE_HALF, (g) => {
    // Knobby lugs
    g.fillStyle = '#0f172a';
    for (let i = 0; i < 12; i++) {
      g.save();
      g.rotate((i / 12) * TAU);
      g.fillRect(-r * 0.14, -r * 1.08, r * 0.28, r * 0.2);
      g.restore();
    }
    // Sidewall annulus; the dish stays open so the brake shows through
    g.fillStyle = '#1e293b';
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.arc(0, 0, r * 0.52, 0, TAU, true);
    g.fill();
    g.strokeStyle = '#050a16';
    g.lineWidth = r * 0.08;
    g.beginPath();
    g.arc(0, 0, r * 0.97, 0, TAU);
    g.stroke();
    // Sidewall lettering dashes make slow rotation easy to read
    g.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    g.lineWidth = r * 0.07;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      g.beginPath();
      g.arc(0, 0, r * 0.77, a, a + 0.55);
      g.stroke();
    }
    // Alloy rim
    g.strokeStyle = '#cbd5e1';
    g.lineWidth = r * 0.11;
    g.beginPath();
    g.arc(0, 0, r * 0.52, 0, TAU);
    g.stroke();
    // 5 spokes
    g.strokeStyle = '#f1f5f9';
    g.lineWidth = r * 0.13;
    g.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * r * 0.48, Math.sin(a) * r * 0.48);
      g.stroke();
    }
    // Hub cap
    g.fillStyle = '#f7931a';
    g.beginPath();
    g.arc(0, 0, r * 0.18, 0, TAU);
    g.fill();
  });

  // Additive stamps at 1/N alpha average the rotated copies exactly
  const blurred = makeSprite(WHEEL_SPRITE_HALF, (g) => {
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 1 / BLUR_STAMPS;
    for (let i = 0; i < BLUR_STAMPS; i++) {
      g.save();
      g.rotate((i / BLUR_STAMPS) * TAU);
      g.drawImage(sharp, -WHEEL_SPRITE_HALF, -WHEEL_SPRITE_HALF);
      g.restore();
    }
  });

  const shine = makeSprite(WHEEL_SPRITE_HALF, (g) => {
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    g.lineWidth = r * 0.1;
    g.beginPath();
    g.arc(0, 0, r * 0.86, -Math.PI * 0.52, -Math.PI * 0.14);
    g.stroke();
    g.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    g.lineWidth = r * 0.05;
    g.beginPath();
    g.arc(0, 0, r * 0.53, -Math.PI * 0.45, -Math.PI * 0.2);
    g.stroke();
  });

  return { backing, sharp, blurred, shine };
}

// ---------- Vehicle effects ----------

export function makeShadowSprite() {
  const w = 256;
  const h = 64;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.translate(w / 2, h / 2);
  g.scale(1, h / w);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, w / 2);
  grad.addColorStop(0, 'rgba(2, 6, 18, 0.95)');
  grad.addColorStop(0.45, 'rgba(2, 6, 18, 0.72)');
  grad.addColorStop(0.78, 'rgba(2, 6, 18, 0.22)');
  grad.addColorStop(1, 'rgba(2, 6, 18, 0)');
  g.fillStyle = grad;
  g.fillRect(-w / 2, -w / 2, w, w);
  return c;
}

// Flame tongue: nozzle at the right edge, tip pointing left
export function makeFlameSprite(root, body, tip) {
  const w = 220;
  const h = 80;
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  for (let i = 0; i < 4; i++) {
    const k = 1 - i * 0.2;
    const len = w * (1 - i * 0.13);
    const hh = h * 0.48 * k;
    const grad = g.createLinearGradient(w, 0, w - len, 0);
    grad.addColorStop(0, rgba(root, 0.75));
    grad.addColorStop(0.35, rgba(body, 0.55));
    grad.addColorStop(1, rgba(tip, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(w, h / 2 - hh * 0.6);
    g.bezierCurveTo(w - len * 0.25, h / 2 - hh * 1.2, w - len * 0.6, h / 2 - hh * 0.5, w - len, h / 2);
    g.bezierCurveTo(w - len * 0.6, h / 2 + hh * 0.5, w - len * 0.25, h / 2 + hh * 1.2, w, h / 2 + hh * 0.6);
    g.closePath();
    g.fill();
  }
  return c;
}

// ---------- Particles ----------

const PARTICLE_SPRITE_HALF = 48;
export const GLOW_SPREAD = 3; // halo radius relative to the particle radius
export const PUFF_SPREAD = 1.7; // soft edge radius relative to the particle radius

// Lazily baked, one sprite per (kind, #rrggbb color)
export class ParticleSprites {
  constructor() {
    this.glows = new Map();
    this.puffs = new Map();
  }

  // Solid core plus a soft halo
  glow(color) {
    let sprite = this.glows.get(color);
    if (!sprite) {
      const core = 1 / GLOW_SPREAD;
      sprite = makeRadialSprite(PARTICLE_SPRITE_HALF, [
        [0, color],
        [core * 0.92, color],
        [core * 1.08, rgba(color, 0.45)],
        [core * 1.8, rgba(color, 0.18)],
        [1, rgba(color, 0)],
      ]);
      this.glows.set(color, sprite);
    }
    return sprite;
  }

  puff(color) {
    let sprite = this.puffs.get(color);
    if (!sprite) {
      sprite = makeRadialSprite(PARTICLE_SPRITE_HALF, [
        [0, rgba(color, 0.95)],
        [0.3, rgba(color, 0.72)],
        [0.65, rgba(color, 0.26)],
        [1, rgba(color, 0)],
      ]);
      this.puffs.set(color, sprite);
    }
    return sprite;
  }
}

// ---------- Sky objects ----------

export const SUN_SPREAD = 5; // glow radius relative to the disc radius

export function makeSunSprite(core, glow) {
  const edge = 1 / SUN_SPREAD;
  return makeRadialSprite(220, [
    [0, core],
    [edge * 0.94, core],
    [edge * 1.06, rgba(glow, 0.62)],
    [edge * 1.6, rgba(glow, 0.36)],
    [edge * 2.6, rgba(glow, 0.14)],
    [edge * 3.8, rgba(glow, 0.04)],
    [1, rgba(glow, 0)],
  ]);
}

export const EARTH_SPREAD = 2.2;

export function makeEarthSprite() {
  const r = 90;
  return makeSprite(Math.ceil(r * EARTH_SPREAD), (g) => {
    const TAU = Math.PI * 2;
    // Atmosphere
    const halo = g.createRadialGradient(0, 0, r * 0.9, 0, 0, r * EARTH_SPREAD);
    halo.addColorStop(0, 'rgba(96, 190, 255, 0.42)');
    halo.addColorStop(0.25, 'rgba(72, 165, 250, 0.16)');
    halo.addColorStop(1, 'rgba(56, 140, 248, 0)');
    g.fillStyle = halo;
    g.beginPath();
    g.arc(0, 0, r * EARTH_SPREAD, 0, TAU);
    g.fill();

    g.save();
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.clip();

    // Oceans
    const ocean = g.createRadialGradient(-r * 0.35, -r * 0.3, r * 0.1, 0, 0, r);
    ocean.addColorStop(0, '#4cb8f5');
    ocean.addColorStop(0.6, '#1f6fd1');
    ocean.addColorStop(1, '#164a9e');
    g.fillStyle = ocean;
    g.fillRect(-r, -r, r * 2, r * 2);

    // Continents: irregular polygons, green with drier interiors
    const land = [
      [-0.38, -0.3, 0.36, 7],
      [-0.2, 0.36, 0.26, 19],
      [0.38, -0.12, 0.34, 31],
      [0.5, 0.42, 0.18, 43],
      [0.08, -0.7, 0.2, 57],
    ];
    for (const [cx, cy, size, seed] of land) {
      for (let pass = 0; pass < 2; pass++) {
        const s = size * r * (pass ? 0.55 : 1);
        g.fillStyle = pass ? '#b9a765' : '#4d9a5b';
        g.beginPath();
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * TAU;
          const d = s * (0.62 + detRand(i, seed + pass) * 0.55);
          g.lineTo(cx * r + Math.cos(a) * d, cy * r + Math.sin(a) * d * 0.8);
        }
        g.closePath();
        g.fill();
      }
    }

    // Polar ice
    g.fillStyle = 'rgba(248, 252, 255, 0.92)';
    g.beginPath();
    g.ellipse(0, -r * 0.99, r * 0.42, r * 0.13, 0, 0, TAU);
    g.ellipse(0, r * 1.0, r * 0.5, r * 0.14, 0, 0, TAU);
    g.fill();

    // Swirling cloud bands
    g.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const y = (-0.75 + detRand(i, 71) * 1.5) * r;
      const x = (-0.8 + detRand(i, 73) * 1.2) * r;
      const len = (0.3 + detRand(i, 79) * 0.5) * r;
      g.lineWidth = r * (0.035 + detRand(i, 83) * 0.05);
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + len * 0.3, y - r * 0.1, x + len * 0.6, y + r * 0.1, x + len, y - r * 0.02);
      g.stroke();
    }

    // Soft terminator, darkest on the lower-right limb
    const night = g.createRadialGradient(-r * 0.4, -r * 0.28, r * 0.75, -r * 0.4, -r * 0.28, r * 1.5);
    night.addColorStop(0, 'rgba(2, 6, 23, 0)');
    night.addColorStop(0.4, 'rgba(2, 6, 23, 0.32)');
    night.addColorStop(0.75, 'rgba(2, 6, 23, 0.76)');
    night.addColorStop(1, 'rgba(2, 6, 23, 0.92)');
    g.fillStyle = night;
    g.fillRect(-r, -r, r * 2, r * 2);
    g.restore();
  });
}

export const CLOUD_SPRITE_W = 360;
export const CLOUD_SPRITE_H = 150;

// Opaque merged puffs: transparency is applied when drawing, so overlaps never show
export function makeCloudSprite(seed, light, shade) {
  const c = makeCanvas(CLOUD_SPRITE_W, CLOUD_SPRITE_H);
  const g = c.getContext('2d');
  const baseY = CLOUD_SPRITE_H * 0.72;
  g.fillStyle = light;
  const n = 7;
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const hump = Math.sin(u * Math.PI);
    const r = 17 + hump * 30 * (0.7 + detRand(i, seed) * 0.5);
    const x = 44 + u * (CLOUD_SPRITE_W - 88) + (detRand(i, seed + 5) - 0.5) * 16;
    const y = baseY - r * (0.35 + hump * 0.4);
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // Flat rounded base ties the puffs together
  g.beginPath();
  g.ellipse(CLOUD_SPRITE_W / 2, baseY - 4, CLOUD_SPRITE_W * 0.45, 17, 0, 0, Math.PI * 2);
  g.fill();

  g.globalCompositeOperation = 'source-atop';
  const grad = g.createLinearGradient(0, CLOUD_SPRITE_H * 0.3, 0, baseY + 14);
  grad.addColorStop(0, rgba(shade, 0));
  grad.addColorStop(1, rgba(shade, 0.95));
  g.fillStyle = grad;
  g.fillRect(0, 0, CLOUD_SPRITE_W, CLOUD_SPRITE_H);
  return c;
}
