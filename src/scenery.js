// Background scenery: sky, sun / Earth / clouds, baked tileable parallax strips and ambient weather.
// Strips are painted once per stage (and again after a resize); each frame only draws images.

import {
  CLOUD_SPRITE_H,
  CLOUD_SPRITE_W,
  EARTH_SPREAD,
  SUN_SPREAD,
  clamp,
  detRand,
  makeCanvas,
  makeCloudSprite,
  makeEarthSprite,
  makeRadialSprite,
  makeSunSprite,
  mod,
  rgba,
} from './sprites.js';

const TAU = Math.PI * 2;

// Parallax layers scroll at a fixed scale so camera zoom never slides the background
const PARALLAX_PX_PER_M = 40;
const TILE_W = 2560; // CSS px; all ridge functions repeat over exactly this width
const TILE_OVERLAP = 2; // extra columns repeating the left edge, so tile joins never show
const MAX_NEAR_SCALE = 1.6; // keeps the near strip about 4096 px wide

// Vertical extents are fractions of screen height
const LAYERS = [
  { id: 'far', parallax: 0.08, top: 0.24, bottom: 0.68, haze: 0.3 },
  { id: 'mid', parallax: 0.17, top: 0.42, bottom: 0.78, haze: 0.35 },
  { id: 'near', parallax: 0.32, top: 0.52, bottom: 0.88, haze: 0.5 },
];

// ---------- Periodic ridge functions (0..1). Whole-number k repeats exactly over TILE_W ----------

// Sharp crests with round valleys
function ridged(harmonics, seed) {
  return (u) => {
    let v = 0;
    for (let i = 0; i < harmonics.length; i++) {
      const [k, a] = harmonics[i];
      v += a * (1 - Math.abs(Math.sin((Math.PI * k * u) / TILE_W + detRand(i, seed) * TAU)));
    }
    return v;
  };
}

// Smooth rolling hills
function rolling(harmonics, seed) {
  return (u) => {
    let v = 0.5;
    for (let i = 0; i < harmonics.length; i++) {
      const [k, a] = harmonics[i];
      v += 0.5 * a * Math.sin((TAU * k * u) / TILE_W + detRand(i, seed) * TAU);
    }
    return v;
  };
}

// Repeat a drawing one tile to each side so features crossing the edge wrap
function wrapped(g, fn) {
  for (let off = -1; off <= 1; off++) {
    g.save();
    g.translate(off * TILE_W, 0);
    fn();
    g.restore();
  }
}

// ---------- Painters ----------

// Faceted peaks (or smooth dunes) lit from the right: every crest gets a descending arete that
// splits its sunlit face from its shaded one, plus an optional snowcap.
function paintPeaks(g, H, o) {
  const n = o.points;
  const step = TILE_W / n;
  const ys = [];
  for (let i = 0; i < n; i++) {
    const v = o.ridge(i * step) + (detRand(i, o.seed + 3) - 0.5) * (o.rough || 0);
    ys.push(o.y0 - v * (o.y0 - o.y1));
  }
  const at = (i) => ys[mod(i, n)];

  const body = new Path2D();
  body.moveTo(-step, H);
  for (let i = -1; i <= n + 1; i++) body.lineTo(i * step, at(i));
  body.lineTo((n + 1) * step, H);
  body.closePath();
  g.fillStyle = o.shade;
  g.fill(body);

  // Local crests
  const peaks = [];
  for (let i = 0; i < n; i++) {
    let isPeak = true;
    for (let d = 1; d <= o.window && isPeak; d++) {
      if (at(i - d) < at(i) || at(i + d) <= at(i)) isPeak = false;
    }
    if (isPeak) peaks.push(i);
  }
  if (peaks.length === 0) return;

  const lit = new Path2D();
  const gullies = new Path2D(); // shaded creases on lit faces
  const glints = new Path2D(); // lighter creases on shaded faces
  const snow = new Path2D();

  for (let p = 0; p < peaks.length; p++) {
    const i = peaks[p];
    const next = p + 1 < peaks.length ? peaks[p + 1] : peaks[0] + n;
    const prev = p > 0 ? peaks[p - 1] : peaks[peaks.length - 1] - n;
    let valley = i;
    for (let j = i; j <= next; j++) if (at(j) > at(valley)) valley = j;
    let leftValley = i;
    for (let j = i; j >= prev; j--) if (at(j) > at(leftValley)) leftValley = j;

    const py = at(i);
    const drop = H - py;
    const spanL = (i - leftValley) * step;
    const spanR = (valley - i) * step;
    const lean = spanL * (0.15 + detRand(i, o.seed + 11) * 0.35);
    const bend = detRand(i, o.seed + 13) * TAU;

    for (let off = -n; off <= n; off += n) {
      const px = (i + off) * step;
      if (px < -TILE_W * 0.6 || px > TILE_W * 1.6) continue;

      lit.moveTo(px, py);
      for (let j = i + 1; j <= valley; j++) lit.lineTo((j + off) * step, at(j));
      lit.lineTo(px + spanR * (0.8 + detRand(i, o.seed + 17) * 0.3), H);
      const segs = o.smooth ? 14 : 7;
      for (let s = segs; s >= 1; s--) {
        const t = s / segs;
        const wobble = o.smooth
          ? Math.sin(t * 4.2 + bend) * spanL * 0.12 * t
          : (detRand(i * 16 + s, o.seed + 19) - 0.5) * Math.min(spanL, spanR) * 0.42 * (s === segs ? 0.3 : 1);
        lit.lineTo(px - lean * t + wobble, py + drop * t);
      }
      lit.closePath();

      if (!o.smooth) {
        for (let k = 0; k < 4; k++) {
          const onLit = k % 2 === 0;
          const span = onLit ? spanR : spanL;
          const dir = onLit ? 1 : -1;
          const j = i + dir * Math.round((span / step) * (0.15 + detRand(i * 8 + k, o.seed + 23) * 0.6));
          const x = (j + off) * step;
          const y = at(j) + 1;
          const len = drop * (0.25 + detRand(i * 8 + k, o.seed + 29) * 0.4);
          const wide = Math.max(6, span * 0.16);
          const path = onLit ? gullies : glints;
          path.moveTo(x, y);
          path.lineTo(x + dir * wide * 1.5, y + len);
          path.lineTo(x + dir * wide * 0.3, y + len * 0.72);
          path.closePath();
        }
      }

      if (o.snowLit && py < o.snowLine) {
        const capY = py + (o.snowLine - py) * (0.65 + detRand(i, o.seed + 31) * 0.35);
        let jl = i;
        let jr = i;
        while (jl > leftValley && at(jl) < capY) jl--;
        while (jr < valley && at(jr) < capY) jr++;
        const xl = (jl + off) * step;
        const xr = (jr + off) * step;
        snow.moveTo(xl, py - 4);
        snow.lineTo(xr, py - 4);
        snow.lineTo(xr, capY);
        const teeth = Math.max(4, Math.round((xr - xl) / 11));
        for (let k = 1; k < teeth; k++) {
          const tooth = (capY - py) * (k % 2 ? 0.28 : -0.3) * (0.5 + detRand(i * 32 + k, o.seed + 37));
          snow.lineTo(xr + ((xl - xr) * k) / teeth, capY + tooth);
        }
        snow.lineTo(xl, capY);
        snow.closePath();
      }
    }
  }

  g.save();
  g.clip(body);
  g.fillStyle = 'rgba(255, 255, 255, 0.07)';
  g.fill(glints);
  g.fillStyle = o.lit;
  g.fill(lit);
  g.fillStyle = rgba(o.shade, 0.42);
  g.fill(gullies);
  if (o.snowLit) {
    g.fillStyle = o.snowShade;
    g.fill(snow);
    g.clip(lit);
    g.fillStyle = o.snowLit;
    g.fill(snow);
  }
  g.restore();

  if (o.crest) {
    g.strokeStyle = o.crest;
    g.lineWidth = 1.6;
    g.beginPath();
    for (let i = -1; i <= n + 1; i++) g.lineTo(i * step, at(i) + 0.5);
    g.stroke();
  }
}

// Tiered conifer silhouette with a sunlit right side
function paintPine(g, x, y, height, dark, lit) {
  const half = height * 0.24;
  g.fillStyle = dark;
  g.beginPath();
  g.moveTo(x, y - height);
  for (let t = 1; t <= 3; t++) {
    const ty = y - height * (1 - t * 0.31);
    g.lineTo(x + half * (t / 3), ty);
    if (t < 3) g.lineTo(x + half * (t / 3) * 0.5, ty);
  }
  g.lineTo(x + height * 0.03, y - height * 0.07);
  g.lineTo(x + height * 0.03, y + 3);
  g.lineTo(x - height * 0.03, y + 3);
  g.lineTo(x - height * 0.03, y - height * 0.07);
  for (let t = 3; t >= 1; t--) {
    const ty = y - height * (1 - t * 0.31);
    if (t < 3) g.lineTo(x - half * (t / 3) * 0.5, ty);
    g.lineTo(x - half * (t / 3), ty);
  }
  g.closePath();
  g.fill();
  if (lit) {
    g.fillStyle = lit;
    g.beginPath();
    for (let t = 1; t <= 3; t++) {
      const ty = y - height * (1 - t * 0.31);
      g.moveTo(x + half * 0.05, ty - height * 0.24);
      g.lineTo(x + half * (t / 3) * 0.92, ty);
      g.lineTo(x + half * (t / 3) * 0.35, ty);
    }
    g.fill();
  }
}

function paintAlpineNear(g, H, colors, seed, unit) {
  const ridge = rolling([[2, 0.45], [5, 0.3], [9, 0.16], [17, 0.09]], seed);
  const yAt = (u) => H * (0.58 - ridge(u) * 0.34);
  const rowOf = (row, spacing, minH, maxH, dropPx, dark, lit) => {
    const count = Math.round(TILE_W / spacing);
    wrapped(g, () => {
      for (let i = 0; i < count; i++) {
        // Clumps with clearings between them
        const density = Math.sin((TAU * 3 * i) / count + row * 2) + Math.sin((TAU * 7 * i) / count + row);
        if (detRand(i, seed + row * 50 + 1) > 0.78 + density * 0.24) continue;
        const u = (i + detRand(i, seed + row * 50 + 2) * 0.9) * (TILE_W / count);
        const height = (minH + detRand(i, seed + row * 50 + 3) * (maxH - minH)) * unit;
        paintPine(g, u, yAt(u) + dropPx * unit, height, dark, lit);
      }
    });
  };

  rowOf(1, 12 * unit, 24, 44, 5, colors.pineBack, null);

  const grass = g.createLinearGradient(0, H * 0.2, 0, H * 0.7);
  grass.addColorStop(0, colors.lit);
  grass.addColorStop(1, colors.shade);
  g.fillStyle = grass;
  g.beginPath();
  g.moveTo(0, H);
  for (let u = 0; u <= TILE_W + 8; u += 8) g.lineTo(u, yAt(u));
  g.lineTo(TILE_W + 8, H);
  g.closePath();
  g.fill();

  rowOf(2, 17 * unit, 30, 56, 16, colors.pineFront, colors.pineLit);
}

// Flat-topped mesas: talus skirt, banded cliff, shaded left side and sunlit right side
function paintMesas(g, H, o) {
  for (let m = 0; m < o.count; m++) {
    const c = ((m + 0.15 + detRand(m, o.seed) * 0.7) * TILE_W) / o.count;
    const height = H * (o.minH + detRand(m, o.seed + 1) * (o.maxH - o.minH));
    const half = (o.minW + detRand(m, o.seed + 2) * (o.maxW - o.minW)) / 2;
    const base = H * o.floorY + 8;
    const top = base - height;
    const talusY = base - height * 0.4;
    const foot = half + height * 0.6;
    const notch = height * (0.08 + detRand(m, o.seed + 4) * 0.12);
    const step = half * (0.25 + detRand(m, o.seed + 5) * 0.4);

    wrapped(g, () => {
      const path = new Path2D();
      path.moveTo(c - foot, base + 12);
      path.lineTo(c - half * 1.05 - 4, talusY);
      path.lineTo(c - half, top + notch + 3);
      path.lineTo(c - half + 4, top + notch);
      path.lineTo(c - half + step, top + notch * 0.9);
      path.lineTo(c - half + step + 3, top);
      path.lineTo(c + half - 5, top + 1);
      path.lineTo(c + half, top + 5);
      path.lineTo(c + half * 1.05 + 4, talusY);
      path.lineTo(c + foot, base + 12);
      path.closePath();

      g.save();
      g.clip(path);
      g.fillStyle = o.rock;
      g.fillRect(c - foot, top, foot * 2, height + 20);

      // Horizontal strata, thinner toward the top
      let y = top;
      for (let b = 0; y < talusY; b++) {
        const thick = height * (0.035 + detRand(b, o.seed + 7) * 0.075);
        g.fillStyle = o.bands[b % o.bands.length];
        g.beginPath();
        for (let x = -half * 1.2; x <= half * 1.2; x += 12) g.lineTo(c + x, y + Math.sin(x * 0.045 + b) * 1.3);
        for (let x = half * 1.2; x >= -half * 1.2; x -= 12) {
          g.lineTo(c + x, y + thick + Math.sin(x * 0.04 + b * 2) * 1.3);
        }
        g.closePath();
        g.fill();
        y += thick;
      }

      // Erosion clefts in the cliff and gullies in the talus
      g.strokeStyle = 'rgba(48, 14, 18, 0.28)';
      g.lineWidth = 2;
      g.beginPath();
      const clefts = Math.max(3, Math.round(half / 14));
      for (let k = 0; k < clefts; k++) {
        const x = c - half + ((k + detRand(m * 32 + k, o.seed + 9)) / clefts) * half * 2;
        g.moveTo(x, top + notch + height * detRand(m * 32 + k, o.seed + 10) * 0.12);
        g.lineTo(x + 2, talusY);
        g.lineTo(x + (x - c) * 0.35, base);
      }
      g.stroke();

      const light = g.createLinearGradient(c - foot, 0, c + foot, 0);
      light.addColorStop(0, 'rgba(40, 10, 28, 0.6)');
      light.addColorStop(0.36, 'rgba(40, 10, 28, 0.42)');
      light.addColorStop(0.5, 'rgba(40, 10, 28, 0.06)');
      light.addColorStop(0.62, 'rgba(255, 190, 120, 0.06)');
      light.addColorStop(1, 'rgba(255, 190, 120, 0.34)');
      g.fillStyle = light;
      g.fillRect(c - foot, top, foot * 2, height + 20);
      g.restore();

      // Sunlit cap edge
      g.strokeStyle = 'rgba(255, 205, 145, 0.5)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(c - half + step + 3, top + 0.7);
      g.lineTo(c + half - 5, top + 1.7);
      g.lineTo(c + half, top + 5);
      g.stroke();
    });
  }

  const floor = rolling([[3, 0.5], [7, 0.3], [13, 0.2]], o.seed + 40);
  g.fillStyle = o.floor;
  g.beginPath();
  g.moveTo(0, H);
  for (let u = 0; u <= TILE_W + 10; u += 10) g.lineTo(u, H * o.floorY - floor(u) * H * 0.05);
  g.lineTo(TILE_W + 10, H);
  g.closePath();
  g.fill();
}

// Crater opening seen at a low angle; light from the right hits the left inner wall
function paintCraterOpening(g, x, y, rx, ry, rim, bowl, wall) {
  g.fillStyle = rim;
  g.beginPath();
  g.ellipse(x, y, rx * 1.1, ry * 1.32, 0, 0, TAU);
  g.fill();
  g.save();
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, TAU);
  g.clip();
  g.fillStyle = wall;
  g.fillRect(x - rx, y - ry, rx * 2, ry * 2);
  g.fillStyle = bowl;
  g.beginPath();
  g.ellipse(x + rx * 0.24, y - ry * 0.12, rx, ry * 1.05, 0, 0, TAU);
  g.fill();
  g.restore();
}

// Large raised craters: a lit / shaded outer wall under a dark elliptical opening
function paintCraterRims(g, H, colors, seed) {
  const count = 6;
  for (let m = 0; m < count; m++) {
    const c = ((m + 0.2 + detRand(m, seed) * 0.6) * TILE_W) / count;
    const R = 90 + detRand(m, seed + 1) * 110;
    const base = H * 0.66;
    const y = H * (0.18 + detRand(m, seed + 2) * 0.24);
    const ry = R * 0.13;
    wrapped(g, () => {
      const wall = g.createLinearGradient(c - R * 1.6, 0, c + R * 1.6, 0);
      wall.addColorStop(0, colors.shade);
      wall.addColorStop(0.52, colors.shade);
      wall.addColorStop(0.66, colors.lit);
      wall.addColorStop(1, colors.lit);
      g.fillStyle = wall;
      g.beginPath();
      g.moveTo(c - R * 1.9, base + 6);
      g.quadraticCurveTo(c - R * 1.2, y + H * 0.1, c - R * 1.08, y);
      // Broken rim silhouette along the far edge
      for (let k = 1; k < 16; k++) {
        const a = Math.PI + (k / 16) * Math.PI;
        const jag = (detRand(m * 32 + k, seed + 5) - 0.3) * ry * 0.5;
        g.lineTo(c + Math.cos(a) * R * 1.08, y + Math.sin(a) * ry * 1.3 - jag);
      }
      g.lineTo(c + R * 1.08, y);
      g.quadraticCurveTo(c + R * 1.2, y + H * 0.1, c + R * 1.9, base + 6);
      g.closePath();
      g.fill();
      paintCraterOpening(g, c, y, R, ry, colors.lit, colors.shade, '#a5b1c4');
    });
  }

  const floor = rolling([[4, 0.5], [9, 0.3], [21, 0.2]], seed + 20);
  g.fillStyle = colors.floor;
  g.beginPath();
  g.moveTo(0, H);
  for (let u = 0; u <= TILE_W + 8; u += 8) g.lineTo(u, H * 0.66 - floor(u) * H * 0.1);
  g.lineTo(TILE_W + 8, H);
  g.closePath();
  g.fill();
}

function paintLayer(g, H, stage, layerId, unit) {
  const colors = stage.palette.scenery[layerId];
  const seed = stage.seed;

  if (stage.id === 'desert') {
    if (layerId === 'near') {
      paintPeaks(g, H, {
        ...colors,
        ridge: ridged([[4, 0.55], [7, 0.27], [11, 0.18]], seed + 3),
        points: 320,
        window: 14,
        smooth: true,
        y0: H * 0.6,
        y1: H * 0.12,
        seed: seed + 3,
      });
    } else {
      const far = layerId === 'far';
      paintMesas(g, H, {
        ...colors,
        count: far ? 9 : 6,
        minW: far ? 90 : 130,
        maxW: far ? 270 : 330,
        minH: far ? 0.24 : 0.3,
        maxH: far ? 0.5 : 0.52,
        floorY: far ? 0.68 : 0.62,
        seed: seed + (far ? 1 : 2),
      });
    }
    return;
  }

  if (stage.id === 'lunar') {
    if (layerId === 'mid') {
      paintCraterRims(g, H, colors, seed + 2);
      return;
    }
    const far = layerId === 'far';
    paintPeaks(g, H, {
      ...colors,
      ridge: far
        ? ridged([[6, 0.46], [11, 0.28], [23, 0.17], [41, 0.09]], seed + 1)
        : ridged([[3, 0.5], [8, 0.3], [13, 0.2]], seed + 3),
      points: far ? 280 : 200,
      window: far ? 4 : 5,
      rough: far ? 0.05 : 0.03,
      y0: H * (far ? 0.72 : 0.56),
      y1: H * (far ? 0.12 : 0.18),
      seed: seed + (far ? 1 : 3),
    });
    if (!far) {
      wrapped(g, () => {
        for (let i = 0; i < 26; i++) {
          const x = detRand(i, seed + 61) * TILE_W;
          const y = H * (0.56 + detRand(i, seed + 62) * 0.2);
          const rx = (12 + detRand(i, seed + 63) * 40) * unit;
          paintCraterOpening(g, x, y, rx, rx * 0.2, colors.rim, colors.bowl, colors.lit);
        }
      });
    }
    return;
  }

  // Alpine
  if (layerId === 'near') {
    paintAlpineNear(g, H, colors, seed + 3, unit);
    return;
  }
  const far = layerId === 'far';
  paintPeaks(g, H, {
    ...colors,
    ridge: far
      ? ridged([[5, 0.5], [9, 0.28], [19, 0.15], [37, 0.07]], seed + 1)
      : ridged([[6, 0.48], [11, 0.3], [23, 0.15], [43, 0.07]], seed + 2),
    points: 256,
    window: 4,
    rough: 0.04,
    y0: H * (far ? 0.74 : 0.62),
    y1: H * 0.02,
    snowLine: H * (far ? 0.58 : 0.32),
    seed: seed + (far ? 1 : 2),
  });
}

function bakeLayer(stage, layer, h, scale) {
  const H = (layer.bottom - layer.top) * h;
  const canvas = makeCanvas((TILE_W + TILE_OVERLAP) * scale, H * scale);
  const g = canvas.getContext('2d');
  // Fit the integer canvas size exactly
  g.scale(canvas.width / (TILE_W + TILE_OVERLAP), canvas.height / H);
  g.lineJoin = 'round';
  paintLayer(g, H, stage, layer.id, clamp(h / 800, 0.6, 1.8));

  // Atmospheric haze: the foot of each layer melts into a flat base colour
  const base = stage.palette.scenery[layer.id].base;
  g.globalCompositeOperation = 'source-atop';
  const haze = g.createLinearGradient(0, H * layer.haze, 0, H * 0.97);
  haze.addColorStop(0, rgba(base, 0));
  haze.addColorStop(0.55, rgba(base, 0.5));
  haze.addColorStop(1, rgba(base, 1));
  g.fillStyle = haze;
  g.fillRect(0, 0, TILE_W + TILE_OVERLAP, H);
  return canvas;
}

// ---------- Runtime ----------

const STAR_COUNT = 110;
const CLOUD_COUNT = 7;
const SNOW_COUNT = 56;
const DUST_COUNT = 34;
const METEOR_PERIOD = 9; // seconds
const METEOR_TIME = 0.75;

export class Scenery {
  constructor(stage, height, dpr) {
    const p = stage.palette;
    this.stage = stage;
    this.dpr = dpr;

    this.sun = p.sunPos ? makeSunSprite(p.sunColor, p.sunGlow) : null;
    this.earth = p.earth ? makeEarthSprite() : null;
    this.clouds = p.cloud
      ? [1, 2, 3, 4].map((i) => makeCloudSprite(stage.seed + i * 17, p.cloud.light, p.cloud.shade))
      : null;
    this.star = p.stars
      ? makeRadialSprite(8, [
          [0, 'rgba(241, 245, 249, 1)'],
          [0.45, 'rgba(241, 245, 249, 0.9)'],
          [1, 'rgba(241, 245, 249, 0)'],
        ])
      : null;
    this.flake =
      p.weather === 'snow'
        ? makeRadialSprite(12, [
            [0, 'rgba(255, 255, 255, 1)'],
            [0.5, 'rgba(255, 255, 255, 0.85)'],
            [1, 'rgba(225, 238, 250, 0)'],
          ])
        : p.weather === 'dust'
          ? makeRadialSprite(12, [
              [0, 'rgba(255, 224, 170, 0.9)'],
              [1, 'rgba(255, 206, 140, 0)'],
            ])
          : null;
    this.meteor = p.weather === 'meteors' ? makeMeteorSprite() : null;

    this.skyGradient = null;
    this.skyGradientH = 0;
    this.bakeStrips(height, dpr);
  }

  // Strip geometry is stored in screen fractions, so old strips still fit (stretched) mid-resize
  bakeStrips(height, dpr) {
    this.height = height;
    this.dpr = dpr;
    const nearScale = Math.min(dpr, MAX_NEAR_SCALE);
    this.strips = LAYERS.map((layer) =>
      bakeLayer(this.stage, layer, height, layer.id === 'near' ? nearScale : 1)
    );
  }

  drawSky(ctx, w, h, camX, time, fxTime, reducedMotion) {
    const p = this.stage.palette;

    if (!this.skyGradient || this.skyGradientH !== h) {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, p.skyTop);
      grad.addColorStop(p.daylight ? 0.34 : 0.45, p.skyMid);
      grad.addColorStop(p.daylight ? 0.62 : 0.8, p.skyBottom);
      this.skyGradient = grad;
      this.skyGradientH = h;
    }
    ctx.fillStyle = this.skyGradient;
    ctx.fillRect(0, 0, w, h);

    if (this.star) {
      for (let i = 0; i < STAR_COUNT; i++) {
        const sx = mod(detRand(i, 11) * (w + 200) - camX * (0.4 + (i % 3) * 0.25), w + 40) - 20;
        const sy = detRand(i, 29) * h * 0.68;
        const r = (0.6 + detRand(i, 43) * 1.5) * 1.3;
        const twinkle = 0.55 + 0.45 * Math.sin(time * (1.2 + detRand(i, 59) * 2.5) + i);
        ctx.globalAlpha = twinkle * 0.85;
        ctx.drawImage(this.star, sx - r, sy - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
    }

    if (this.meteor && !reducedMotion) this.drawMeteor(ctx, w, h, fxTime);

    if (this.sun) {
      // Drift eases toward a limit: never jumps, never leaves the sky
      const maxDrift = w * 0.3;
      const x = w * p.sunPos.x - maxDrift * Math.tanh((camX * 0.12) / maxDrift);
      const half = p.sunPos.r * SUN_SPREAD;
      ctx.drawImage(this.sun, x - half, h * p.sunPos.y - half, half * 2, half * 2);
    }

    if (this.earth) {
      const e = p.earth;
      const rise = 1 - Math.exp(-Math.max(0, camX) / e.riseDist);
      const y = h * (e.yStart + (e.yEnd - e.yStart) * rise);
      const half = e.r * EARTH_SPREAD;
      ctx.drawImage(this.earth, w * e.x - half, y - half, half * 2, half * 2);
    }

    if (this.clouds) {
      ctx.globalAlpha = p.cloud.alpha;
      const maxW = 270;
      const span = w + maxW;
      for (let i = 0; i < CLOUD_COUNT; i++) {
        const cw = 130 + detRand(i, 97) * 130;
        const ch = (cw * CLOUD_SPRITE_H) / CLOUD_SPRITE_W;
        const depth = 0.6 + cw / 260; // bigger clouds are nearer and faster
        const x = mod(detRand(i, 71) * span - camX * 2.2 * depth - time * 2.6 * depth, span) - maxW;
        const y = h * (0.07 + detRand(i, 83) * 0.22);
        ctx.drawImage(this.clouds[i % this.clouds.length], x, y, cw, ch);
      }
      ctx.globalAlpha = 1;
    }
  }

  drawMeteor(ctx, w, h, t) {
    const n = Math.floor(t / METEOR_PERIOD);
    const u = (t - n * METEOR_PERIOD) / METEOR_TIME;
    if (u >= 1 || detRand(n, 401) < 0.25) return;
    const angle = Math.PI - 0.25 - detRand(n, 402) * 0.35; // toward the lower left
    const dist = (0.18 + detRand(n, 403) * 0.14) * w * u;
    const x = w * (0.3 + detRand(n, 404) * 0.6) + Math.cos(angle) * dist;
    const y = h * (0.05 + detRand(n, 405) * 0.18) + Math.sin(angle) * dist;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = Math.sin(u * Math.PI) * 0.75;
    ctx.drawImage(this.meteor, -110, -1.5, 112, 3);
    ctx.restore();
  }

  drawStrips(ctx, w, h, camX, camY) {
    const snap = this.dpr;
    for (let l = 0; l < LAYERS.length; l++) {
      const layer = LAYERS[l];
      // Vertical parallax eases to a limit so long climbs can't push a layer off screen
      const maxShift = h * 0.06;
      const shift = maxShift * Math.tanh(((camY - 2) * layer.parallax * 6) / maxShift);
      const y = Math.round((layer.top * h + shift) * snap) / snap;
      const stripH = (layer.bottom - layer.top) * h;

      const offset = mod(camX * PARALLAX_PX_PER_M * layer.parallax, TILE_W);
      for (let x = -Math.round(offset * snap) / snap; x < w; x += TILE_W) {
        ctx.drawImage(this.strips[l], x, y, TILE_W + TILE_OVERLAP, stripH);
      }

      const below = y + stripH - 1;
      if (below < h) {
        ctx.fillStyle = this.stage.palette.scenery[layer.id].base;
        ctx.fillRect(0, below, w, h - below);
      }
    }
  }

  // Ambient snow / dust. Positions are pure functions of time and camera, so nothing is stored.
  drawWeather(ctx, w, h, camX, camY, t) {
    if (!this.flake) return;
    const snow = this.stage.palette.weather === 'snow';
    const count = snow ? SNOW_COUNT : DUST_COUNT;
    const sw = w + 40;
    const sh = h + 20;
    for (let i = 0; i < count; i++) {
      const depth = detRand(i, 211); // 0 far .. 1 near
      const px = 6 + depth * 14; // parallax px per meter
      const wind = snow ? 14 + depth * 20 : 40 + depth * 70;
      const fall = snow ? 26 + depth * 38 : 3 + depth * 5;
      const sway = Math.sin(t * (0.7 + detRand(i, 223)) + i) * (snow ? 12 : 6);
      const x = mod(detRand(i, 227) * sw - camX * px - t * wind + sway, sw) - 20;
      const y = mod(detRand(i, 229) * sh + camY * px + t * fall, sh) - 10;
      const r = snow ? 1.5 + depth * 2.2 : 1.2 + depth * 1.8;
      const rx = snow ? r : r * 2.4;
      ctx.globalAlpha = snow ? 0.5 + depth * 0.4 : 0.25 + depth * 0.35;
      ctx.drawImage(this.flake, x - rx, y - r, rx * 2, r * 2);
    }
    ctx.globalAlpha = 1;
  }
}

function makeMeteorSprite() {
  const c = makeCanvas(224, 6);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 224, 0);
  grad.addColorStop(0, 'rgba(186, 220, 255, 0)');
  grad.addColorStop(0.8, 'rgba(214, 234, 255, 0.6)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 1)');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, 3);
  g.lineTo(218, 0);
  g.lineTo(224, 3);
  g.lineTo(218, 6);
  g.closePath();
  g.fill();
  return c;
}

// Small scene for a stage card, using the same painters as the game
export function makeStagePreview(stage) {
  const w = 960; // virtual scene size, drawn at half scale
  const h = 268;
  const canvas = makeCanvas(w / 2, h / 2);
  const ctx = canvas.getContext('2d');
  ctx.scale(0.5, 0.5);

  const scenery = new Scenery(stage, h, 1);
  const camX = stage.palette.earth ? stage.palette.earth.riseDist * 2 : 0;
  scenery.drawSky(ctx, w, h, camX, 0, 0, true);
  scenery.drawStrips(ctx, w, h, camX, 2);

  const p = stage.palette;
  const groundY = (x) => h * 0.8 - Math.sin(x * 0.0075 + stage.seed) * 17 - Math.sin(x * 0.019) * 7;
  ctx.beginPath();
  ctx.moveTo(-10, h);
  for (let x = -10; x <= w + 10; x += 10) ctx.lineTo(x, groundY(x));
  ctx.lineTo(w + 10, h);
  ctx.closePath();
  const soil = ctx.createLinearGradient(0, h * 0.7, 0, h);
  soil.addColorStop(0, p.soilTop);
  soil.addColorStop(1, p.soilMid);
  ctx.fillStyle = soil;
  ctx.fill();

  ctx.beginPath();
  for (let x = -10; x <= w + 10; x += 10) ctx.lineTo(x, groundY(x));
  ctx.lineWidth = 10;
  ctx.strokeStyle = p.surfaceEdge;
  ctx.stroke();
  ctx.lineWidth = 5;
  ctx.strokeStyle = p.surfaceTop;
  ctx.stroke();
  return canvas;
}
