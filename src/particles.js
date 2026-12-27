// Lightweight particle system for wheel dirt, exhaust puffs, turbo flames, pickups, and crash sparks

const MAX_PARTICLES = 360;

// Exhaust puffs are laid down by distance travelled, so the trail density doesn't depend on speed
const EXHAUST_SPACING = 0.55; // meters
const EXHAUST_MAX_PER_CALL = 4;

export class ParticleSystem {
  constructor() {
    this.particles = [];
    this.exhaustColor = '#cbd5e1'; // set per stage
    this.lastExhaust = null; // previous nozzle position
    this.exhaustCarry = 0; // meters travelled since the last puff
  }

  clear() {
    this.particles.length = 0;
    this.lastExhaust = null;
    this.exhaustCarry = 0;
  }

  // shape: 'chip' (angular debris), 'puff' (soft smoke / dust) or 'glow' (additive light)
  spawn(p) {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push({
      x: p.x,
      y: p.y,
      vx: p.vx || 0,
      vy: p.vy || 0,
      size: p.size || 0.1,
      sizeEnd: p.sizeEnd ?? 0.02,
      life: p.life || 0.5,
      maxLife: p.life || 0.5,
      color: p.color || '#ffffff',
      alpha: p.alpha ?? 1,
      gravityScale: p.gravityScale ?? 1,
      drag: p.drag ?? 0.98,
      shape: p.shape || 'chip',
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 22,
    });
  }

  emitDirt(x, y, tx, ty, nx, ny, intensity, palette) {
    const count = Math.min(4, Math.ceil(intensity * 2.5));
    for (let i = 0; i < count; i++) {
      const speed = (2.5 + Math.random() * 5.2) * Math.min(1.5, intensity);
      const kickBack = -1 * (0.65 + Math.random() * 0.5);
      const kickUp = 0.45 + Math.random() * 0.7;
      this.spawn({
        x: x + (Math.random() - 0.5) * 0.25,
        y: y + Math.random() * 0.12,
        vx: (tx * kickBack + nx * kickUp) * speed + (Math.random() - 0.5) * 1.4,
        vy: (ty * kickBack + ny * kickUp) * speed + Math.random() * 1.6,
        size: 0.06 + Math.random() * 0.09,
        sizeEnd: 0.03,
        life: 0.35 + Math.random() * 0.38,
        color: Math.random() < 0.65 ? palette.dirtColor : palette.dirtAlt,
        alpha: 1,
        gravityScale: 0.85,
        drag: 0.97,
      });
    }
    // A soft haze hangs behind the clods
    if (Math.random() < 0.55) {
      const size = 0.13 + Math.random() * 0.1;
      this.spawn({
        x,
        y: y + 0.08,
        vx: (nx * 0.8 - tx * 1.6) * Math.min(1.5, intensity),
        vy: (ny * 0.8 - ty * 1.6) * Math.min(1.5, intensity) + 0.3,
        size,
        sizeEnd: size * 2.6,
        life: 0.4 + Math.random() * 0.3,
        color: palette.dirtColor,
        alpha: 0.34,
        gravityScale: 0.04,
        drag: 0.94,
        shape: 'puff',
      });
    }
  }

  // Dust sprayed sideways along the ground when a wheel touches down (strength 0..1)
  emitLandingDust(x, y, nx, ny, strength, palette) {
    const count = 4 + Math.round(strength * 10);
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const spd = (1.6 + Math.random() * 3.4) * (0.7 + strength);
      const lift = (0.4 + Math.random() * 1.6) * (0.6 + strength);
      const size = 0.14 + Math.random() * 0.12 + strength * 0.1;
      this.spawn({
        x: x + side * Math.random() * 0.3,
        y: y + 0.05,
        vx: ny * side * spd + nx * lift,
        vy: -nx * side * spd + ny * lift,
        size,
        sizeEnd: size * 2.3,
        life: 0.35 + Math.random() * 0.3 + strength * 0.2,
        color: Math.random() < 0.8 ? palette.dirtColor : palette.dirtAlt,
        alpha: 0.45 + strength * 0.2,
        gravityScale: 0.12,
        drag: 0.93,
        shape: 'puff',
      });
    }
  }

  // Called on a timer; fills in puffs along the path travelled since the previous call
  emitExhaust(x, y, vx, vy, throttle) {
    const last = this.lastExhaust;
    const dx = last ? x - last.x : 0;
    const dy = last ? y - last.y : 0;
    const dist = Math.hypot(dx, dy);
    this.lastExhaust = { x, y };

    if (dist < 0.12 || dist > 8) {
      // Standing still, or the engine was off for a while: one puff right here
      this.exhaustCarry = 0;
      this.spawnExhaustPuff(x, y, vx, vy, throttle);
      return;
    }

    let next = EXHAUST_SPACING - this.exhaustCarry;
    let emitted = 0;
    while (next <= dist && emitted < EXHAUST_MAX_PER_CALL) {
      const f = next / dist;
      this.spawnExhaustPuff(x - dx * (1 - f), y - dy * (1 - f), vx, vy, throttle);
      next += EXHAUST_SPACING * (0.75 + Math.random() * 0.5);
      emitted++;
    }
    this.exhaustCarry = emitted > 0
      ? Math.max(0, dist - (next - EXHAUST_SPACING)) % EXHAUST_SPACING
      : this.exhaustCarry + dist;
  }

  spawnExhaustPuff(x, y, vx, vy, throttle) {
    const size = (throttle > 0.2 ? 0.13 : 0.09) * (0.75 + Math.random() * 0.5);
    this.spawn({
      x: x + (Math.random() - 0.5) * 0.12,
      y: y + (Math.random() - 0.5) * 0.08,
      vx: vx + (Math.random() - 0.5) * 0.8,
      vy: vy + 0.5 + Math.random() * 0.7,
      size,
      sizeEnd: size * 3.2,
      life: 0.4 + Math.random() * 0.35,
      color: this.exhaustColor,
      alpha: throttle > 0.2 ? 0.42 : 0.26,
      gravityScale: -0.06,
      drag: 0.94,
      shape: 'puff',
    });
  }

  emitTurboFlame(x, y, dirX, dirY, carVx, carVy) {
    for (let i = 0; i < 3; i++) {
      const spread = (Math.random() - 0.5) * 0.45;
      const spd = 7 + Math.random() * 7;
      const fx = dirX * Math.cos(spread) - dirY * Math.sin(spread);
      const fy = dirX * Math.sin(spread) + dirY * Math.cos(spread);
      const r = Math.random();
      const color = r < 0.2 ? '#38bdf8' : r < 0.7 ? '#f59e0b' : '#fef08a';
      this.spawn({
        x: x + (Math.random() - 0.5) * 0.08,
        y: y + (Math.random() - 0.5) * 0.08,
        vx: carVx * 0.4 + fx * spd,
        vy: carVy * 0.4 + fy * spd,
        size: 0.1 + Math.random() * 0.09,
        sizeEnd: 0.02,
        life: 0.12 + Math.random() * 0.14,
        color,
        alpha: 0.85,
        gravityScale: 0,
        drag: 0.92,
        shape: 'glow',
      });
    }
  }

  emitCoinBurst(x, y) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 2.2 + Math.random() * 4.0;
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd + 1.2,
        size: 0.09 + Math.random() * 0.06,
        sizeEnd: 0.01,
        life: 0.32 + Math.random() * 0.25,
        color: i % 2 === 0 ? '#f7931a' : '#fef08a',
        alpha: 1,
        gravityScale: 0.35,
        drag: 0.95,
        shape: 'glow',
      });
    }
  }

  emitFuelBurst(x, y) {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.5;
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd + 1.5,
        size: 0.1 + Math.random() * 0.08,
        sizeEnd: 0.02,
        life: 0.4 + Math.random() * 0.3,
        color: i % 2 === 0 ? '#ef4444' : '#4ade80',
        alpha: 0.95,
        gravityScale: 0.3,
        drag: 0.95,
        shape: 'glow',
      });
    }
  }

  emitCrashBurst(x, y) {
    for (let i = 0; i < 28; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 3.0 + Math.random() * 9.0;
      const c = i % 3 === 0 ? '#f97316' : i % 3 === 1 ? '#fef08a' : '#94a3b8';
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd + 2.5,
        size: 0.1 + Math.random() * 0.12,
        sizeEnd: 0.02,
        life: 0.5 + Math.random() * 0.6,
        color: c,
        alpha: 1,
        gravityScale: 0.7,
        drag: 0.96,
        shape: i % 3 === 2 ? 'chip' : 'glow',
      });
    }
    for (let i = 0; i < 6; i++) {
      this.spawn({
        x: x + (Math.random() - 0.5) * 0.6,
        y: y + (Math.random() - 0.5) * 0.4,
        vx: (Math.random() - 0.5) * 2.4,
        vy: 0.6 + Math.random() * 1.4,
        size: 0.3 + Math.random() * 0.2,
        sizeEnd: 0.95,
        life: 0.9 + Math.random() * 0.6,
        color: '#64748b',
        alpha: 0.4,
        gravityScale: -0.03,
        drag: 0.95,
        shape: 'puff',
      });
    }
  }

  update(dt, gravity) {
    const dragPow = dt * 60;
    let write = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) continue;

      const d = Math.pow(p.drag, dragPow);
      p.vx *= d;
      p.vy = (p.vy - gravity * p.gravityScale * dt) * d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      this.particles[write++] = p;
    }
    this.particles.length = write;
  }
}
