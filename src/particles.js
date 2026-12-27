// Lightweight particle system for wheel dirt, exhaust puffs, turbo flames, pickups, and crash sparks

const MAX_PARTICLES = 360;

export class ParticleSystem {
  constructor() {
    this.particles = [];
  }

  clear() {
    this.particles.length = 0;
  }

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
      glow: Boolean(p.glow),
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
        size: 0.08 + Math.random() * 0.11,
        sizeEnd: 0.02,
        life: 0.35 + Math.random() * 0.38,
        color: Math.random() < 0.72 ? palette.dirtColor : palette.dirtAlt,
        alpha: 0.85,
        gravityScale: 0.85,
        drag: 0.97,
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
      const size = 0.1 + Math.random() * 0.1 + strength * 0.08;
      this.spawn({
        x: x + side * Math.random() * 0.3,
        y: y + 0.05,
        vx: ny * side * spd + nx * lift,
        vy: -nx * side * spd + ny * lift,
        size,
        sizeEnd: size * 2.1,
        life: 0.3 + Math.random() * 0.3 + strength * 0.15,
        color: Math.random() < 0.8 ? palette.dirtColor : palette.dirtAlt,
        alpha: 0.4 + strength * 0.2,
        gravityScale: 0.12,
        drag: 0.93,
      });
    }
  }

  emitExhaust(x, y, vx, vy, throttle) {
    const puffSize = throttle > 0.2 ? 0.14 : 0.09;
    this.spawn({
      x: x + (Math.random() - 0.5) * 0.06,
      y: y + (Math.random() - 0.5) * 0.06,
      vx: vx + (Math.random() - 0.5) * 0.8,
      vy: vy + 0.6 + Math.random() * 0.6,
      size: puffSize,
      sizeEnd: puffSize * 2.6,
      life: 0.35 + Math.random() * 0.25,
      color: '#cbd5e1',
      alpha: throttle > 0.2 ? 0.36 : 0.2,
      gravityScale: -0.06,
      drag: 0.94,
    });
  }

  emitTurboFlame(x, y, dirX, dirY, carVx, carVy) {
    for (let i = 0; i < 3; i++) {
      const spread = (Math.random() - 0.5) * 0.45;
      const spd = 7 + Math.random() * 7;
      const fx = dirX * Math.cos(spread) - dirY * Math.sin(spread);
      const fy = dirX * Math.sin(spread) + dirY * Math.cos(spread);
      const r = Math.random();
      const color = r < 0.3 ? '#38bdf8' : r < 0.7 ? '#f59e0b' : '#fef08a';
      this.spawn({
        x: x + (Math.random() - 0.5) * 0.08,
        y: y + (Math.random() - 0.5) * 0.08,
        vx: carVx * 0.4 + fx * spd,
        vy: carVy * 0.4 + fy * spd,
        size: 0.16 + Math.random() * 0.12,
        sizeEnd: 0.02,
        life: 0.12 + Math.random() * 0.12,
        color,
        alpha: 0.95,
        gravityScale: 0,
        drag: 0.92,
        glow: true,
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
        size: 0.11 + Math.random() * 0.07,
        sizeEnd: 0.01,
        life: 0.32 + Math.random() * 0.25,
        color: i % 2 === 0 ? '#f7931a' : '#fef08a',
        alpha: 1,
        gravityScale: 0.35,
        drag: 0.95,
        glow: true,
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
        size: 0.12 + Math.random() * 0.09,
        sizeEnd: 0.02,
        life: 0.4 + Math.random() * 0.3,
        color: i % 2 === 0 ? '#ef4444' : '#4ade80',
        alpha: 0.95,
        gravityScale: 0.3,
        drag: 0.95,
        glow: true,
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
        life: 0.4 + Math.random() * 0.45,
        color: c,
        alpha: 1,
        gravityScale: 0.7,
        drag: 0.96,
        glow: i % 3 !== 2,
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
      this.particles[write++] = p;
    }
    this.particles.length = write;
  }
}
