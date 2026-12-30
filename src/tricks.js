// Landing-banked tricks: flips, big air and wheelies stay pending until the car has survived the
// landing for a moment. Clean landings multiply the payout and keep a chain going.

const DEG = Math.PI / 180;

const FLIP_ANGLE = Math.PI * 1.82; // ~328 deg feels snappy and fair
const FLIP_POINTS = 250;
const BIG_AIR_MIN = 0.6; // seconds of air, scaled by gravity so every stage pays alike
const BIG_AIR_POINTS = 200;
const AIR_REFERENCE_GRAVITY = 18;
const WHEELIE_MIN_PITCH = 0.2; // rad, relative to the slope
const WHEELIE_MIN_TIME = 0.7;
const WHEELIE_POINTS = 60; // per second

export const BANK_DELAY = 0.25; // seconds of continuous ground contact
const TOUCH_AND_GO = 0.09; // contact shorter than this doesn't end a jump
const HOP_TIME = 0.15; // a bounce shorter than this keeps the original landing's grade

const PERFECT_PITCH = 12 * DEG;
const PERFECT_SETTLE = 0.2; // seconds until both wheels are down
const CLEAN_PITCH = 25 * DEG;

const CHAIN_STEP = 0.25;
const CHAIN_MAX = 3;
const CHAIN_TIME = 6; // seconds without a bank
const FLIP_TURBO = 25;

const GRADES = {
  PERFECT: { name: 'PERFECT', multiplier: 2, turbo: 20 },
  CLEAN: { name: 'CLEAN', multiplier: 1.5, turbo: 8 },
  SKETCHY: { name: 'SKETCHY', multiplier: 1, turbo: 0 },
};

export class TrickTracker {
  // onFlip(isBackflip, countInJump) fires in mid-air; onBank(result) once points are safe
  constructor(gravity, { onFlip = null, onBank = null } = {}) {
    this.airScale = gravity / AIR_REFERENCE_GRAVITY;
    this.onFlip = onFlip;
    this.onBank = onBank;
    this.reset();
  }

  reset() {
    this.chain = 1;
    this.chainTimer = 0;
    this.clearPending();
  }

  clearPending() {
    // Current jump
    this.jumping = false;
    this.airTime = 0;
    this.airAngle = 0;
    this.flipsInJump = 0;
    // Waiting to be banked
    this.flipPoints = 0;
    this.flipCount = 0;
    this.lastFlipBack = true;
    this.airPoints = 0;
    this.wheelieTime = 0;
    this.wheeliePoints = 0;
    this.wheelieRest = 0; // ground time since the wheelie ended
    // Landing
    this.contactTime = 0;
    this.gapTime = 0;
    this.touchPitch = 0;
    this.settleTime = Infinity;
    this.hasTouch = false;
  }

  scaledAir() {
    return this.airTime * this.airScale;
  }

  currentAirPoints() {
    const scaled = this.scaledAir();
    return scaled >= BIG_AIR_MIN ? BIG_AIR_POINTS * scaled : 0;
  }

  get pendingPoints() {
    const wheelie = this.wheelieTime > WHEELIE_MIN_TIME ? this.wheelieTime * WHEELIE_POINTS : 0;
    return Math.round(
      this.flipPoints + this.airPoints + this.currentAirPoints() + this.wheeliePoints + wheelie
    );
  }

  get pendingLabel() {
    const parts = [];
    if (this.flipCount > 0) {
      const name = this.lastFlipBack ? 'BACKFLIP' : 'FRONTFLIP';
      parts.push(this.flipCount > 1 ? `${this.flipCount}× FLIP` : name);
    }
    if (this.airPoints > 0 || this.currentAirPoints() > 0) parts.push('BIG AIR');
    if (this.wheeliePoints > 0 || this.wheelieTime > WHEELIE_MIN_TIME) parts.push('WHEELIE');
    return parts.join(' + ');
  }

  // relPitch: nose-up pitch relative to the slope. hullTouching: body on the ground, wheels not.
  update(dt, groundedWheels, rearOnly, relPitch, omega, hullTouching) {
    if (this.chain > 1) {
      this.chainTimer -= dt;
      if (this.chainTimer <= 0) this.chain = 1;
    }

    if (groundedWheels === 0) this.updateAir(dt, omega, hullTouching);
    else this.updateGround(dt, groundedWheels, rearOnly, relPitch);
  }

  updateAir(dt, omega, hullTouching) {
    this.jumping = true;
    this.contactTime = 0;
    this.gapTime += dt;
    this.endWheelie();
    this.wheelieRest = 0;
    if (!hullTouching) this.airTime += dt;

    this.airAngle += omega * dt;
    if (Math.abs(this.airAngle) >= FLIP_ANGLE) {
      this.lastFlipBack = this.airAngle > 0;
      this.airAngle -= Math.sign(this.airAngle) * Math.PI * 2;
      this.flipsInJump++;
      this.flipCount++;
      this.flipPoints += FLIP_POINTS * this.flipsInJump;
      this.onFlip?.(this.lastFlipBack, this.flipsInJump);
    }
  }

  updateGround(dt, groundedWheels, rearOnly, relPitch) {
    if (this.contactTime === 0 && (!this.hasTouch || this.gapTime > HOP_TIME)) {
      this.hasTouch = true;
      this.touchPitch = Math.abs(relPitch);
      this.settleTime = Infinity;
    }
    this.gapTime = 0;
    this.contactTime += dt;
    if (groundedWheels === 2 && this.settleTime === Infinity) this.settleTime = this.contactTime;

    if (this.jumping && this.contactTime > TOUCH_AND_GO) {
      this.airPoints += this.currentAirPoints();
      this.jumping = false;
      this.airTime = 0;
      this.airAngle = 0;
      this.flipsInJump = 0;
    }

    if (rearOnly && relPitch > WHEELIE_MIN_PITCH) {
      this.wheelieTime += dt;
      this.wheelieRest = 0;
    } else {
      this.endWheelie();
      this.wheelieRest += dt;
    }

    if (this.contactTime < BANK_DELAY) return;
    if (this.flipPoints > 0 || this.airPoints > 0) this.bank(this.gradeLanding());
    else if (this.wheeliePoints > 0 && this.wheelieRest >= BANK_DELAY) this.bank(null);
    this.hasTouch = false;
  }

  endWheelie() {
    if (this.wheelieTime > WHEELIE_MIN_TIME) {
      this.wheeliePoints += this.wheelieTime * WHEELIE_POINTS;
    }
    this.wheelieTime = 0;
  }

  gradeLanding() {
    if (this.touchPitch <= PERFECT_PITCH && this.settleTime <= PERFECT_SETTLE) return GRADES.PERFECT;
    return this.touchPitch <= CLEAN_PITCH ? GRADES.CLEAN : GRADES.SKETCHY;
  }

  // grade: null for a wheelie on its own, which has no landing to judge
  bank(grade) {
    const base = this.flipPoints + this.airPoints + this.wheeliePoints;
    const sketchy = grade === GRADES.SKETCHY;
    const chain = sketchy ? 1 : this.chain;
    const result = {
      points: Math.round(base * (grade ? grade.multiplier : 1) * chain),
      grade: grade ? grade.name : null,
      flips: this.flipCount,
      chain,
      turbo: this.flipCount * FLIP_TURBO + (grade ? grade.turbo : 0),
      label: this.pendingLabel,
    };
    this.chain = sketchy ? 1 : Math.min(CHAIN_MAX, this.chain + CHAIN_STEP);
    this.chainTimer = CHAIN_TIME;

    this.flipPoints = 0;
    this.flipCount = 0;
    this.airPoints = 0;
    this.wheeliePoints = 0;
    this.onBank?.(result);
  }

  // The run ended without a crash: pay whatever is pending, without a landing bonus
  settle() {
    this.airPoints += this.currentAirPoints();
    this.airTime = 0;
    this.endWheelie();
    if (this.flipPoints + this.airPoints + this.wheeliePoints > 0) this.bank(null);
  }
}
