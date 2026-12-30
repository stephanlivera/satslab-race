// Fixed-timestep 2D hill-climb vehicle physics simulation
// Coordinate convention: +x right, +y UP, +angle counterclockwise (nose UP)

import { TrickTracker } from './tricks.js';
import { buildTuning } from './upgrades.js';
import { DEFAULT_RULES, distancePay, nextGateAfter } from './modes.js';

export const FIXED_DT = 1 / 120;
export const START_X = 0;

export const VEHICLE_SPEC = {
  mass: 1.0,
  inertia: 1.48,
  wheelRadius: 0.52,
  wheelInertia: 0.08,
  restLen: 0.86,
  minLen: 0.36,
  springK: 44.0,
  progK: 190.0,
  stopK: 280.0,
  dampComp: 6.2,
  dampReb: 8.2,
  wheels: [
    // Rear wheel (index 0)
    { id: 'rear', mx: -1.32, my: -0.06, driveShare: 0.56 },
    // Front wheel (index 1)
    { id: 'front', mx: 1.32, my: -0.06, driveShare: 0.44 },
  ],
  // Chassis collision bumpers & rollbar in local coordinates
  hullPoints: [
    { name: 'rearBumper', lx: -1.72, ly: 0.1, r: 0.2, isRoof: false },
    { name: 'frontBumper', lx: 1.76, ly: 0.08, r: 0.2, isRoof: false },
    // Roll cage top sits at 1.42, above the helmet top (1.30), so it takes the hit first
    { name: 'rearRoof', lx: -0.84, ly: 1.22, r: 0.2, isRoof: true },
    { name: 'frontRoof', lx: 0.4, ly: 1.22, r: 0.2, isRoof: true },
  ],
  driverHead: { lx: -0.22, ly: 1.06, r: 0.24 },
  exhaustLocal: { lx: -1.68, ly: 0.22 },
  turboLocal: { lx: -1.74, ly: 0.36 },
};

// Powered wheel speeds (rad/s). Gas torque fades out near tuning.maxWheelSpin (stock: ~28 m/s rim
// speed); the wheel itself may roll faster than that (turbo, downhill) up to the numerical limit,
// without braking the car.
const MAX_REVERSE_SPIN = -22.0;
const WHEEL_SPIN_LIMIT = 200.0; // ~104 m/s

const BOOST_DRAIN = 36.0; // per second

// Confirmation gates
const GATE_BOOST = 15;
const GATE_MAX_MULTIPLIER = 1.5;

// A jump pad fires once, then re-arms when the car is this far from its centre
const PAD_REARM_DIST = 8;

// A can this far behind the car has been missed; the HUD points back at it for a while
const FUEL_MISSED_DIST = 2.8;
const FUEL_BEHIND_TIME = 3;
const FUEL_BEHIND_RANGE = 40;

// Empty tank: the run ends once nearly stopped, or when no new ground is being covered
const EMPTY_STOP_SPEED = 0.9;
const EMPTY_STOP_TIME = 0.9;
const EMPTY_PROGRESS_DIST = 0.5;
const EMPTY_PROGRESS_TIME = 4.0;

// Landing feedback: ignore short hops and light touches
const LANDING_MIN_AIR_TIME = 0.15;
const LANDING_MIN_IMPACT = 2.5;

const SHAKE_DECAY = 3.8; // per second

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

// Wrap to [-PI, PI]
export function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// 0 (barely noticeable) .. 1 (14 m/s slam)
function landingStrength(impactSpeed) {
  return clamp((impactSpeed - LANDING_MIN_IMPACT) / 11.5, 0, 1);
}

export function localToWorld(x, y, angle, lx, ly) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: x + lx * c - ly * s,
    y: y + lx * s + ly * c,
  };
}

export class GameSimulation {
  // options: { tuning, rules } from a run config; the defaults are an endless run on a stock buggy
  constructor(stage, terrain, particles, callbacks = {}, { tuning, rules } = {}) {
    this.stage = stage;
    this.terrain = terrain;
    this.particles = particles;
    this.callbacks = callbacks;
    this.tuning = tuning || buildTuning();
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.flagX = 0; // best distance so far, marked with a flag (0: none)
    this.tricks = new TrickTracker(stage.gravity, {
      onFlip: (isBackflip, count) => {
        const prefix = count >= 3 ? `${count}x ` : count === 2 ? 'DOUBLE ' : '';
        const label = `${prefix}${isBackflip ? 'BACKFLIP' : 'FRONTFLIP'}!`;
        this.callbacks.onFlip?.(label, count, this.car.x, this.car.y + 2.2);
      },
      onBank: (result) => this.bankTrick(result),
    });
    this.reset();
  }

  reset() {
    const startH = this.terrain.getHeight(START_X);
    const spawnY = startH + VEHICLE_SPEC.wheelRadius + VEHICLE_SPEC.restLen - 0.16;

    this.car = {
      x: START_X,
      y: spawnY,
      vx: 0,
      vy: 0,
      angle: 0,
      omega: 0,
      rpm: 0.15,
      throttle: 0,
      brake: 0,
      turboActive: false,
      groundedWheels: 0,
      slip: 0, // largest tire slip speed (m/s) among grounded wheels
      headBobX: 0,
      headBobY: 0,
      headBobVx: 0,
      headBobVy: 0,
      wheels: VEHICLE_SPEC.wheels.map((spec) => ({
        ...spec,
        ext: VEHICLE_SPEC.restLen - 0.16,
        spin: 0, // rad/s forward
        rot: 0, // visual angle rad
        grounded: false,
        slip: 0,
        airTime: 0,
        normalForce: 0,
        contactX: START_X + spec.mx,
        contactY: startH,
        nx: 0,
        ny: 1,
      })),
    };

    // Snapshot for render interpolation
    this.prev = this.captureSnapshot();

    // Run metrics
    this.time = 0;
    this.distance = 0;
    this.maxDistance = 0;
    this.runTime = 0; // race clock: starts with the first control input
    this.clockRunning = false;
    this.fuelCapacity = 100;
    this.fuel = Math.min(this.fuelCapacity, this.rules.startFuel);
    this.boost = this.tuning.startBoost; // Start with partial boost ready to use
    this.coins = 0; // every coin picked up this run
    this.score = 0;

    // Sats: coins stay unconfirmed until the next gate
    this.confirmedSats = 0;
    this.unconfirmedSats = 0;
    this.lostSats = 0;
    this.nextGateX = nextGateAfter(0, this.rules);

    // Tricks count once they are banked
    this.tricks.reset();
    this.trickScore = 0;
    this.flips = 0;
    this.perfectLandings = 0;
    this.cleanLandings = 0; // CLEAN or better

    // Jump pads and missed fuel cans
    this.firedPad = null;
    this.missedFuelX = 0;
    this.missedFuelTimer = 0;

    // Crash trackers
    this.upsideDownTimer = 0;
    this.hullContactTimer = 0; // > 0 while the hull touched ground very recently
    this.roofContactTimer = 0;
    this.roofContactGrace = 0;
    this.resetEmptyTank();
    this.lowFuelWarned = false;
    this.coinComboCount = 0;
    this.coinComboTimer = 0;

    // Visual timers
    this.exhaustTimer = 0;
    this.dirtTimer = 0;
    this.turboTimer = 0;
    this.screenShake = 0;

    // End state
    this.crashed = false;
    this.outOfFuel = false;
    this.completed = false; // crossed the finish line
    this.finished = false;
    this.gameOverReason = '';
  }

  // Sats this run is worth right now, if it ended here
  get securedSats() {
    return this.confirmedSats + distancePay(this.maxDistance);
  }

  // Distance back to a can that was just driven past, or null
  get fuelBehind() {
    if (this.missedFuelTimer <= 0) return null;
    const d = this.car.x - this.missedFuelX;
    return d > 0 && d <= FUEL_BEHIND_RANGE ? d : null;
  }

  bankTrick(result) {
    const c = this.car;
    this.trickScore += result.points;
    this.flips += result.flips;
    if (result.grade === 'PERFECT') this.perfectLandings++;
    if (result.grade === 'PERFECT' || result.grade === 'CLEAN') this.cleanLandings++;
    this.boost = Math.min(100, this.boost + result.turbo);
    this.callbacks.onTrickBank?.(result, c.x, c.y + 2.2);
  }

  // Confirm every waiting sat. The chain multiplier pays extra at gates and the finish line.
  confirmSats(multiplier) {
    const amount = Math.round(this.unconfirmedSats * multiplier);
    this.confirmedSats += amount;
    this.unconfirmedSats = 0;
    return amount;
  }

  passGate() {
    const multiplier = Math.min(GATE_MAX_MULTIPLIER, this.tricks.chain);
    const gateX = this.nextGateX;
    const hadSats = this.unconfirmedSats > 0;
    const amount = this.confirmSats(multiplier);
    this.boost = Math.min(100, this.boost + GATE_BOOST);
    this.nextGateX = nextGateAfter(gateX, this.rules);
    this.callbacks.onGate?.(amount, hadSats ? multiplier : 1, this.car.x, this.car.y + 2.4);
  }

  crossFinishLine() {
    this.tricks.settle();
    this.confirmSats(Math.min(GATE_MAX_MULTIPLIER, this.tricks.chain));
    this.completed = true;
    this.finished = true;
    this.gameOverReason = 'Finished';
    this.car.turboActive = false;
    this.callbacks.onFinish?.();
  }

  // Launch along the ground normal, once per crossing
  updateJumpPad() {
    const c = this.car;
    if (this.firedPad) {
      const center = (this.firedPad.start + this.firedPad.end) / 2;
      if (Math.abs(c.x - center) > PAD_REARM_DIST) this.firedPad = null;
      return;
    }
    if (c.groundedWheels === 0) return;
    const zone = this.terrain.zones.at(c.x);
    if (!zone || zone.impulse <= 0) return;
    const n = this.terrain.getNormal(c.x);
    c.vx += n.x * zone.impulse;
    c.vy += n.y * zone.impulse;
    this.firedPad = zone;
    this.callbacks.onJumpPad?.();
  }

  resetEmptyTank() {
    this.tankEmpty = false;
    this.emptyStillTimer = 0;
    this.emptyNoProgressTimer = 0;
    this.emptyBestX = 0;
  }

  // Coast on an empty tank until the car has (nearly) stopped or stops gaining ground
  updateEmptyTank(dt) {
    const c = this.car;
    if (!this.tankEmpty) {
      this.tankEmpty = true;
      this.emptyBestX = c.x;
      this.callbacks.onFuelEmpty?.(c.x, c.y + 2.0);
    }

    const touching = c.groundedWheels > 0 || this.hullContactTimer > 0;
    const still = touching && Math.hypot(c.vx, c.vy) < EMPTY_STOP_SPEED;
    this.emptyStillTimer = still ? this.emptyStillTimer + dt : 0;

    if (c.x > this.emptyBestX + EMPTY_PROGRESS_DIST) {
      this.emptyBestX = c.x;
      this.emptyNoProgressTimer = 0;
    } else {
      this.emptyNoProgressTimer += dt;
    }

    if (
      this.emptyStillTimer > EMPTY_STOP_TIME ||
      this.emptyNoProgressTimer > EMPTY_PROGRESS_TIME
    ) {
      this.triggerGameOver('Out of Fuel', false);
    }
  }

  // Also called by the render loop on the game-over screen, where step() no longer runs
  decayShake(dt) {
    if (this.screenShake > 0) {
      this.screenShake = Math.max(0, this.screenShake - dt * SHAKE_DECAY);
    }
  }

  captureSnapshot() {
    const c = this.car;
    return {
      x: c.x,
      y: c.y,
      angle: c.angle,
      headBobX: c.headBobX,
      headBobY: c.headBobY,
      wheels: c.wheels.map((w) => ({
        ext: w.ext,
        rot: w.rot,
      })),
    };
  }

  getInterpolatedCar(alpha) {
    const t = clamp(alpha, 0, 1);
    const p = this.prev;
    const c = this.car;
    return {
      x: p.x + (c.x - p.x) * t,
      y: p.y + (c.y - p.y) * t,
      angle: p.angle + (c.angle - p.angle) * t,
      headBobX: p.headBobX + (c.headBobX - p.headBobX) * t,
      headBobY: p.headBobY + (c.headBobY - p.headBobY) * t,
      turboActive: c.turboActive,
      rpm: c.rpm,
      wheels: c.wheels.map((w, i) => ({
        mx: w.mx,
        my: w.my,
        ext: p.wheels[i].ext + (w.ext - p.wheels[i].ext) * t,
        rot: p.wheels[i].rot + (w.rot - p.wheels[i].rot) * t,
        spin: w.spin, // rad/s, for the renderer's wheel motion blur
        grounded: w.grounded,
      })),
    };
  }

  step(dt, input) {
    this.prev = this.captureSnapshot();
    this.time += dt;

    this.decayShake(dt);
    this.hullContactTimer = Math.max(0, this.hullContactTimer - dt);

    if (this.coinComboTimer > 0) {
      this.coinComboTimer -= dt;
      if (this.coinComboTimer <= 0) this.coinComboCount = 0;
    }

    const c = this.car;
    const stage = this.stage;

    // Ensure terrain exists well ahead and cull behind
    this.terrain.ensureGenerated(c.x + 220);
    this.terrain.cullBehind(c.x - 110);

    const hasFuel = this.fuel > 0;
    const gas = !this.finished && hasFuel && input.gas ? 1 : 0;
    const brake = !this.finished && input.brake ? 1 : 0; // brakes work without fuel
    const turboWanted = !this.finished && hasFuel && input.turbo && this.boost > 0.5;

    c.throttle = gas;
    c.brake = brake;
    c.turboActive = turboWanted;

    if (!this.finished) {
      if (input.gas || input.brake || input.turbo) this.clockRunning = true;
      if (this.clockRunning) this.runTime += dt;
      if (this.missedFuelTimer > 0) this.missedFuelTimer -= dt;
    }

    // Fuel & boost consumption
    if (!this.finished) {
      if (hasFuel) {
        let fuelDrain = 1.35; // idle engine consumption
        if (gas) fuelDrain += 2.35;
        else if (brake) fuelDrain += 1.45;
        if (turboWanted) {
          fuelDrain += 2.55;
          this.boost = Math.max(0, this.boost - BOOST_DRAIN * this.tuning.boostDrain * dt);
        }
        this.fuel = Math.max(0, this.fuel - fuelDrain * this.tuning.fuelDrain * dt);

        if (this.fuel < 25 && !this.lowFuelWarned) {
          this.lowFuelWarned = true;
          this.callbacks.onPopup?.('LOW FUEL!', c.x, c.y + 2.0, '#ef4444');
        } else if (this.fuel >= 35) {
          this.lowFuelWarned = false;
        }
      } else {
        this.updateEmptyTank(dt);
      }
    }

    // Accumulated forces & torque on chassis
    let fx = 0;
    let fy = -VEHICLE_SPEC.mass * stage.gravity;
    let torque = 0;

    // Aerodynamic drag
    const speedSq = c.vx * c.vx + c.vy * c.vy;
    const speed = Math.sqrt(speedSq);
    if (speed > 0.01) {
      const dragMag = stage.drag * speedSq;
      fx -= (c.vx / speed) * dragMag;
      fy -= (c.vy / speed) * dragMag;
    }

    // Turbo thruster force along chassis forward direction
    const cosA = Math.cos(c.angle);
    const sinA = Math.sin(c.angle);

    // Nose-up pitch relative to the ground slope, wrapped so the guards survive full flips
    const groundN = this.terrain.getNormal(c.x);
    const relPitch = wrapAngle(c.angle - Math.atan2(-groundN.x, groundN.y));

    if (turboWanted) {
      const turboThrust = 21.5;
      fx += cosA * turboThrust;
      fy += sinA * turboThrust;
      // Subtle wheelie boost pitch on ground, tapered if nose is already high
      if (c.groundedWheels > 0) {
        const noseGuard = clamp(1 - Math.max(0, relPitch - 0.25) / 0.5, 0, 1);
        torque += 1.1 * noseGuard;
      }
    }

    // Local chassis down vector (suspension extension direction)
    const downX = sinA;
    const downY = -cosA;

    // Engine drive torque calculation
    const avgSpin = (c.wheels[0].spin + c.wheels[1].spin) * 0.5;
    const forwardSpeedAlongBody = c.vx * cosA + c.vy * sinA;

    const { maxWheelSpin } = this.tuning;
    const stageGrip = stage.grip * this.tuning.grip;
    let groundedCount = 0;
    let maxSlip = 0;
    let landingImpact = 0;

    for (let i = 0; i < c.wheels.length; i++) {
      const w = c.wheels[i];
      // Strut mount in world space
      const mountX = c.x + w.mx * cosA - w.my * sinA;
      const mountY = c.y + w.mx * sinA + w.my * cosA;

      // Wheel hub at full droop (restLen)
      const maxHubX = mountX + downX * VEHICLE_SPEC.restLen;
      const maxHubY = mountY + downY * VEHICLE_SPEC.restLen;

      const hit = this.terrain.queryCircleContact(maxHubX, maxHubY, VEHICLE_SPEC.wheelRadius);

      if (hit.hit) {
        // Compute suspension compression along strut
        const upDotN = -downX * hit.nx - downY * hit.ny;
        // Only engage normal suspension if wheel is reasonably facing the terrain
        if (upDotN > 0.12) {
          w.grounded = true;
          groundedCount++;

          const cosStrut = Math.max(0.35, upDotN);
          const comp = hit.penetration / cosStrut;
          const maxTravel = VEHICLE_SPEC.restLen - VEHICLE_SPEC.minLen;
          const targetExt = clamp(VEHICLE_SPEC.restLen - comp, VEHICLE_SPEC.minLen, VEHICLE_SPEC.restLen);
          w.ext = targetExt;

          w.contactX = hit.cx;
          w.contactY = hit.cy;
          w.nx = hit.nx;
          w.ny = hit.ny;

          // Contact velocity
          const rcx = hit.cx - c.x;
          const rcy = hit.cy - c.y;
          const vcx = c.vx - c.omega * rcy;
          const vcy = c.vy + c.omega * rcx;

          let vn = vcx * hit.nx + vcy * hit.ny;

          // Touchdown feedback (dust now, one thud + shake per step below)
          if (w.airTime > LANDING_MIN_AIR_TIME && -vn > LANDING_MIN_IMPACT) {
            landingImpact = Math.max(landingImpact, -vn);
            this.particles.emitLandingDust(
              hit.cx,
              hit.cy,
              hit.nx,
              hit.ny,
              landingStrength(-vn),
              stage.palette
            );
          }
          w.airTime = 0;

          const rmx = mountX - c.x;
          const rmy = mountY - c.y;

          // Hard bottom-out: project the chassis out of the ground and absorb part of the closing
          // speed. Done before the damper so the two together can't reverse the velocity.
          const overTravel = comp - maxTravel;
          if (overTravel > 0.04) {
            const push = Math.min(0.3, (overTravel - 0.04) * cosStrut * 0.45);
            c.x += hit.nx * push;
            c.y += hit.ny * push;
            if (vn < 0) {
              c.vx -= hit.nx * vn * 0.35;
              c.vy -= hit.ny * vn * 0.35;
              vn *= 0.65;
            }
          }

          // Progressive spring + bump stop + asymmetric progressive damper. The compression used
          // for force is capped so a deep bottom-out can't store trampoline energy.
          const loadComp = Math.min(comp, maxTravel + 0.3);
          const excess = Math.max(0, loadComp - maxTravel);
          const progComp = Math.max(0, loadComp - 0.26);
          const fSpring =
            VEHICLE_SPEC.springK * loadComp +
            VEHICLE_SPEC.progK * progComp * progComp +
            VEHICLE_SPEC.stopK * excess;
          let dampCoeff;
          if (vn < 0) {
            dampCoeff = VEHICLE_SPEC.dampComp + progComp * 22.0 + (excess > 0 ? 14.0 : 0);
            dampCoeff = Math.min(dampCoeff, 0.4 / dt); // at most 40% of closing speed per step
          } else {
            dampCoeff = VEHICLE_SPEC.dampReb + progComp * 16.0;
          }
          const fn = Math.max(0, fSpring - dampCoeff * vn);
          w.normalForce = fn;

          // Apply normal suspension force at strut mount for stable, authentic chassis pitch
          const fnx = hit.nx * fn;
          const fny = hit.ny * fn;
          fx += fnx;
          fy += fny;
          torque += rmx * fny - rmy * fnx;

          // Ground tangent pointing forward (+x side)
          const tx = hit.ny;
          const ty = -hit.nx;
          const vt = vcx * tx + vcy * ty;

          // Compute wheel drive / brake torque
          let wheelTorque = 0;
          let brakeLock = 0; // direction of travel while braking: spin may not cross zero
          if (gas > 0) {
            // Punchy low-end torque with smooth top-end taper
            const speedRatio = clamp(w.spin / maxWheelSpin, 0, 1.15);
            const curve = Math.max(0.12, 1.18 - 0.92 * speedRatio * speedRatio);
            const baseDrive = 13.8 * w.driveShare * 2.0; // scaled so 2 wheels sum cleanly
            wheelTorque = baseDrive * curve * (turboWanted ? 1.28 : 1.0);
          } else if (brake > 0) {
            if (vt > 1.2) {
              // Strong braking
              wheelTorque = -16.5;
              brakeLock = 1;
            } else if (!hasFuel) {
              // Empty tank: no reverse gear, just hold the wheels
              brakeLock = vt >= 0 ? 1 : -1;
              wheelTorque = -16.5 * brakeLock;
            } else {
              // Reverse gear
              const revRatio = clamp(w.spin / MAX_REVERSE_SPIN, 0, 1.1);
              const curve = Math.max(0.15, 1.0 - 0.85 * revRatio);
              wheelTorque = -9.6 * w.driveShare * 2.0 * curve;
            }
          } else {
            // Subtle engine braking / rolling resistance; freewheel on turbo or an empty tank
            wheelTorque = -w.spin * (turboWanted || !hasFuel ? 0.05 : 0.18);
          }

          // Tire traction model with friction limit (Coulomb clamp)
          const vRim = w.spin * VEHICLE_SPEC.wheelRadius;
          const vSlip = vRim - vt;
          const slipStiffness = 5.4;
          const zone = this.terrain.zones.at(hit.cx);
          const maxTraction = (zone ? stageGrip * zone.grip : stageGrip) * fn;
          if (zone && zone.drag > 0 && !turboWanted) {
            // Soft sand holds the car back through each wheel; turbo powers over it
            const hold = -zone.drag * 0.5 * VEHICLE_SPEC.mass * vt;
            fx += tx * hold;
            fy += ty * hold;
          }
          const rawFt = slipStiffness * vSlip;
          const ft = clamp(rawFt, -maxTraction, maxTraction);

          w.slip = Math.abs(vSlip);
          if (w.slip > maxSlip) maxSlip = w.slip;

          // Apply traction force at tire contact patch (gives natural wheelie / dive pitch)
          const ftx = tx * ft;
          const fty = ty * ft;
          fx += ftx;
          fy += fty;
          // Moderate traction pitch transfer so hills feel tactile without uncontrollable back-flips
          let tractionPitch = (rcx * fty - rcy * ftx) * 0.42;
          // Taper nose-up traction pitch if car is already pitched high while grounded
          if (tractionPitch > 0 && relPitch > 0.32) {
            const pitchGuard = clamp(1 - (relPitch - 0.32) / 0.65, 0.15, 1);
            tractionPitch *= pitchGuard;
          }
          torque += tractionPitch;

          // Integrate wheel angular spin from drive torque minus ground traction reaction
          const netWheelTorque = wheelTorque - ft * VEHICLE_SPEC.wheelRadius;
          w.spin += (netWheelTorque / VEHICLE_SPEC.wheelInertia) * dt;
          // Brakes can stop a wheel but never drive it the other way
          if (brakeLock !== 0 && w.spin * brakeLock < 0) w.spin = 0;
          w.spin = clamp(w.spin, MAX_REVERSE_SPIN * 1.15, WHEEL_SPIN_LIMIT);
        } else {
          w.grounded = false;
          w.normalForce = 0;
          w.slip = 0;
        }
      } else {
        w.grounded = false;
        w.normalForce = 0;
        w.slip = 0;
      }

      // If airborne, wheel smoothly droops toward restLen and spins freely with throttle
      if (!w.grounded) {
        w.airTime += dt;
        w.ext += (VEHICLE_SPEC.restLen - w.ext) * Math.min(1, dt * 14);
        if (gas > 0) {
          // Rev up to the engine limit, or to road speed when flying faster than that (turbo)
          const revLimit = Math.max(
            maxWheelSpin * 1.25,
            forwardSpeedAlongBody / VEHICLE_SPEC.wheelRadius
          );
          if (w.spin < revLimit) {
            const revRate = (2.7 * w.driveShare * 2.0) / VEHICLE_SPEC.wheelInertia; // ~30-38 rad/s²
            w.spin = Math.min(revLimit, w.spin + revRate * dt);
          }
        } else if (brake > 0) {
          const slowed = w.spin - (2.4 / VEHICLE_SPEC.wheelInertia) * dt; // 30 rad/s²
          // Stop at zero while travelling forward so the landing doesn't lurch into reverse
          const canReverse = hasFuel && c.vx < 1.2;
          w.spin = canReverse ? slowed : Math.max(Math.min(w.spin, 0), slowed);
        } else {
          w.spin *= Math.pow(0.995, dt * 60);
        }
        w.spin = clamp(w.spin, MAX_REVERSE_SPIN * 1.2, WHEEL_SPIN_LIMIT);
      }

      w.rot += w.spin * dt;
    }

    c.groundedWheels = groundedCount;
    c.slip = maxSlip;

    if (landingImpact > 0) {
      const strength = landingStrength(landingImpact);
      this.screenShake = Math.max(this.screenShake, strength * 0.55);
      this.callbacks.onLanding?.(strength);
    }

    // Responsive, controllable pitch control:
    // - Airborne: moderate, predictable rotation (~0.45-0.55 turns/s max under input,
    //   so a full flip needs ~1.6-2.0s of held input + big airtime),
    //   with crisp nose-down / counter-rotation response to line up landings.
    // - 1 wheel grounded: gentle wheelie hold with nose-up guard, strong nose-down recovery.
    // - 2 wheels grounded: subtle throttle/brake weight transfer with composed damping.
    // Air control keeps working on an empty tank; on the ground, gas then does nothing.
    if (!this.finished) {
      const gasPitch = input.gas && (hasFuel || groundedCount === 0) ? 1 : 0;
      const pitchInput = gasPitch - (input.brake ? 1 : 0);
      if (groundedCount === 0) {
        if (pitchInput !== 0) {
          const opposing = pitchInput * c.omega < 0;
          if (opposing) {
            // Crisp counter-torque when reversing spin (e.g. A/Left to arrest a backflip)
            torque += pitchInput * 10.5 - c.omega * 2.6;
          } else {
            // Smooth ramp up to controllable max air spin (~3.35 rad/s ≈ 0.53 turns/s)
            const targetRate = 3.55;
            const speedInDir = c.omega * pitchInput;
            const headroom = clamp(1 - speedInDir / targetRate, 0, 1);
            // Gentle start on short hops, steady controllable rate on big jumps
            torque += pitchInput * (7.4 * headroom + 1.3) - c.omega * 0.5;
          }
        } else {
          // Smooth angular stabilization when neutral so landings can be lined up cleanly
          torque -= c.omega * 3.0;
        }
      } else if (groundedCount === 1) {
        if (pitchInput > 0) {
          // Gentle wheelie assist that tapers off past ~25 deg so crests & slopes don't flip you
          const wheelieGuard = clamp(1 - Math.max(0, relPitch - 0.25) / 0.55, 0, 1);
          torque += 1.5 * wheelieGuard;
        } else if (pitchInput < 0) {
          // Strong nose-down recovery when tapping brake/left
          torque -= 4.6;
        }
        torque -= c.omega * 2.4;
      } else {
        // Subtle weight-transfer feel on 2 wheels
        const noseGuard = pitchInput > 0 ? clamp(1 - Math.max(0, relPitch - 0.35) / 0.5, 0, 1) : 1;
        torque += pitchInput * 0.65 * noseGuard;
        torque -= c.omega * 2.0;
      }
    } else {
      torque -= c.omega * 1.2;
    }

    // Semi-implicit Euler integration for chassis
    c.vx += (fx / VEHICLE_SPEC.mass) * dt;
    c.vy += (fy / VEHICLE_SPEC.mass) * dt;
    if (!this.finished) this.updateJumpPad();
    c.omega += (torque / VEHICLE_SPEC.inertia) * dt;

    // Clamp angular speed to a controllable hill-climb range (~0.64 turns/s max)
    c.omega = clamp(c.omega, -4.0, 4.0);

    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.angle += c.omega * dt;

    // Prevent escaping backward past the starting hill
    if (c.x < -16) {
      c.x = -16;
      if (c.vx < 0) c.vx = -c.vx * 0.3;
    }

    // Chassis hull collisions (bumpers & rollbar) + rollover check
    let roofHitWhileInverted = false;
    let roofImpact = 0;
    const postCos = Math.cos(c.angle);
    const postSin = Math.sin(c.angle);
    const isInverted = postCos < -0.22; // tilted past ~103 degrees

    for (let i = 0; i < VEHICLE_SPEC.hullPoints.length; i++) {
      const hp = VEHICLE_SPEC.hullPoints[i];
      const wx = c.x + hp.lx * postCos - hp.ly * postSin;
      const wy = c.y + hp.lx * postSin + hp.ly * postCos;
      const hit = this.terrain.queryCircleContact(wx, wy, hp.r);

      if (hit.hit) {
        this.hullContactTimer = 0.15;

        // Positional push-out
        c.x += hit.nx * hit.penetration;
        c.y += hit.ny * hit.penetration;

        const rx = hit.cx - c.x;
        const ry = hit.cy - c.y;
        const vpx = c.vx - c.omega * ry;
        const vpy = c.vy + c.omega * rx;
        const vn = vpx * hit.nx + vpy * hit.ny;

        if (hp.isRoof && isInverted) {
          roofHitWhileInverted = true;
          roofImpact = Math.max(roofImpact, -vn);
        }

        if (vn < 0) {
          const rCrossN = rx * hit.ny - ry * hit.nx;
          const denom =
            1 / VEHICLE_SPEC.mass + (rCrossN * rCrossN) / VEHICLE_SPEC.inertia;
          const restitution = 0.22;
          const j = (-(1 + restitution) * vn) / denom;

          c.vx += (j * hit.nx) / VEHICLE_SPEC.mass;
          c.vy += (j * hit.ny) / VEHICLE_SPEC.mass;
          c.omega += (rCrossN * j) / VEHICLE_SPEC.inertia;

          // Friction along tangent
          const tx = hit.ny;
          const ty = -hit.nx;
          const vt = vpx * tx + vpy * ty;
          const jt = clamp(-vt * 0.35, -j * 0.45, j * 0.45);
          c.vx += (jt * tx) / VEHICLE_SPEC.mass;
          c.vy += (jt * ty) / VEHICLE_SPEC.mass;

          if (-vn > 3.5) {
            this.screenShake = Math.max(this.screenShake, Math.min(0.6, -vn * 0.05));
          }
        }
      }
    }

    // Driver head collision & rollover crash detection
    if (!this.finished) {
      const dh = VEHICLE_SPEC.driverHead;
      const hx = c.x + dh.lx * postCos - dh.ly * postSin;
      const hy = c.y + dh.lx * postSin + dh.ly * postCos;
      const headHit = this.terrain.queryCircleContact(hx, hy, dh.r);

      const headContact = headHit.hit && headHit.penetration > 0.025;
      let headImpact = 0;
      if (headContact) {
        const hvx = c.vx - c.omega * (hy - c.y);
        const hvy = c.vy + c.omega * (hx - c.x);
        headImpact = -(hvx * headHit.nx + hvy * headHit.ny);
      }

      // Light scrapes are survivable; the timer bridges the tiny bounces between contacts
      if (headContact || roofHitWhileInverted) {
        this.roofContactGrace = 0.12;
      } else {
        this.roofContactGrace = Math.max(0, this.roofContactGrace - dt);
      }
      this.roofContactTimer = this.roofContactGrace > 0 ? this.roofContactTimer + dt : 0;
      const { crashImpactSpeed, crashContactTime } = this.tuning;
      const heldTooLong = this.roofContactTimer > crashContactTime;

      const touchingGround = groundedCount > 0 || this.hullContactTimer > 0;

      if (headContact && (headImpact > crashImpactSpeed || heldTooLong)) {
        this.particles.emitCrashBurst(hx, hy);
        this.screenShake = 1.0;
        this.triggerGameOver('Driver Head Impact', true);
      } else if (roofHitWhileInverted && (roofImpact > crashImpactSpeed || heldTooLong)) {
        this.particles.emitCrashBurst(hx, hy);
        this.screenShake = 0.9;
        this.triggerGameOver('Rolled Over', true);
      } else if (touchingGround && postCos < -0.38 && Math.hypot(c.vx, c.vy) < 1.8) {
        this.upsideDownTimer += dt;
        if (this.upsideDownTimer > 0.38) {
          this.particles.emitCrashBurst(hx, hy);
          this.screenShake = 0.85;
          this.triggerGameOver('Rolled Over', true);
        }
      } else {
        this.upsideDownTimer = 0;
      }
    }

    // Driver helmet spring bobbing for visual feedback
    const targetBobX = clamp(-forwardSpeedAlongBody * 0.004 - (turboWanted ? 0.09 : 0), -0.14, 0.12);
    const targetBobY = clamp(-c.vy * 0.006, -0.1, 0.1);
    c.headBobVx += ((targetBobX - c.headBobX) * 85 - c.headBobVx * 9) * dt;
    c.headBobVy += ((targetBobY - c.headBobY) * 85 - c.headBobVy * 9) * dt;
    c.headBobX = clamp(c.headBobX + c.headBobVx * dt, -0.16, 0.16);
    c.headBobY = clamp(c.headBobY + c.headBobVy * dt, -0.14, 0.14);

    // Tricks: pending until landed (a crash above has already set `finished`)
    if (!this.finished) {
      const rearOnly = groundedCount === 1 && c.wheels[0].grounded;
      this.tricks.update(dt, groundedCount, rearOnly, relPitch, c.omega, this.hullContactTimer > 0);
    }

    // Pickup collection (fuel canisters & Sats coins)
    if (!this.finished) {
      const pickups = this.terrain.pickups;
      const collectRadius = 1.65;
      for (let i = 0; i < pickups.length; i++) {
        const p = pickups[i];
        if (p.collected) continue;
        const dx = p.x - c.x;
        if (p.type === 'fuel' && !p.passed && dx < -FUEL_MISSED_DIST) {
          p.passed = true;
          this.missedFuelX = p.x;
          this.missedFuelTimer = FUEL_BEHIND_TIME;
        }
        if (dx < -3.5 || dx > 3.5) continue;
        let dy = p.y - c.y;
        // Low gravity: a can may also be grabbed from a little higher up (see the renderer's beam)
        if (p.type === 'fuel' && dy < 0) dy = Math.min(0, dy + stage.fuelReachUp);
        const hitDist = collectRadius + p.radius;
        if (dx * dx + dy * dy <= hitDist * hitDist) {
          p.collected = true;
          if (p.type === 'fuel') {
            this.fuel = this.fuelCapacity;
            this.missedFuelTimer = 0;
            this.boost = Math.min(100, this.boost + 18);
            this.resetEmptyTank();
            this.lowFuelWarned = false;
            this.particles.emitFuelBurst(p.x, p.y);
            this.callbacks.onFuelPickup?.(p.x, p.y + 1.0);
          } else if (p.type === 'coin') {
            this.coins++;
            this.unconfirmedSats++;
            this.boost = Math.min(100, this.boost + 4.5);
            this.coinComboCount = Math.min(10, this.coinComboCount + 1);
            this.coinComboTimer = 0.85;
            this.particles.emitCoinBurst(p.x, p.y);
            this.callbacks.onCoinPickup?.(p.x, p.y + 0.8, this.coinComboCount);
          }
        }
      }
    }

    // Update engine RPM (0..1) for audio & HUD
    const wheelRpm = clamp(Math.abs(avgSpin) / maxWheelSpin, 0, 1);
    const targetRpm = !hasFuel || this.finished
      ? 0
      : clamp(
          0.14 + wheelRpm * 0.62 + (gas ? 0.24 : 0) + (turboWanted ? 0.2 : 0) + Math.min(0.15, maxSlip * 0.02),
          0.1,
          1.0
        );
    c.rpm += (targetRpm - c.rpm) * Math.min(1, dt * 11);

    // Emit particles (dirt, exhaust, turbo flame)
    this.emitParticles(dt, postCos, postSin, turboWanted, hasFuel);

    // Update distance & total score
    this.distance = Math.max(0, c.x - START_X);
    if (!this.finished) {
      const { length, halveTankAt } = this.rules;
      this.maxDistance = Math.max(this.maxDistance, this.distance);
      if (this.maxDistance >= this.nextGateX) this.passGate();
      if (halveTankAt !== null && this.fuelCapacity > 50 && this.maxDistance >= halveTankAt) {
        this.fuelCapacity = 50;
        this.fuel = Math.min(this.fuel, this.fuelCapacity);
        this.callbacks.onPopup?.('THE HALVING! TANK CUT TO 50%', c.x, c.y + 2.8, '#fde047');
      }
      if (length !== null && this.maxDistance >= length) {
        this.maxDistance = length;
        this.crossFinishLine();
      }
    }
    this.score = Math.floor(this.maxDistance) * 10 + this.coins * 25 + this.trickScore;

    // Update active particles
    this.particles.update(dt, stage.gravity);
  }

  emitParticles(dt, cosA, sinA, turboWanted, hasFuel) {
    const c = this.car;

    // Wheel dirt / sand / regolith kick-up
    this.dirtTimer -= dt;
    if (this.dirtTimer <= 0) {
      let emitted = false;
      for (let i = 0; i < c.wheels.length; i++) {
        const w = c.wheels[i];
        if (!w.grounded) continue;
        const speedMag = Math.abs(w.spin * VEHICLE_SPEC.wheelRadius);
        const kickIntensity = w.slip * 0.35 + (speedMag > 4 ? (speedMag - 4) * 0.045 : 0);
        if (kickIntensity > 0.22) {
          const dir = w.spin >= 0 ? 1 : -1;
          const tx = w.ny * dir;
          const ty = -w.nx * dir;
          this.particles.emitDirt(
            w.contactX,
            w.contactY,
            tx,
            ty,
            w.nx,
            w.ny,
            kickIntensity,
            this.stage.palette
          );
          emitted = true;
        }
      }
      this.dirtTimer = emitted ? 0.032 : 0.05;
    }

    // Engine exhaust puffs
    if (hasFuel && !this.finished) {
      this.exhaustTimer -= dt;
      if (this.exhaustTimer <= 0) {
        const ex = localToWorld(
          c.x,
          c.y,
          c.angle,
          VEHICLE_SPEC.exhaustLocal.lx,
          VEHICLE_SPEC.exhaustLocal.ly
        );
        this.particles.emitExhaust(
          ex.x,
          ex.y,
          c.vx * 0.3 - cosA * 2.2,
          c.vy * 0.3 - sinA * 2.2,
          c.throttle
        );
        this.exhaustTimer = c.throttle > 0 ? 0.055 : 0.14;
      }
    }

    // Turbo flames
    if (turboWanted) {
      this.turboTimer -= dt;
      if (this.turboTimer <= 0) {
        const tx = localToWorld(
          c.x,
          c.y,
          c.angle,
          VEHICLE_SPEC.turboLocal.lx,
          VEHICLE_SPEC.turboLocal.ly
        );
        this.particles.emitTurboFlame(tx.x, tx.y, -cosA, -sinA, c.vx, c.vy);
        this.turboTimer = 0.018;
      }
    }
  }

  triggerGameOver(reason, isCrash) {
    if (this.finished) return;
    if (isCrash) {
      // Pending tricks and unconfirmed sats go down with the car
      this.tricks.reset();
      this.lostSats = this.unconfirmedSats;
      this.unconfirmedSats = 0;
    } else {
      this.tricks.settle();
      this.confirmSats(1);
    }
    this.finished = true;
    this.crashed = isCrash;
    this.outOfFuel = !isCrash;
    this.gameOverReason = reason;
    this.car.turboActive = false;
    this.callbacks.onGameOver?.(reason, isCrash);
  }
}
