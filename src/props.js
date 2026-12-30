// Stage-specific surface detail (grass, ripples, craters) and background props (pines, cacti,
// lander...). All sprites are baked in meters; placement is a pure hash of the terrain vertex or
// world cell, so nothing is stored per prop and culling is just an index range.

import { bakeProp, clamp, detRand, drawProp } from './sprites.js';

const TAU = Math.PI * 2;

function poly(g, points, fill) {
  g.fillStyle = fill;
  g.beginPath();
  for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
  g.closePath();
  g.fill();
}

function line(g, points, color, width) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
  g.stroke();
}

function disc(g, x, y, r, fill) {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
}

// ---------- Surface detail ----------

const DETAIL_PPM = 100;
const DETAIL_MIN_ZOOM = 22; // px/m; detail fades in just above this and is skipped below

function detail(w, up, down, draw) {
  return bakeProp({ w, up, down, ppm: DETAIL_PPM }, draw);
}

function grassTuft(seed, blades, height, flower) {
  return detail(0.8, 0.62, 0.08, (g) => {
    for (let i = 0; i < blades; i++) {
      const u = blades > 1 ? i / (blades - 1) - 0.5 : 0;
      const x = u * 0.34;
      const h = height * (0.65 + detRand(i, seed) * 0.35) * (1 - Math.abs(u) * 0.4);
      const lean = u * 0.34 + (detRand(i, seed + 3) - 0.5) * 0.1;
      g.fillStyle = i % 2 ? '#4ade80' : '#1f9d4d';
      g.beginPath();
      g.moveTo(x - 0.026, 0.06);
      g.quadraticCurveTo(x - 0.01 + lean * 0.3, -h * 0.6, x + lean, -h);
      g.quadraticCurveTo(x + 0.03 + lean * 0.3, -h * 0.5, x + 0.026, 0.06);
      g.closePath();
      g.fill();
    }
    if (flower) {
      for (let k = 0; k < 2; k++) {
        const fx = k ? 0.13 : -0.09;
        const fy = k ? -0.36 : -0.47;
        line(g, [fx * 0.4, 0, fx, fy], '#2f8f4e', 0.022);
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * TAU;
          disc(g, fx + Math.cos(a) * 0.042, fy + Math.sin(a) * 0.042, 0.034, flower);
        }
        disc(g, fx, fy, 0.03, '#fbbf24');
      }
    }
  });
}

function rock(seed, size, dark, mid, light) {
  return detail(0.9, 0.5, 0.12, (g) => {
    const pts = [];
    const n = 7;
    for (let i = 0; i <= n; i++) {
      const a = Math.PI + (i / n) * Math.PI;
      const r = size * (0.75 + detRand(i, seed) * 0.4);
      pts.push(Math.cos(a) * r, Math.sin(a) * r * 0.8);
    }
    pts.push(size * 0.8, 0.1, -size * 0.8, 0.1);
    poly(g, pts, mid);
    // Angular faces: shaded left, sunlit upper right
    poly(g, [pts[0], pts[1], pts[2], pts[3], pts[4], pts[5], -size * 0.15, -size * 0.2, -size * 0.3, 0.1, -size * 0.8, 0.1], dark);
    poly(g, [pts[8], pts[9], pts[10], pts[11], pts[12], pts[13], size * 0.25, -size * 0.22], light);
  });
}

function sandRipples(seed) {
  return detail(1.5, 0.05, 0.75, (g) => {
    for (let i = 0; i < 4; i++) {
      const y = 0.2 + i * 0.13;
      const x = (detRand(i, seed) - 0.5) * 0.5;
      const len = 0.22 + detRand(i, seed + 1) * 0.3;
      for (let pass = 0; pass < 2; pass++) {
        g.strokeStyle = pass ? 'rgba(255, 224, 150, 0.6)' : 'rgba(110, 45, 10, 0.4)';
        g.lineWidth = pass ? 0.028 : 0.036;
        const oy = pass ? 0 : 0.036;
        g.beginPath();
        g.moveTo(x - len, y + oy);
        g.quadraticCurveTo(x - len * 0.3, y - 0.055 + oy, x, y + oy);
        g.quadraticCurveTo(x + len * 0.4, y + 0.045 + oy, x + len, y - 0.01 + oy);
        g.stroke();
      }
    }
  });
}

function sandLip(len) {
  return detail(1.9, 0.12, 0.2, (g) => {
    g.fillStyle = 'rgba(255, 244, 200, 0.9)';
    g.beginPath();
    g.ellipse(0, 0.0, len, 0.05, 0, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(146, 64, 14, 0.4)';
    g.beginPath();
    g.ellipse(-len * 0.15, 0.12, len * 0.8, 0.03, 0, 0, TAU);
    g.fill();
  });
}

function dryScrub() {
  return detail(0.9, 0.6, 0.08, (g) => {
    for (let i = 0; i < 9; i++) {
      const u = i / 8 - 0.5;
      const h = 0.28 + detRand(i, 91) * 0.2;
      line(g, [u * 0.08, 0.04, u * 0.34, -h * 0.55, u * 0.62, -h], i % 2 ? '#8a6a35' : '#b08d4c', 0.026);
    }
  });
}

function miniCrater(r) {
  return detail(1.7, 0.2, 0.55, (g) => {
    const cy = 0.17;
    g.fillStyle = '#e8eef6'; // lit rim
    g.beginPath();
    g.ellipse(0, cy, r * 1.16, r * 0.36, 0, 0, TAU);
    g.fill();
    g.fillStyle = '#8593a8'; // sunlit inner wall
    g.beginPath();
    g.ellipse(0, cy + 0.008, r, r * 0.27, 0, 0, TAU);
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = '#1e293b'; // shadowed bowl
    g.beginPath();
    g.ellipse(r * 0.2, cy - r * 0.05, r, r * 0.26, 0, 0, TAU);
    g.fill();
    g.restore();
  });
}

export function bakeDetails(stage) {
  const type = stage.palette.surfaceType;
  if (type === 'grass') {
    return {
      tufts: [grassTuft(1, 4, 0.34), grassTuft(2, 5, 0.42), grassTuft(3, 5, 0.3), grassTuft(4, 6, 0.48)],
      flowers: [grassTuft(5, 4, 0.3, '#f8fafc'), grassTuft(6, 4, 0.3, '#f472b6')],
      rocks: [rock(7, 0.24, '#5f6b78', '#8b96a3', '#bcc6d0'), rock(8, 0.17, '#5b6470', '#828d99', '#b4bec8')],
    };
  }
  if (type === 'sand') {
    return {
      ripples: [sandRipples(1), sandRipples(2), sandRipples(3)],
      lips: [sandLip(0.6), sandLip(0.85)],
      scrub: dryScrub(),
      rocks: [rock(4, 0.2, '#7c3f1f', '#a55d2c', '#e0a058'), rock(5, 0.14, '#7c3f1f', '#b0683a', '#e8b06c')],
    };
  }
  return {
    craters: [miniCrater(0.3), miniCrater(0.46), miniCrater(0.64)],
    rocks: [
      rock(1, 0.16, '#3b475a', '#8390a4', '#e2e8f0'),
      rock(2, 0.24, '#334155', '#7b889c', '#dbe3ec'),
      rock(3, 0.34, '#334155', '#76849a', '#e2e8f0'),
      rock(4, 0.2, '#3b475a', '#8a97ab', '#f1f5f9'),
    ],
  };
}

// pts: visible terrain polyline [{ idx, wx, wy, x, y }] with screen x/y.
// zones: surface zones (sorted), which have their own look and stay clear of grass and stones.
export function drawDetails(ctx, details, stage, pts, zoom, zones) {
  const fade = clamp((zoom - DETAIL_MIN_ZOOM) / 4, 0, 1);
  if (fade <= 0) return;
  const type = stage.palette.surfaceType;
  const seed = stage.seed;
  ctx.globalAlpha = fade;
  let zone = 0;

  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    while (zone < zones.length && zones[zone].end < a.wx) zone++;
    if (zone < zones.length && b.wx >= zones[zone].start) continue;
    const idx = a.idx;
    const roll = detRand(idx, seed + 501);
    const pick = detRand(idx, seed + 509);
    const t = detRand(idx, seed + 521);
    const size = zoom * (0.8 + detRand(idx, seed + 523) * 0.4);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const flip = pick * 7 - Math.floor(pick * 7) > 0.5;

    let sprite = null;
    if (type === 'grass') {
      if (roll < 0.72) sprite = details.tufts[Math.floor(pick * details.tufts.length)];
      else if (roll < 0.8) sprite = details.flowers[Math.floor(pick * details.flowers.length)];
      else if (roll < 0.85) sprite = details.rocks[Math.floor(pick * details.rocks.length)];
    } else if (type === 'sand') {
      // Bright lip where the ground curves over a crest (downhill on both sides of the vertex)
      const curve = a.wy * 2 - pts[i - 1].wy - b.wy;
      if (curve > 0.035) {
        const lip = details.lips[Math.floor(pick * details.lips.length)];
        const lipAngle = Math.atan2(b.y - pts[i - 1].y, b.x - pts[i - 1].x);
        drawProp(ctx, lip, a.x, a.y, zoom, lipAngle, false);
      }
      if (roll < 0.5) sprite = details.ripples[Math.floor(pick * details.ripples.length)];
      else if (roll < 0.55) sprite = details.scrub;
      else if (roll < 0.6) sprite = details.rocks[Math.floor(pick * details.rocks.length)];
    } else if (roll < 0.17) {
      sprite = details.craters[Math.floor(pick * details.craters.length)];
    } else if (roll < 0.36) {
      sprite = details.rocks[Math.floor(pick * details.rocks.length)];
    }
    if (sprite) drawProp(ctx, sprite, x, y, size, angle, flip);
  }
  ctx.globalAlpha = 1;
}

// ---------- Background props ----------

const PROP_CELL = 16; // meters
const PROP_MARGIN = 9; // meters drawn beyond the screen edges so wide props never pop in
const SPAWN_CLEAR = 5; // keep the start pad (and menu shot) uncluttered

function pine(haze, seed) {
  return bakeProp({ w: 2.6, up: 5.1, down: 0.6, haze, hazeAlpha: 0.26 }, (g) => {
    g.fillStyle = '#5b4330';
    g.fillRect(-0.13, -1.1, 0.26, 1.7);
    const tiers = 6;
    for (let t = tiers - 1; t >= 0; t--) {
      const top = -5.0 + t * 0.62;
      const bottom = top + 1.12;
      const half = 0.36 + t * 0.155;
      const tier = (dir) => {
        const pts = [0, top];
        for (let k = 0; k <= 4; k++) {
          const u = 1 - k / 4;
          pts.push(dir * half * u, bottom + (k % 2 ? -0.13 : 0.03) - detRand(t * 8 + k, seed) * 0.07);
        }
        return pts;
      };
      poly(g, tier(-1), t % 2 ? '#24573f' : '#1f4d38');
      poly(g, tier(1), t % 2 ? '#3a7a54' : '#35704d');
      // Dusting of snow on sunlit boughs
      if (t < 4) line(g, [half * 0.25, top + 0.55, half * 0.7, bottom - 0.16], 'rgba(240, 248, 255, 0.55)', 0.07);
    }
  });
}

function fence(haze) {
  return bakeProp({ w: 3.7, up: 1.2, down: 0.6, haze, hazeAlpha: 0.22 }, (g) => {
    for (const y of [-0.82, -0.42]) {
      line(g, [-1.8, y, 1.8, y + 0.03], '#6e5138', 0.13);
      line(g, [-1.8, y - 0.035, 1.8, y - 0.005], '#a98a66', 0.045);
    }
    for (const x of [-1.2, 0, 1.2]) {
      g.fillStyle = '#5e4430';
      g.fillRect(x - 0.09, -1.08, 0.18, 1.65);
      g.fillStyle = '#9a7a58';
      g.fillRect(x + 0.03, -1.08, 0.055, 1.65);
    }
  });
}

function cabin(haze) {
  return bakeProp({ w: 5.4, up: 4.1, down: 1.3, haze, hazeAlpha: 0.22 }, (g) => {
    // Chimney
    g.fillStyle = '#7d7f86';
    g.fillRect(0.95, -3.75, 0.5, 1.3);
    g.fillStyle = '#eef5fb';
    g.fillRect(0.9, -3.88, 0.6, 0.16);
    // Stone footing sinks into the slope
    g.fillStyle = '#6f7680';
    g.fillRect(-2.05, -0.25, 4.1, 1.5);
    // Log wall
    g.fillStyle = '#7a5134';
    g.fillRect(-1.95, -2.05, 3.9, 1.85);
    for (let i = 0; i < 6; i++) line(g, [-1.95, -1.9 + i * 0.31, 1.95, -1.9 + i * 0.31], '#5d3c26', 0.05);
    poly(g, [-1.95, -2.0, 0, -3.35, 1.95, -2.0], '#6b462d');
    // Door and warm windows
    g.fillStyle = '#41291a';
    g.fillRect(-0.35, -1.45, 0.72, 1.25);
    for (const x of [-1.5, 0.75]) {
      g.fillStyle = '#ffd98a';
      g.fillRect(x, -1.5, 0.74, 0.62);
      line(g, [x + 0.37, -1.5, x + 0.37, -0.88], '#4b3020', 0.06);
      line(g, [x, -1.19, x + 0.74, -1.19], '#4b3020', 0.06);
    }
    // Snowy roof
    line(g, [-2.45, -1.75, 0, -3.45, 2.45, -1.75], '#46301f', 0.26);
    line(g, [-2.42, -1.9, 0, -3.6, 2.42, -1.9], '#f2f8fd', 0.22);
    line(g, [-2.4, -1.82, 0, -3.5], '#c3d5e6', 0.08);
  });
}

function saguaro(haze, tall) {
  return bakeProp({ w: 2.6, up: 4.0, down: 0.5, haze, hazeAlpha: 0.26 }, (g) => {
    const h = tall ? 3.6 : 2.7;
    const paths = [
      [[0, 0.45], [0, -h]],
      [[0, -h * 0.38], [-0.72, -h * 0.4], [-0.76, -h * 0.72]],
      [[0, -h * 0.5], [0.7, -h * 0.53], [0.72, -h * (tall ? 0.88 : 0.78)]],
    ];
    const trace = (pts, dx) => {
      g.beginPath();
      g.moveTo(pts[0][0] + dx, pts[0][1]);
      if (pts.length === 2) g.lineTo(pts[1][0] + dx, pts[1][1]);
      else g.arcTo(pts[1][0] + dx, pts[1][1], pts[2][0] + dx, pts[2][1], 0.28);
      if (pts.length === 3) g.lineTo(pts[2][0] + dx, pts[2][1]);
    };
    for (const [color, dx, k] of [['#3f5a33', 0, 1], ['#5f7f45', 0.05, 0.6], ['#8ba05c', 0.12, 0.16]]) {
      g.strokeStyle = color;
      for (let i = 2; i >= 0; i--) {
        g.lineWidth = (i === 0 ? 0.5 : 0.36) * k;
        trace(paths[i], dx);
        g.stroke();
      }
    }
  });
}

function rockArch(haze) {
  return bakeProp({ w: 8.2, up: 5.2, down: 1.4, haze, hazeAlpha: 0.3 }, (g) => {
    const shape = new Path2D();
    shape.moveTo(-3.9, 1.4);
    shape.bezierCurveTo(-3.5, -0.6, -3.7, -2.6, -2.7, -3.9);
    shape.bezierCurveTo(-1.4, -5.2, 1.5, -5.3, 2.7, -4.2);
    shape.bezierCurveTo(3.7, -3.1, 3.2, -1.0, 3.9, 1.4);
    shape.lineTo(1.9, 1.4);
    shape.bezierCurveTo(1.7, -0.6, 2.0, -2.0, 1.1, -2.9);
    shape.bezierCurveTo(0.2, -3.6, -1.1, -3.3, -1.6, -2.3);
    shape.bezierCurveTo(-2.1, -1.2, -1.8, 0.2, -1.7, 1.4);
    shape.closePath();
    g.fillStyle = '#a85a37';
    g.fill(shape);
    g.save();
    g.clip(shape);
    const bands = ['#bb6b41', '#93482e', '#c77d4d', '#9d5033'];
    let y = -5.2;
    for (let b = 0; y < 1.4; b++) {
      const thick = 0.2 + detRand(b, 733) * 0.42;
      if (b % 2 === 0) {
        g.fillStyle = bands[(b / 2) % bands.length];
        g.beginPath();
        for (let x = -4; x <= 4; x += 0.4) g.lineTo(x, y + Math.sin(x * 1.1 + b) * 0.07);
        for (let x = 4; x >= -4; x -= 0.4) g.lineTo(x, y + thick + Math.sin(x * 1.3 + b) * 0.07);
        g.closePath();
        g.fill();
      }
      y += thick;
    }
    const light = g.createLinearGradient(-4, 0, 4, -1);
    light.addColorStop(0, 'rgba(58, 16, 20, 0.5)');
    light.addColorStop(0.5, 'rgba(58, 16, 20, 0.08)');
    light.addColorStop(1, 'rgba(255, 205, 140, 0.3)');
    g.fillStyle = light;
    g.fillRect(-4.1, -5.2, 8.2, 6.6);
    g.restore();
  });
}

function bones(haze) {
  return bakeProp({ w: 3.0, up: 1.2, down: 0.4, haze, hazeAlpha: 0.16 }, (g) => {
    const bone = '#dccfb4';
    // Ribs rising from the sand
    for (let i = 0; i < 5; i++) {
      const x = -1.1 + i * 0.32;
      const h = 0.62 + Math.sin((i / 4) * Math.PI) * 0.36;
      g.strokeStyle = i % 2 ? '#c5b594' : bone;
      g.lineWidth = 0.085;
      g.beginPath();
      g.moveTo(x, 0.3);
      g.quadraticCurveTo(x - 0.16, -h, x + 0.3, -h);
      g.stroke();
    }
    // Horned skull
    g.fillStyle = bone;
    g.beginPath();
    g.ellipse(0.95, -0.2, 0.32, 0.21, 0.45, 0, TAU);
    g.fill();
    line(g, [0.74, -0.34, 0.6, -0.62, 0.72, -0.8], bone, 0.08);
    line(g, [0.95, -0.4, 1.02, -0.68, 1.22, -0.76], bone, 0.08);
    disc(g, 0.95, -0.24, 0.065, '#4a2a1c');
    disc(g, 1.15, -0.06, 0.04, '#4a2a1c');
  });
}

function desertScrub(haze) {
  return bakeProp({ w: 1.9, up: 1.1, down: 0.3, haze, hazeAlpha: 0.2 }, (g) => {
    for (let i = 0; i < 17; i++) {
      const a = Math.PI * (1.06 + (i / 16) * 0.88);
      const r = 0.6 + detRand(i, 811) * 0.32;
      const colors = ['#6f7040', '#8d8a4e', '#565c35'];
      line(g, [0, 0.12, Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.65, Math.cos(a) * r, Math.sin(a) * r], colors[i % 3], 0.055);
      disc(g, Math.cos(a) * r, Math.sin(a) * r, 0.065, colors[(i + 1) % 3]);
    }
  });
}

function lander(haze) {
  return bakeProp({ w: 6.4, up: 5.9, down: 0.9, haze, hazeAlpha: 0.2 }, (g) => {
    // Legs and foot pads
    for (const d of [-1, 1]) {
      line(g, [d * 1.2, -2.2, d * 2.6, -0.1], '#8a94a4', 0.13);
      line(g, [d * 1.2, -1.25, d * 2.25, -0.65], '#6b7585', 0.09);
      line(g, [d * 2.3, 0.0, d * 2.95, 0.0], '#a7b0bd', 0.16);
      line(g, [d * 2.6, 0, d * 2.6, 0.7], '#5b6474', 0.09); // reaches into sloped ground
    }
    // Engine bell
    poly(g, [-0.35, -1.2, 0.35, -1.2, 0.62, -0.5, -0.62, -0.5], '#454e5e');
    // Gold-foil descent stage
    poly(g, [-1.6, -2.35, 1.6, -2.35, 1.6, -1.25, 1.25, -1.05, -1.25, -1.05, -1.6, -1.25], '#b0843a');
    poly(g, [0.35, -2.35, 1.6, -2.35, 1.6, -1.25, 1.25, -1.05, 0.55, -1.05], '#dcb060');
    for (let i = 0; i < 6; i++) {
      const x = -1.35 + i * 0.5;
      line(g, [x, -2.3, x + 0.14, -1.7, x - 0.05, -1.12], i % 2 ? '#8d672a' : '#efcf86', 0.045);
    }
    // Ladder
    line(g, [-1.5, -1.9, -2.35, -0.3], '#c6ced8', 0.05);
    line(g, [-1.28, -1.9, -2.13, -0.3], '#c6ced8', 0.05);
    for (let i = 0; i < 5; i++) line(g, [-1.6 - i * 0.16, -1.7 + i * 0.3, -1.38 - i * 0.16, -1.7 + i * 0.3], '#c6ced8', 0.045);
    // Ascent stage
    poly(g, [-1.1, -2.4, -1.3, -3.2, -0.85, -4.15, 0.75, -4.2, 1.25, -3.4, 1.15, -2.4], '#8f9aab');
    poly(g, [0.2, -2.4, 0.3, -4.18, 0.75, -4.2, 1.25, -3.4, 1.15, -2.4], '#c8d0db');
    poly(g, [-0.92, -3.0, -0.78, -3.7, -0.2, -3.62, -0.35, -3.0], '#17233a');
    line(g, [-0.72, -3.58, -0.6, -3.1], 'rgba(150, 200, 255, 0.6)', 0.05);
    disc(g, 0.7, -3.0, 0.24, '#5c6779');
    // Antenna and dish
    line(g, [0.35, -4.2, 0.35, -5.2], '#a7b0bd', 0.06);
    g.fillStyle = '#d5dce5';
    g.beginPath();
    g.ellipse(0.52, -5.25, 0.18, 0.46, 0.5, 0, TAU);
    g.fill();
    line(g, [-0.6, -4.15, -0.6, -4.85], '#a7b0bd', 0.04);
    disc(g, -0.6, -4.9, 0.07, '#f87171');
  });
}

function flag(haze) {
  return bakeProp({ w: 2.8, up: 2.9, down: 0.4, haze, hazeAlpha: 0.12 }, (g) => {
    line(g, [-0.9, 0.35, -0.9, -2.75], '#cfd6df', 0.07);
    line(g, [-0.9, -2.7, 0.85, -2.7], '#cfd6df', 0.045);
    // Stiffened cloth with frozen ripples
    g.fillStyle = '#e58a22';
    g.beginPath();
    g.moveTo(-0.86, -2.68);
    g.lineTo(0.85, -2.68);
    g.quadraticCurveTo(0.76, -2.2, 0.88, -1.68);
    g.quadraticCurveTo(0.4, -1.56, 0, -1.68);
    g.quadraticCurveTo(-0.45, -1.8, -0.86, -1.66);
    g.closePath();
    g.fill();
    for (const x of [-0.4, 0.42]) line(g, [x, -2.62, x + 0.05, -2.1, x - 0.02, -1.74], 'rgba(120, 58, 8, 0.4)', 0.08);
    // Lightning bolt emblem
    poly(g, [0.1, -2.58, -0.22, -2.1, -0.02, -2.1, -0.12, -1.76, 0.24, -2.25, 0.03, -2.25], '#fff5e0');
  });
}

function boulder(haze, seed, scale) {
  return bakeProp({ w: 3.2, up: 1.7, down: 0.5, haze, hazeAlpha: 0.24 }, (g) => {
    g.scale(scale, scale);
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI + (i / 8) * Math.PI;
      const r = 0.95 + detRand(i, seed) * 0.4;
      pts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    pts.push(1.1, 0.5, -1.1, 0.5);
    poly(g, pts, '#5d6a7f');
    poly(g, [pts[8], pts[9], pts[10], pts[11], pts[12], pts[13], pts[14], pts[15], 0.55, -0.4, 0.1, -0.55], '#a9b5c6');
    poly(g, [pts[0], pts[1], pts[2], pts[3], pts[4], pts[5], -0.35, -0.5, -0.45, 0.5, -1.1, 0.5], '#333f54');
  });
}

export function bakeProps(stage) {
  const haze = stage.palette.propHaze;
  if (stage.id === 'alpine') {
    return { pines: [pine(haze, 1), pine(haze, 2), pine(haze, 3)], fence: fence(haze), cabin: cabin(haze) };
  }
  if (stage.id === 'desert') {
    return {
      cacti: [saguaro(haze, true), saguaro(haze, false)],
      arch: rockArch(haze),
      bones: bones(haze),
      scrub: desertScrub(haze),
    };
  }
  return { lander: lander(haze), flag: flag(haze), boulders: [boulder(haze, 3, 1), boulder(haze, 9, 0.62)] };
}

// Exactly one landmark per `period` cells, at a hashed position inside each block
function isLandmark(cell, period, salt) {
  const block = Math.floor(cell / period);
  return cell === block * period + Math.floor(detRand(block, salt) * period);
}

// view: { ox, oy, zoom, left, right } maps world to screen as x = ox + wx*zoom, y = oy - wy*zoom
export function drawProps(ctx, props, stage, terrain, view) {
  const { ox, oy, zoom } = view;
  const seed = stage.seed;
  const first = Math.floor((view.left - PROP_MARGIN) / PROP_CELL);
  const last = Math.floor((view.right + PROP_MARGIN) / PROP_CELL);

  // Upright prop standing on the lowest ground under its footprint
  const stand = (prop, x, size, foot, flip = false) => {
    if (Math.abs(x) < SPAWN_CLEAR) return;
    const gy = Math.min(terrain.getHeight(x - foot), terrain.getHeight(x), terrain.getHeight(x + foot));
    drawProp(ctx, prop, ox + x * zoom, oy - gy * zoom, zoom * size, 0, flip);
  };
  // Prop tilted to follow the slope
  const lay = (prop, x, size, foot, flip = false) => {
    if (Math.abs(x) < SPAWN_CLEAR) return;
    const gl = terrain.getHeight(x - foot);
    const gr = terrain.getHeight(x + foot);
    drawProp(ctx, prop, ox + x * zoom, oy - ((gl + gr) / 2) * zoom, zoom * size, -Math.atan2(gr - gl, foot * 2), flip);
  };

  for (let c = first; c <= last; c++) {
    const x0 = c * PROP_CELL;
    const roll = detRand(c, seed + 601);
    const spot = detRand(c, seed + 607);
    const x = x0 + 3 + spot * (PROP_CELL - 6);
    const flip = detRand(c, seed + 613) > 0.5;

    if (stage.id === 'alpine') {
      if (isLandmark(c, 12, seed + 617)) {
        stand(props.cabin, x0 + 8, 1, 1.9);
      } else if (roll < 0.58) {
        const count = 1 + Math.floor(detRand(c, seed + 619) * 3);
        for (let k = 0; k < count; k++) {
          const px = x0 + (k + detRand(c * 4 + k, seed + 631)) * (PROP_CELL / 3);
          const size = 0.66 + detRand(c * 4 + k, seed + 641) * 0.5;
          stand(props.pines[(c + k + 300) % 3], px, size, 0.25);
        }
      } else if (roll < 0.78) {
        for (let k = 0; k < 3; k++) lay(props.fence, x0 + 3 + k * 3.55, 1, 1.78);
      }
    } else if (stage.id === 'desert') {
      if (isLandmark(c, 11, seed + 617)) stand(props.arch, x0 + 8, 1, 3.2, flip);
      else if (roll < 0.34) stand(props.cacti[flip ? 0 : 1], x, 0.8 + spot * 0.35, 0.2, spot > 0.5);
      else if (roll < 0.44) lay(props.bones, x, 1, 0.9, flip);
      else if (roll < 0.72) stand(props.scrub, x, 0.75 + spot * 0.5, 0.3, flip);
    } else if (isLandmark(c, 26, seed + 617)) {
      // The flag is planted beside the parked lander (~400 m between sites)
      stand(props.lander, x0 + 6, 1, 2.4);
      stand(props.flag, x0 + 12, 1, 0.1);
    } else if (roll < 0.24) {
      lay(props.boulders[flip ? 0 : 1], x, 0.8 + spot * 0.4, 0.8, spot > 0.5);
    }
  }
}

export function bakeTumbleweed(stage) {
  return bakeProp({ w: 1.2, up: 0.6, down: 0.6, haze: stage.palette.propHaze, hazeAlpha: 0.18 }, (g) => {
    const colors = ['#8f6a38', '#b58d50', '#6d4d28'];
    for (let i = 0; i < 26; i++) {
      const a = detRand(i, 901) * TAU;
      const r = 0.12 + detRand(i, 907) * 0.3;
      g.strokeStyle = colors[i % 3];
      g.lineWidth = 0.032;
      g.beginPath();
      g.ellipse(Math.cos(a) * 0.12, Math.sin(a) * 0.12, r, r * (0.55 + detRand(i, 911) * 0.4), a, 0, TAU * 0.8);
      g.stroke();
    }
  });
}
