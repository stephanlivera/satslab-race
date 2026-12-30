// Chooses fuel-can positions where cars are actually on the ground. Pure functions, no state.
//
// A point mass is driven over the generated heights at several speeds. It follows the ground until
// its ballistic path rises above it, then flies until it lands. A can belongs where even the
// fastest of those drivers is close to the ground. After the biggest low-gravity launches no such
// spot exists nearby; the can then goes where the most drivers can reach it.

const TRACE_STEP = 1; // meters
const TRACE_SPEEDS = [10, 12, 14, 16, 18, 20, 22, 24, 26]; // horizontal m/s
const TRACE_SLACK = 2; // meters either side that must be clear too: real cars launch and land unevenly
const PAD_SHADOW = [4, 50]; // meters past a jump pad where cars are in the air
const TRACE_RUNUP = 120; // meters driven before the first candidate

const CANDIDATE_BACK = 30; // meters before the planned position
const CANDIDATE_BACK_FAR = 70; // searched only when the normal window has no good spot
const CANDIDATE_AHEAD = 10;
const CANDIDATE_STEP = 2;
const MIN_GAP = 60; // meters; cans never bunch up
const MAX_EXTRA_GAP = 10; // meters beyond the planned gap to the previous can
const MAX_CLEARANCE = 1.0; // meters
const MAX_SLOPE = 0.35;

// Height above the ground at x = from + i * TRACE_STEP for one speed.
// padAt(x) returns the jump pad covering x (or null); its impulse acts once per crossing.
export function traceClearance(heightAt, gravity, speed, from, to, padAt = null) {
  const count = Math.floor((to - from) / TRACE_STEP) + 1;
  const clearance = new Float64Array(count);
  let vx = speed;
  let vy = 0;
  let y = heightAt(from);
  let ground = y;
  let airborne = false;
  let lastPad = null;

  for (let i = 1; i < count; i++) {
    const x = from + i * TRACE_STEP;
    const nextGround = heightAt(x);

    const pad = !airborne && padAt ? padAt(x - TRACE_STEP) : null;
    if (pad && pad !== lastPad) {
      // Impulse along the ground normal, (-slope, 1) normalised
      const slope = (nextGround - ground) / TRACE_STEP;
      const push = pad.impulse / Math.hypot(slope, 1);
      vy = slope * vx + push;
      vx = Math.max(4, vx - slope * push);
      lastPad = pad;
    }

    const dt = TRACE_STEP / vx;
    const flyY = y + vy * dt - 0.5 * gravity * dt * dt;
    if (flyY > nextGround + 0.02) {
      y = flyY;
      vy -= gravity * dt;
      airborne = true;
    } else {
      vx = speed;
      vy = ((nextGround - ground) / TRACE_STEP) * vx;
      y = nextGround;
      airborne = false;
    }
    ground = nextGround;
    clearance[i] = y - ground;
  }
  return clearance;
}

function inPadShadow(padAt, x) {
  for (let d = PAD_SHADOW[0]; d <= PAD_SHADOW[1]; d += 2) {
    if (padAt(x - d)) return true;
  }
  return false;
}

// Returns the x position for a can.
// nominalX: planned position; nominalGap: planned distance from the previous can at prevX.
// reachUp: extra height from which this stage lets a can be collected.
export function chooseFuelX({ heightAt, gravity, nominalX, prevX, nominalGap, reachUp = 0, padAt = null }) {
  const firstX = Math.max(CANDIDATE_STEP, prevX + MIN_GAP, nominalX - CANDIDATE_BACK_FAR);
  const lastX = Math.min(nominalX + CANDIDATE_AHEAD, prevX + nominalGap + MAX_EXTRA_GAP);
  const from = Math.max(0, nominalX - CANDIDATE_BACK_FAR - TRACE_RUNUP);
  const to = nominalX + CANDIDATE_AHEAD + TRACE_SLACK + 2;
  const traces = TRACE_SPEEDS.map((v) => traceClearance(heightAt, gravity, v, from, to, padAt));

  let bestX = Math.min(nominalX, lastX);
  let bestScore = -Infinity;

  for (let offset = -CANDIDATE_BACK_FAR; offset <= CANDIDATE_AHEAD; offset += CANDIDATE_STEP) {
    const x = nominalX + offset;
    if (x < firstX || x > lastX) continue;
    const firstI = Math.max(0, Math.floor((x - from - TRACE_SLACK) / TRACE_STEP));
    const lastI = Math.ceil((x - from + TRACE_SLACK) / TRACE_STEP);
    const slope = Math.abs(heightAt(x + 0.8) - heightAt(x - 0.8)) / 1.6;

    // Count the drivers who pass within reach. A spot every driver passes low over is ideal.
    let reached = 0;
    let highest = 0;
    for (const trace of traces) {
      let clear = 0;
      for (let i = firstI; i <= lastI; i++) clear = Math.max(clear, trace[i]);
      if (clear <= MAX_CLEARANCE + reachUp) reached++;
      highest = Math.max(highest, clear);
    }
    if (padAt && inPadShadow(padAt, x)) reached *= 0.5;
    const ideal = highest <= MAX_CLEARANCE && slope <= MAX_SLOPE;
    const near = offset >= -CANDIDATE_BACK;

    // Reachability first, then the normal window, then closeness to the plan
    const score =
      (ideal ? TRACE_SPEEDS.length + 1 : reached) * 1000 + (near ? 500 : 0) - Math.abs(offset);
    if (score > bestScore) {
      bestScore = score;
      bestX = x;
    }
  }
  return bestX;
}
