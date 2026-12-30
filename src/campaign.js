// Story mode, "The Last Block": the network is down and one block still has to reach the relay on
// the Moon. Star 1 is for finishing; stars 2 and 3 are independent goals.

export const STAR_SATS = 100;

// terrain.fuelUntil: no fuel cans beyond this distance, so "finish with fuel" goals mean something.
// Goal types: coins, time, clean (CLEAN or better landings), perfect, tricks (points), fuel, flips
export const LEVELS = [
  {
    id: 'c01', name: 'Genesis Run', biome: 'alpine', length: 300, seed: 21001,
    feature: 'The basics',
    brief: ['The network is down. One block is left to deliver.', 'Hold gas, and brake if the nose lifts too high.'],
    goals: [{ type: 'coins', value: 15 }, { type: 'time', value: 24 }],
    terrain: { jumpChance: 0.12, whoopsChance: 0.1 },
    zones: null,
  },
  {
    id: 'c02', name: 'Cold Storage', biome: 'alpine', length: 450, seed: 21002,
    feature: 'Ice',
    brief: ['Pale blue ground is ice. Tyres barely grip it.', 'Carry speed in, and land jumps level with the slope.'],
    goals: [{ type: 'clean', value: 2 }, { type: 'time', value: 32 }],
    terrain: { jumpChance: 0.5, whoopsChance: 0.1, difficultyBoost: 0.25 },
    zones: { type: 'ice', startX: 60, gapScale: 0.6 },
  },
  {
    id: 'c03', name: 'Difficulty Adjustment', biome: 'alpine', length: 550, seed: 21003,
    feature: 'Steeper hills',
    brief: ['The hills just got steeper.', 'Coast downhill: gas burns most of your fuel.'],
    goals: [{ type: 'tricks', value: 1500 }, { type: 'fuel', value: 50 }],
    terrain: { jumpChance: 0.4, whoopsChance: 0.08, difficultyBoost: 0.4, fuelUntil: 320 },
    zones: null,
  },
  {
    id: 'c04', name: 'Peak Fees', biome: 'alpine', length: 700, seed: 21004,
    feature: 'Ice and jumps',
    brief: ['Ice and jumps, all the way over the pass.', 'Sats confirm at each gate. Crash and the rest are lost.'],
    goals: [{ type: 'coins', value: 45 }, { type: 'time', value: 44 }],
    terrain: { jumpChance: 0.45, whoopsChance: 0.12, difficultyBoost: 0.25 },
    zones: { type: 'ice', startX: 90, gapScale: 0.7 },
  },
  {
    id: 'c05', name: 'Dust Limit', biome: 'desert', length: 450, seed: 21005,
    feature: 'Soft sand',
    brief: ['Dark, rippled sand drags your wheels down.', 'Turbo cancels the drag.'],
    goals: [{ type: 'coins', value: 25 }, { type: 'time', value: 28 }],
    terrain: { jumpChance: 0.25, whoopsChance: 0.2 },
    zones: { type: 'sand', startX: 60, gapScale: 0.6 },
  },
  {
    id: 'c06', name: 'Whoops, Wrong Address', biome: 'desert', length: 550, seed: 21006,
    feature: 'Mostly whoops',
    brief: ['Wrong turn. It is bumps from here to the horizon.', 'Land level with both wheels for a PERFECT.'],
    goals: [{ type: 'perfect', value: 3 }, { type: 'time', value: 40 }],
    terrain: { jumpChance: 0.22, whoopsChance: 0.7, difficultyBoost: 0.45 },
    zones: null,
  },
  {
    id: 'c07', name: 'Mempool Mirage', biome: 'desert', length: 650, seed: 21007,
    feature: 'Starts at 60% fuel',
    brief: ['Someone siphoned the tank. You start at 60%.', 'Make every fuel can count.'],
    goals: [{ type: 'coins', value: 40 }, { type: 'fuel', value: 40 }],
    terrain: { jumpChance: 0.28, whoopsChance: 0.22, difficultyBoost: 0.15, fuelUntil: 340 },
    zones: { type: 'sand', startX: 100 },
    startFuel: 60,
  },
  {
    id: 'c08', name: 'Long Unconfirmed', biome: 'desert', length: 850, seed: 21008,
    feature: 'No gates before the finish',
    brief: ['There are no gates out here.', 'Nothing confirms until you reach the finish line.'],
    goals: [{ type: 'tricks', value: 4000 }, { type: 'time', value: 56 }],
    terrain: { jumpChance: 0.45, whoopsChance: 0.2, difficultyBoost: 0.3 },
    zones: { type: 'sand', startX: 120 },
    gates: false,
  },
  {
    id: 'c09', name: 'To the Moon', biome: 'lunar', length: 500, seed: 21009,
    feature: 'Jump pads',
    brief: ['Touchdown. Glowing chevrons launch you skyward.', 'Hold gas in the air to flip, then land on your wheels.'],
    goals: [{ type: 'flips', value: 1 }, { type: 'time', value: 34 }],
    terrain: { jumpChance: 0.4, whoopsChance: 0.1 },
    zones: { type: 'pad', startX: 70, gapScale: 0.6 },
  },
  {
    id: 'c10', name: 'Low Time Preference', biome: 'lunar', length: 650, seed: 21010,
    feature: 'Big ramps',
    brief: ['Big ramps, little gravity, no hurry.', 'You burn less fuel when you coast through the air.'],
    goals: [{ type: 'tricks', value: 3000 }, { type: 'fuel', value: 30 }],
    terrain: { jumpChance: 0.7, whoopsChance: 0.02, difficultyBoost: 0.2, fuelUntil: 340 },
    zones: null,
  },
  {
    id: 'c11', name: 'Dark Side Relay', biome: 'lunar', length: 800, seed: 21011,
    feature: 'Pads and craters',
    brief: ['The relay is on the far side, past the craters.', 'Pads throw you clear of the deep ones.'],
    goals: [{ type: 'coins', value: 50 }, { type: 'time', value: 50 }],
    terrain: { jumpChance: 0.2, whoopsChance: 0.05, difficultyBoost: 0.15 },
    zones: { type: 'pad', startX: 90, gapScale: 0.7 },
  },
  {
    id: 'c12', name: 'The Halving', biome: 'lunar', length: 1000, seed: 21012,
    feature: 'Tank halves at 500 m',
    brief: ['Last run. At 500 m your fuel tank is cut in half.', 'Deliver the block.'],
    goals: [{ type: 'tricks', value: 7000 }, { type: 'time', value: 62 }],
    terrain: { jumpChance: 0.45, whoopsChance: 0.1, difficultyBoost: 0.15, fuelBaseSpacing: 150, fuelMaxSpacing: 190 },
    zones: { type: 'pad', startX: 120 },
    halveTankAt: 500,
  },
];

export function levelStars(progress, id) {
  return progress[id]?.stars || [false, false, false];
}

export function isUnlocked(progress, index) {
  return index === 0 || levelStars(progress, LEVELS[index - 1].id)[0];
}

// First level not yet finished; the last one once the story is complete
export function nextLevelIndex(progress) {
  const i = LEVELS.findIndex((l) => !levelStars(progress, l.id)[0]);
  return i < 0 ? LEVELS.length - 1 : i;
}

export function countStars(progress) {
  let n = 0;
  for (const level of LEVELS) n += levelStars(progress, level.id).filter(Boolean).length;
  return n;
}

const GOALS = {
  coins: { read: (r) => r.coins, text: (v) => `Collect ${v} coins`, hud: (n, v) => `${n}/${v} coins` },
  time: { read: (r) => r.time, text: (v) => `Finish in ${v}s`, hud: (n, v) => `${n.toFixed(1)}/${v}s`, atMost: true },
  clean: { read: (r) => r.cleanLandings, text: (v) => `Bank ${v} CLEAN or better jumps`, hud: (n, v) => `${n}/${v} clean` },
  perfect: { read: (r) => r.perfectLandings, text: (v) => `Bank ${v} PERFECT jumps`, hud: (n, v) => `${n}/${v} perfect` },
  tricks: { read: (r) => r.trickScore, text: (v) => `Bank ${v.toLocaleString('en-US')} trick points`, hud: (n, v) => `${n}/${v} tricks` },
  fuel: { read: (r) => r.fuel, text: (v) => `Finish with ${v}% fuel or more`, hud: (n, v) => `${Math.floor(n)}/${v}% fuel`, atFinish: true },
  flips: { read: (r) => r.flips, text: (v) => (v === 1 ? 'Land a flip' : `Land ${v} flips`), hud: (n, v) => `${n}/${v} flip` },
};

export function goalText(goal) {
  return GOALS[goal.type].text(goal.value);
}

export function goalMet(goal, run) {
  const def = GOALS[goal.type];
  const n = def.read(run);
  return def.atMost ? n <= goal.value : n >= goal.value;
}

// Compact live progress, e.g. "8/15 coins". `run` is any object with the sim's counters.
export function goalProgress(goal, run) {
  const def = GOALS[goal.type];
  const text = def.hud(def.read(run), goal.value);
  // Goals that can only be judged at the line never show a tick early
  return !def.atMost && !def.atFinish && goalMet(goal, run) ? `${text} ✓` : text;
}

// What is still missing for a goal, e.g. "3 MORE COINS FOR A STAR"
export function goalShortfall(goal, run) {
  const missing = goal.value - GOALS[goal.type].read(run);
  switch (goal.type) {
    case 'coins': return `${missing} MORE ${missing === 1 ? 'COIN' : 'COINS'} FOR A STAR`;
    case 'time': return `${(-missing).toFixed(1)}s TOO SLOW FOR A STAR`;
    case 'fuel': return `${Math.ceil(missing)}% MORE FUEL FOR A STAR`;
    case 'tricks': return `${missing.toLocaleString('en-US')} MORE TRICK POINTS FOR A STAR`;
    case 'clean': return `${missing} MORE CLEAN ${missing === 1 ? 'JUMP' : 'JUMPS'} FOR A STAR`;
    case 'perfect': return `${missing} MORE PERFECT ${missing === 1 ? 'JUMP' : 'JUMPS'} FOR A STAR`;
    default: return 'LAND A FLIP FOR A STAR';
  }
}

// Stars earned by this run alone: [finished, goal 1, goal 2]
export function evaluateStars(level, run) {
  if (!run.completed) return [false, false, false];
  return [true, goalMet(level.goals[0], run), goalMet(level.goals[1], run)];
}
