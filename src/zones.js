// Surface zones: one mechanic per stage. Ice (Alpine), soft sand (Desert) and jump pads (Lunar).
// Zones have their own random stream and only read the terrain, so the hills never change.

const SEARCH_STEP = 2; // meters moved forward when a spot doesn't qualify
const MAX_PAD_SLOPE = 0.25;
const PAD_RUNWAY = 30; // meters after a pad that must be free of steep ramps
const MAX_PAD_AHEAD_SLOPE = 0.4;
const MAX_ICE_START_SLOPE = 0.3; // uphill
const MAX_ICE_SLOPE = 0.42; // uphill anywhere on the ice: steeper can't be climbed at 0.4x grip
const FINISH_CLEAR = 20; // meters kept free of zones before a finish line

export const ZONE_TYPES = {
  ice: { grip: 0.4, drag: 0, impulse: 0, minLen: 14, maxLen: 26, minGap: 140, maxGap: 220 },
  sand: { grip: 0.8, drag: 0.9, impulse: 0, minLen: 12, maxLen: 22, minGap: 130, maxGap: 200 },
  pad: { grip: 1, drag: 0, impulse: 5, minLen: 3, maxLen: 3, minGap: 180, maxGap: 260 },
};

export class ZoneTrack {
  // cfg: { type, startX, gapScale } or null for a stage without zones
  constructor(cfg, rng, trackLength = Infinity) {
    this.type = cfg ? cfg.type : null;
    this.spec = cfg ? ZONE_TYPES[cfg.type] : null;
    this.gapScale = (cfg && cfg.gapScale) || 1;
    this.rng = rng;
    this.lastX = trackLength - FINISH_CLEAR;
    this.list = []; // sorted, never overlapping
    this.cursor = 0;
    this.nextX = 0;
    this.nextLen = 0;
    if (this.spec) {
      this.nextX = cfg.startX + rng() * 40;
      this.nextLen = this.rollLength();
    }
  }

  rollLength() {
    const { minLen, maxLen } = this.spec;
    return minLen + this.rng() * (maxLen - minLen);
  }

  fits(x, length, heightAt) {
    const slopeAt = (px) => (heightAt(px + 0.8) - heightAt(px - 0.8)) / 1.6;
    if (this.type === 'pad') {
      if (Math.abs(slopeAt(x + length / 2)) > MAX_PAD_SLOPE) return false;
      for (let px = x + length; px <= x + PAD_RUNWAY; px += 2) {
        if (slopeAt(px) > MAX_PAD_AHEAD_SLOPE) return false;
      }
      return true;
    }
    if (this.type === 'ice') {
      if (slopeAt(x) > MAX_ICE_START_SLOPE) return false;
      for (let px = x; px <= x + length; px += 1) {
        if (slopeAt(px) > MAX_ICE_SLOPE) return false;
      }
    }
    return true;
  }

  // Adds every zone starting before targetX; onAdd(zone) runs for each new one
  generateUpTo(targetX, heightAt, onAdd) {
    if (!this.spec) return;
    while (this.nextX < targetX) {
      const start = this.nextX;
      const end = start + this.nextLen;
      if (end > this.lastX) {
        this.nextX = Infinity;
        return;
      }
      if (!this.fits(start, this.nextLen, heightAt)) {
        this.nextX += SEARCH_STEP;
        continue;
      }
      const { grip, drag, impulse, minGap, maxGap } = this.spec;
      const zone = { type: this.type, start, end, grip, drag, impulse };
      this.list.push(zone);
      this.nextX = start + (minGap + this.rng() * (maxGap - minGap)) * this.gapScale;
      this.nextLen = this.rollLength();
      onAdd?.(zone);
    }
  }

  // Zone covering x, or null. The cursor moves with the car, so this is normally one comparison.
  at(x) {
    const zones = this.list;
    if (zones.length === 0) return null;
    let i = this.cursor < zones.length ? this.cursor : zones.length - 1;
    while (i > 0 && x < zones[i].start) i--;
    while (i < zones.length - 1 && x > zones[i].end) i++;
    this.cursor = i;
    const z = zones[i];
    return x >= z.start && x <= z.end ? z : null;
  }

  cullBehind(minX) {
    while (this.list.length > 0 && this.list[0].end < minX) {
      this.list.shift();
      if (this.cursor > 0) this.cursor--;
    }
  }
}
