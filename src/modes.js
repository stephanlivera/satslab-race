// Turns a mode choice into a run config: which track, which buggy, which rules, where to save.
//   { mode, key, title, stage, tuning, rules, flagDistance, level }
// Results are always stored by mode + key, never by stage.id (which is only the biome).

import { getStageById, makeStageVariant } from './stages.js';
import { buildTuning, cheapestUpgrade, uniformUpgrades } from './upgrades.js';
import { DAILY_UPGRADE_LEVEL, dailyBiome, dailySeed } from './daily.js';
import { goalMet, goalShortfall } from './campaign.js';

export const MODES = ['story', 'endless', 'daily'];

const FIRST_GATES = [100, 250];
const GATE_SPACING = 250;
export const DISTANCE_PER_SAT = 10; // meters

export const DEFAULT_RULES = { length: null, startFuel: 100, gates: true, halveTankAt: null };

// First gate beyond x, or Infinity when the track has none left
export function nextGateAfter(x, rules) {
  if (!rules.gates) return Infinity;
  let gate = FIRST_GATES.find((g) => g > x);
  if (gate === undefined) gate = (Math.floor(x / GATE_SPACING) + 1) * GATE_SPACING;
  return rules.length !== null && gate >= rules.length - 5 ? Infinity : gate;
}

export function distancePay(distance) {
  return Math.floor(distance / DISTANCE_PER_SAT);
}

export function endlessRun(stageId, upgrades, bestDistance = 0) {
  const stage = getStageById(stageId);
  return {
    mode: 'endless',
    key: stage.id,
    title: stage.name,
    stage,
    tuning: buildTuning(upgrades),
    rules: DEFAULT_RULES,
    flagDistance: bestDistance,
    level: null,
  };
}

export function storyRun(level, upgrades) {
  const stage = makeStageVariant(level.biome, {
    name: level.name,
    seed: level.seed,
    terrain: level.terrain,
    zones: level.zones,
    trackLength: level.length,
  });
  return {
    mode: 'story',
    key: level.id,
    title: level.name,
    stage,
    tuning: buildTuning(upgrades),
    rules: {
      length: level.length,
      startFuel: level.startFuel ?? 100,
      gates: level.gates !== false,
      halveTankAt: level.halveTankAt ?? null,
    },
    flagDistance: 0,
    level,
  };
}

export function dailyRun(dateKey, bestDistance = 0) {
  const stage = makeStageVariant(dailyBiome(dateKey), { name: 'Daily Block', seed: dailySeed(dateKey) });
  return {
    mode: 'daily',
    key: dateKey,
    title: 'Daily Block',
    stage,
    tuning: buildTuning(uniformUpgrades(DAILY_UPGRADE_LEVEL)),
    rules: DEFAULT_RULES,
    flagDistance: bestDistance,
    level: null,
  };
}

// The single line at the top of the results screen: the first of these that applies.
// r: { run, completed, distance, previousBest, newBestDistance, newStars, stars, level, sats, upgrades }
export function resultHeadline(r) {
  const { level } = r;

  if (r.newStars > 0) return r.newStars === 1 ? 'NEW STAR EARNED' : `${r.newStars} NEW STARS EARNED`;
  if (r.newBestDistance && r.distance > 0) return `NEW BEST: ${r.distance}m`;

  if (level && !r.completed) {
    const short = level.length - r.distance;
    if (short <= level.length * 0.15) return `${Math.max(1, short)}m SHORT OF THE FINISH`;
  } else if (!level && r.previousBest > 0) {
    const short = r.previousBest - r.distance;
    if (short <= r.previousBest * 0.15) {
      return short <= 0 ? 'MATCHED YOUR BEST' : `${short}m SHORT OF YOUR BEST`;
    }
  }

  const upgrade = cheapestUpgrade(r.upgrades);
  if (upgrade && upgrade.cost <= r.sats) {
    return `${upgrade.track.name.toUpperCase()} LEVEL ${upgrade.level} READY`;
  }

  if (level) {
    if (!r.completed) return `${level.length - r.distance}m TO THE FINISH`;
    const missed = level.goals.find((g, i) => !r.stars[i + 1] && !goalMet(g, r.run));
    if (missed) return goalShortfall(missed, r.run);
    return 'ALL STARS EARNED';
  }
  const gate = nextGateAfter(r.distance, DEFAULT_RULES);
  return `${gate - r.distance}m TO THE NEXT GATE`;
}
