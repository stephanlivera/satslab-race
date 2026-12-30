// Garage: upgrade tracks, prices and their effect on the buggy

export const MAX_LEVEL = 5;
export const UPGRADE_COSTS = [60, 150, 320, 650, 1200];

export const UPGRADES = [
  { id: 'engine', name: 'Engine', effect: '+3% top speed', total: (l) => `+${l * 3}% top speed` },
  { id: 'tyres', name: 'Tyres', effect: '+4% grip', total: (l) => `+${l * 4}% grip` },
  { id: 'tank', name: 'Fuel Tank', effect: '+6% range', total: (l) => `+${l * 6}% range` },
  { id: 'turbo', name: 'Turbo', effect: '+8% burn time, fuller start', total: (l) => `+${l * 8}% burn time, starts at ${45 + l * 5}%` },
  { id: 'cage', name: 'Roll Cage', effect: 'survives harder hits', total: (l) => `survives ${(4.5 + l * 0.5).toFixed(1)} m/s hits` },
];

export function defaultUpgrades() {
  return { engine: 0, tyres: 0, tank: 0, turbo: 0, cage: 0 };
}

export function uniformUpgrades(level) {
  return { engine: level, tyres: level, tank: level, turbo: level, cage: level };
}

// All-zero levels give exactly the v3 buggy: every multiplier is 1.
// Engine raises top speed, not torque: the tyres already limit low-speed drive.
export function buildTuning(levels = defaultUpgrades()) {
  return {
    maxWheelSpin: 54.0 * (1 + 0.03 * levels.engine), // rad/s
    grip: 1 + 0.04 * levels.tyres,
    fuelDrain: 1 / (1 + 0.06 * levels.tank),
    boostDrain: 1 / (1 + 0.08 * levels.turbo),
    startBoost: 45 + 5 * levels.turbo,
    crashImpactSpeed: 4.5 + 0.5 * levels.cage, // m/s
    crashContactTime: 0.45 + 0.05 * levels.cage, // s
  };
}

// Price of the next level, or null when maxed out
export function nextCost(level) {
  return level < MAX_LEVEL ? UPGRADE_COSTS[level] : null;
}

// Cheapest next upgrade: { track, level, cost } or null when everything is maxed.
export function cheapestUpgrade(levels) {
  let best = null;
  for (const track of UPGRADES) {
    const cost = nextCost(levels[track.id]);
    if (cost !== null && (!best || cost < best.cost)) {
      best = { track, level: levels[track.id] + 1, cost };
    }
  }
  return best;
}
