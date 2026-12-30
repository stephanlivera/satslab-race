// SatsLab Hill Climb — run lifecycle, fixed-timestep loop, driving input, HUD, and debug hook.
// Everything outside the driving view lives in ui.js.

import { STAGES } from './stages.js';
import { Terrain } from './terrain.js';
import { ParticleSystem } from './particles.js';
import { GameSimulation, FIXED_DT, wrapAngle } from './physics.js';
import { Renderer } from './renderer.js';
import { AudioEngine } from './audio.js';
import { SaveStore, openBrowserStorage } from './storage.js';
import { distancePay, dailyRun, endlessRun, resultHeadline, storyRun } from './modes.js';
import { LEVELS, STAR_SATS, evaluateStars, goalProgress, levelStars } from './campaign.js';
import { utcDateKey } from './daily.js';
import { GameUI } from './ui.js';

const save = new SaveStore(openBrowserStorage());
const canvas = document.getElementById('gameCanvas');
const renderer = new Renderer(canvas);
const particles = new ParticleSystem();
const audio = new AudioEngine(save.data.muted);

// HUD elements
const els = {};
for (const id of [
  'srAnnouncer', 'hud', 'hudStageName', 'hudBestDist', 'hudDistance', 'hudCoins', 'hudUnconfirmed',
  'hudScore', 'hudGoal', 'hudTrick', 'hudTrickLabel', 'hudTrickPoints', 'hudTrickChain', 'hudIntro',
  'hudIntroText', 'hudFuelHint', 'hudFuelHintLabel', 'hudFuelDist', 'hudFuelPct', 'hudFuelBar',
  'hudBoostPct', 'hudBoostBar', 'hudSpeed', 'hudRpmBar', 'btnMute', 'btnMuteMenu', 'btnRestartHud',
  'btnPauseHud',
]) {
  els[id] = document.getElementById(id);
}

// Game state
let state = 'menu'; // 'menu' | 'playing' | 'paused' | 'gameover'
let currentStage = null;
let terrain = null;
let sim = null;
let choice = null; // what was picked: { mode, levelIndex } | { mode, stageId } | { mode }
let run = null; // its run config (see modes.js), or null in the menus
let runUnrecorded = false; // true from run start until its result has been saved (once)
let beatBestNotified = false;
let introVisible = false;
let endDelay = 0; // seconds until the results appear, once the run has ended
let runEnded = false;

const END_DELAY = { crash: 0.55, fuel: 0.25, finish: 1.2 };
const NEAR_BEST = 50; // meters
const FUEL_HINT_LEVEL = 55; // percent
const FUEL_HINT_RANGE = 90; // meters
const FUEL_CRITICAL = 22; // percent
const INTRO_TIME = 7; // seconds of driving

// Fixed-timestep accumulator
let accumulator = 0;
let lastFrameTime = performance.now();
let currentFps = 60;

// Keyboard inputs. Physical keys are tracked individually, so releasing D while ArrowRight is
// still down keeps the gas on.
const KEY_ACTIONS = {
  KeyD: 'gas',
  ArrowRight: 'gas',
  KeyA: 'brake',
  ArrowLeft: 'brake',
  Space: 'turbo',
  ShiftLeft: 'turbo',
  ShiftRight: 'turbo',
};
const heldKeys = new Set();
const keys = {
  gas: false,
  brake: false,
  turbo: false,
};

function refreshInputs() {
  keys.gas = keys.brake = keys.turbo = false;
  for (const code of heldKeys) keys[KEY_ACTIONS[code]] = true;
}

function clearInputs() {
  heldKeys.clear();
  refreshInputs();
}

// Drop held turbo keys only: turbo then needs a fresh press, while gas/brake carry over
function disarmTurbo() {
  for (const code of heldKeys) {
    if (KEY_ACTIONS[code] === 'turbo') heldKeys.delete(code);
  }
  refreshInputs();
}

// Rare, meaningful events for screen readers (the HUD itself is not a live region)
function announce(text) {
  els.srAnnouncer.textContent = text;
}

// ---------- Run lifecycle ----------

const GRADE_COLORS = { PERFECT: '#fde047', CLEAN: '#4ade80', SKETCHY: '#fdba74' };

function endRun(kind) {
  runEnded = true;
  // Brief settle window so the crash tumble or the coast past the line is visible
  endDelay = END_DELAY[kind];
}

const simCallbacks = {
  onCoinPickup(x, y, combo) {
    audio.playCoin(combo);
    renderer.addPopup('+1', x, y, '#fde047', 14);
  },
  onFuelPickup(x, y) {
    audio.playFuel();
    renderer.addPopup('FUEL FULL!', x, y, '#4ade80', 20);
  },
  onFlip(label, count, x, y) {
    audio.playFlip(count);
    renderer.addPopup(label, x, y, '#38bdf8', 22);
  },
  onTrickBank(result, x, y) {
    audio.playBank(result.grade, result.chain);
    const text = `${result.grade || result.label} +${result.points.toLocaleString('en-US')}`;
    renderer.addPopup(text, x, y, GRADE_COLORS[result.grade] || '#e2e8f0', result.grade === 'PERFECT' ? 23 : 20);
  },
  onGate(amount, multiplier, x, y) {
    audio.playGate();
    const bonus = multiplier > 1 ? ` (×${multiplier})` : '';
    const text = amount > 0 ? `${amount} SATS CONFIRMED${bonus}` : 'GATE: +TURBO';
    renderer.addPopup(text, x, y, '#86efac', 20);
    if (amount > 0) announce(`${amount} sats confirmed`);
  },
  onJumpPad() {
    audio.playJumpPad();
  },
  onPopup(text, x, y, color) {
    renderer.addPopup(text, x, y, color, 20);
    announce(text);
  },
  onLanding(strength) {
    audio.playLanding(strength);
  },
  onFuelEmpty(x, y) {
    audio.playSputter();
    renderer.addPopup('TANK EMPTY - COAST!', x, y, '#ef4444', 20);
    announce('Tank empty, coasting');
  },
  onFinish() {
    audio.playFinish();
    renderer.addPopup('BLOCK DELIVERED!', sim.car.x, sim.car.y + 2.6, '#fde047', 26);
    endRun('finish');
  },
  onGameOver(_reason, isCrash) {
    if (isCrash) audio.playCrash();
    endRun(isCrash ? 'crash' : 'fuel');
  },
};

function createWorld(config, callbacks) {
  currentStage = config.stage;
  particles.clear();
  particles.exhaustColor = currentStage.palette.exhaust;
  terrain = new Terrain(currentStage);
  sim = new GameSimulation(currentStage, terrain, particles, callbacks, config);
  sim.flagX = config.flagDistance;
  renderer.resetCamera(sim.car.x, sim.car.y);
  accumulator = 0;
  runEnded = false;
}

function buildRun(pick) {
  const { upgrades } = save.data;
  if (pick.mode === 'story') return storyRun(LEVELS[pick.levelIndex], upgrades);
  if (pick.mode === 'daily') {
    const today = utcDateKey();
    return dailyRun(today, save.getDailyBest(today));
  }
  return endlessRun(pick.stageId, upgrades, save.getBest(pick.stageId).bestDistance);
}

function readRun() {
  return {
    completed: sim.completed,
    coins: sim.coins,
    time: sim.runTime,
    cleanLandings: sim.cleanLandings,
    perfectLandings: sim.perfectLandings,
    trickScore: sim.trickScore,
    fuel: sim.fuel,
    flips: sim.flips,
  };
}

// Save the current run's result. Safe to call from every exit path: records at most once.
// Leaving a run early keeps its confirmed sats and distance pay, but not the unconfirmed sats.
function commitRunResult() {
  if (!runUnrecorded || !sim || !run) return null;
  runUnrecorded = false;
  const stars = run.level ? evaluateStars(run.level, readRun()) : [false, false, false];
  return save.recordRun({
    mode: run.mode,
    key: run.key,
    distance: Math.floor(sim.maxDistance),
    score: Math.floor(sim.score),
    sats: sim.securedSats,
    stars,
    time: sim.runTime,
    starSats: STAR_SATS,
  });
}

function startRun(pick, { intro = false } = {}) {
  commitRunResult(); // a run abandoned by restarting still counts
  audio.playClick();

  choice = pick;
  run = buildRun(pick);
  save.setLast(run.mode, run.mode === 'endless' ? run.stage.id : null);
  createWorld(run, simCallbacks);
  disarmTurbo();
  beatBestNotified = false;
  state = 'playing';
  runUnrecorded = true;
  lastFrameTime = performance.now();

  els.hudStageName.textContent = run.title;
  els.hudStageName.style.color = run.stage.accent;
  introVisible = intro;
  if (intro) els.hudIntroText.textContent = run.level.brief[0];
  els.hudIntro.classList.toggle('hidden', !intro);
  els.hud.classList.remove('hidden');
  ui.hide();
  updateHud();
}

function restartRun() {
  if (choice) startRun(choice);
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  disarmTurbo();
  ui.showPause(run.title, sim.unconfirmedSats);
  audio.silence();
}

function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing';
  lastFrameTime = performance.now();
  accumulator = 0;
  ui.hide();
}

// The live scene behind the menus: the parked buggy in the given biome
function previewStage(stageId) {
  if (state === 'menu' && sim && currentStage.id === stageId) return;
  state = 'menu';
  run = null;
  disarmTurbo();
  els.hud.classList.add('hidden');
  audio.silence();
  createWorld(endlessRun(stageId, save.data.upgrades), {});
}

// Leave the run (or its results) for the screen it was started from
function quitRun() {
  commitRunResult(); // before the screens below read the save
  const from = choice;
  if (from?.mode === 'story') {
    previewStage(LEVELS[from.levelIndex].biome);
    ui.showStory(from.levelIndex);
  } else if (from?.mode === 'endless') {
    previewStage(from.stageId);
    ui.showEndless();
  } else {
    ui.showHome();
  }
}

function goHome() {
  commitRunResult();
  ui.showHome();
}

function showResults() {
  const record = commitRunResult();
  if (!record) {
    goHome();
    return;
  }
  state = 'gameover';
  disarmTurbo();
  els.hud.classList.add('hidden');
  audio.silence();

  const { level } = run;
  const distance = Math.floor(sim.maxDistance);
  const { completed, crashed } = sim;
  const finalRun = readRun();
  const lastLevel = completed && choice.levelIndex === LEVELS.length - 1;
  let title = crashed ? 'WIPED OUT' : 'OUT OF FUEL';
  if (completed) title = lastLevel ? 'THE BLOCK IS DELIVERED' : 'LEVEL COMPLETE';

  ui.showResults({
    mode: run.mode,
    level,
    levelIndex: choice.levelIndex,
    kicker: run.title.toUpperCase(),
    kickerClass: completed ? 'good' : crashed ? 'danger' : 'warn',
    title,
    // Asked for again after a visit to the garage, where the balance may have changed
    headline: () => resultHeadline({
      run: finalRun,
      completed,
      distance,
      previousBest: record.previousBest,
      newBestDistance: record.newBestDistance,
      newStars: record.newStars.filter(Boolean).length,
      stars: level ? levelStars(save.data.campaign, level.id) : null,
      level,
      sats: save.data.sats,
      upgrades: save.data.upgrades,
    }),
    completed,
    distance,
    score: Math.floor(sim.score),
    time: sim.runTime,
    tricks: sim.trickScore,
    flips: sim.flips,
    record,
    confirmed: sim.confirmedSats,
    distancePay: distancePay(sim.maxDistance),
    lost: sim.lostSats,
  });
}

function updateMuteButtons() {
  els.btnMute.textContent = audio.muted ? 'SFX OFF' : 'SFX ON';
  els.btnMuteMenu.textContent = audio.muted ? 'Audio: off' : 'Audio: on';
}

function toggleMute() {
  save.setMuted(audio.toggleMute());
  updateMuteButtons();
}

// ---------- HUD ----------

// HUD writes go through these caches so unchanged values never touch the DOM
const hudDistanceText = els.hudDistance.firstChild; // text node before the "m" unit span
const hudCache = new Map();

function setHudText(node, value) {
  if (hudCache.get(node) === value) return;
  hudCache.set(node, value);
  if (node.nodeType === Node.TEXT_NODE) node.nodeValue = value;
  else node.textContent = value;
}

function setHudBar(el, pct) {
  const width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
  if (hudCache.get(el) === width) return;
  hudCache.set(el, width);
  el.style.width = width;
}

// The single line under the distance: star goals in story mode, otherwise what's next on the road
function goalLine() {
  if (run.level) {
    const live = readRun();
    return run.level.goals.map((goal) => `★ ${goalProgress(goal, live)}`).join('   ');
  }
  const toBest = run.flagDistance - sim.maxDistance;
  if (run.flagDistance > 0 && toBest > 0 && toBest <= NEAR_BEST) return `BEST IN ${Math.ceil(toBest)}m`;
  return `NEXT GATE IN ${Math.max(1, Math.ceil(sim.nextGateX - sim.maxDistance))}m`;
}

function updateFuelHint() {
  const critical = sim.fuel <= FUEL_CRITICAL;
  const behind = sim.finished ? null : sim.fuelBehind;
  let distance = behind;
  if (behind === null && !sim.finished) {
    const next = terrain.getNextFuelDistance(sim.car.x);
    if (next !== null && (sim.fuel <= FUEL_HINT_LEVEL || next <= FUEL_HINT_RANGE)) distance = next;
  }

  // Once the tank is critical the badge pulses, and shows even when no canister is known ahead
  const show = !sim.finished && (distance !== null || critical);
  els.hudFuelHint.classList.toggle('hidden', !show);
  if (!show) return;
  els.hudFuelHint.classList.toggle('critical', critical);
  els.hudFuelHint.classList.toggle('behind', behind !== null);
  els.hudFuelHint.classList.toggle('no-target', distance === null);
  setHudText(els.hudFuelHintLabel, behind !== null ? 'FUEL BEHIND' : critical ? 'LOW FUEL' : 'NEXT FUEL');
  if (distance !== null) setHudText(els.hudFuelDist, `${Math.max(1, Math.round(distance))}m`);
}

function updateTrickChip() {
  const { tricks } = sim;
  const pending = sim.finished ? 0 : tricks.pendingPoints;
  const show = !sim.finished && (pending > 0 || tricks.chain > 1);
  els.hudTrick.classList.toggle('hidden', !show);
  if (!show) return;
  els.hudTrick.classList.toggle('pending', pending > 0);
  setHudText(els.hudTrickLabel, pending > 0 ? tricks.pendingLabel : 'CHAIN');
  setHudText(els.hudTrickPoints, pending > 0 ? String(pending) : '');
  setHudText(els.hudTrickChain, tricks.chain > 1 ? `×${tricks.chain}` : '');
}

function updateHud() {
  if (!sim || !run) return;

  const dist = Math.floor(sim.maxDistance);
  if (!beatBestNotified && run.flagDistance > 0 && dist > run.flagDistance) {
    beatBestNotified = true;
    renderer.addPopup('NEW BEST!', sim.car.x, sim.car.y + 2.4, '#fde047');
    announce('New best distance');
  }

  setHudText(hudDistanceText, String(dist));
  setHudText(
    els.hudBestDist,
    run.level ? `OF ${run.level.length}m` : `BEST ${Math.max(run.flagDistance, dist)}m`
  );
  setHudText(els.hudCoins, String(sim.confirmedSats));
  setHudText(els.hudUnconfirmed, sim.unconfirmedSats > 0 ? ` +${sim.unconfirmedSats}` : '');
  setHudText(els.hudScore, Math.floor(sim.score).toLocaleString('en-US'));
  setHudText(els.hudGoal, goalLine());

  if (introVisible && (sim.runTime > INTRO_TIME || sim.finished)) {
    introVisible = false;
    els.hudIntro.classList.add('hidden');
  }

  // Fuel gauge
  setHudText(els.hudFuelPct, `${Math.round(sim.fuel)}%`);
  setHudBar(els.hudFuelBar, sim.fuel);
  els.hudFuelBar.classList.toggle('warn', sim.fuel <= 40 && sim.fuel > FUEL_CRITICAL);
  els.hudFuelBar.classList.toggle('critical', sim.fuel <= FUEL_CRITICAL);
  updateFuelHint();
  updateTrickChip();

  // Boost gauge
  setHudText(els.hudBoostPct, `${Math.round(sim.boost)}%`);
  setHudBar(els.hudBoostBar, sim.boost);
  els.hudBoostBar.classList.toggle('active', sim.car.turboActive);

  // Speed (km/h) & RPM
  const speedKmh = Math.round(Math.hypot(sim.car.vx, sim.car.vy) * 3.6);
  setHudText(els.hudSpeed, String(speedKmh));
  setHudBar(els.hudRpmBar, Math.round(sim.car.rpm * 100));
}

const ui = new GameUI({
  save,
  audio,
  actions: {
    startStory: (levelIndex, options) => startRun({ mode: 'story', levelIndex }, options),
    startEndless: (stageIndex) => startRun({ mode: 'endless', stageId: STAGES[stageIndex].id }),
    startDaily: () => startRun({ mode: 'daily' }),
    retry: restartRun,
    quit: quitRun,
    resume: resumeGame,
    previewStage,
    announce,
  },
});

// ---------- Input ----------

let swallowSpaceUp = false; // buttons click on Space keyup, so a handled Space must eat both

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return; // browser shortcuts

  // Gas/brake are tracked in every state so a key held across a restart keeps working.
  // Turbo only arms on a fresh press during play (see below).
  const action = KEY_ACTIONS[e.code];
  if (action === 'gas' || action === 'brake') {
    heldKeys.add(e.code);
    refreshInputs();
  }

  if (e.code === 'Enter' || e.code === 'Space') {
    // Clicked buttons are blurred, so a focused one was reached with Tab: let the browser
    // activate it, and skip the global shortcut so the press doesn't act twice.
    const focused = document.activeElement?.closest?.('button, a[href]');
    if (focused && state !== 'playing') {
      if (e.repeat && e.code === 'Enter') e.preventDefault(); // held Enter would click repeatedly
      audio.unlock();
      return;
    }
    e.preventDefault();
    if (e.code === 'Space') swallowSpaceUp = true;
  }

  // Prevent browser scroll on game keys
  if (e.code.startsWith('Arrow')) e.preventDefault();

  // Unlock Web Audio on first user gesture
  audio.unlock();
  if (e.repeat) return;

  if (e.code === 'KeyM') {
    toggleMute();
    return;
  }

  if (state !== 'playing') {
    ui.handleKey(e.code);
    return;
  }

  if (e.code === 'KeyR') restartRun();
  else if (e.code === 'KeyP' || e.code === 'Escape') pauseGame();
  else if (action === 'turbo') {
    heldKeys.add(e.code);
    refreshInputs();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && swallowSpaceUp) {
    swallowSpaceUp = false;
    e.preventDefault();
  }
  if (heldKeys.delete(e.code)) refreshInputs();
});

// Don't leave focus on a clicked button, or the next Space/Enter would press it again
document.addEventListener('click', (e) => {
  e.target.closest?.('button')?.blur();
});

window.addEventListener('blur', () => {
  clearInputs();
  if (state === 'playing' && !runEnded) pauseGame();
});

window.addEventListener('pointerdown', () => {
  audio.unlock();
});

window.addEventListener('resize', () => {
  renderer.resize();
});

// Closing or leaving the page mid-run still saves it
window.addEventListener('pagehide', () => {
  commitRunResult();
});

// Restored from the back/forward cache: that run is already saved, so start over at Home
window.addEventListener('pageshow', (e) => {
  if (e.persisted) goHome();
});

for (const [button, fn] of [
  [els.btnMute, toggleMute],
  [els.btnMuteMenu, toggleMute],
  [els.btnRestartHud, restartRun],
  [els.btnPauseHud, pauseGame],
]) {
  button.addEventListener('click', () => {
    audio.unlock();
    fn();
  });
}

// ---------- Loop ----------

// Main animation loop with fixed-timestep accumulator and render interpolation
function frame(now) {
  const rawDt = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  const clampedDt = Math.min(0.08, Math.max(0, rawDt));

  if (rawDt > 0.001) {
    currentFps = currentFps * 0.9 + (1 / rawDt) * 0.1;
  }

  if (state === 'playing') {
    accumulator += clampedDt;
    while (accumulator >= FIXED_DT) {
      sim.step(FIXED_DT, keys);
      accumulator -= FIXED_DT;
    }

    // Settle delay before the results
    if (runEnded) {
      endDelay -= clampedDt;
      if (endDelay <= 0) showResults();
    }

    renderer.render(sim, accumulator / FIXED_DT, clampedDt);

    if (state === 'playing') {
      updateHud();
      audio.updateContinuous({
        active: !sim.finished,
        rpm: sim.car.rpm,
        throttle: sim.car.throttle,
        turbo: sim.car.turboActive,
        hasFuel: sim.fuel > 0,
        slip: sim.car.slip,
        speed: Math.hypot(sim.car.vx, sim.car.vy),
        airborne: sim.car.groundedWheels === 0,
        fuel: sim.fuel,
      });
    }
  } else if (state === 'menu') {
    // Keep vehicle gently resting on spawn pad with subtle idle time for clouds/stars/coins
    sim.time += clampedDt;
    renderer.render(sim, 1, clampedDt, { isMenu: true });
  } else if (state === 'gameover') {
    // Car and simulation stay frozen while sparks, dust, popups and the crash shake play out
    sim.decayShake(clampedDt);
    particles.update(clampedDt, currentStage.gravity);
    renderer.render(sim, accumulator / FIXED_DT, clampedDt, { carFrozen: true });
  } else {
    // Paused: truly frozen, but keep the canvas rendered crisply (e.g. across resizes)
    renderer.render(sim, accumulator / FIXED_DT, 0, { allowShake: false });
  }

  requestAnimationFrame(frame);
}

// ---------- Debug hook for automated testing & inspection ----------

window.__game = {
  get state() {
    return state;
  },
  get screen() {
    return ui.screen;
  },
  get mode() {
    return run ? run.mode : null;
  },
  get runKey() {
    return run ? run.key : null;
  },
  get stageId() {
    return currentStage ? currentStage.id : null;
  },
  get stageIndex() {
    return ui.stageIndex;
  },
  get car() {
    if (!sim) return null;
    const c = sim.car;
    return {
      x: c.x,
      y: c.y,
      vx: c.vx,
      vy: c.vy,
      angle: c.angle, // cumulative, not wrapped
      pitch: wrapAngle(c.angle),
      omega: c.omega,
      wheelSpin: c.wheels.map((w) => w.spin),
      speed: Math.hypot(c.vx, c.vy),
      rpm: c.rpm,
      groundedWheels: c.groundedWheels,
      turboActive: c.turboActive,
    };
  },
  get distance() {
    return sim ? sim.distance : 0;
  },
  get maxDistance() {
    return sim ? sim.maxDistance : 0;
  },
  get runTime() {
    return sim ? sim.runTime : 0;
  },
  get fuel() {
    return sim ? sim.fuel : 0;
  },
  get fuelCapacity() {
    return sim ? sim.fuelCapacity : 0;
  },
  get boost() {
    return sim ? sim.boost : 0;
  },
  get coins() {
    return sim ? sim.coins : 0;
  },
  get confirmedSats() {
    return sim ? sim.confirmedSats : 0;
  },
  get unconfirmedSats() {
    return sim ? sim.unconfirmedSats : 0;
  },
  get nextGate() {
    return sim ? sim.nextGateX : 0;
  },
  get flips() {
    return sim ? sim.flips : 0; // banked flips
  },
  get trickScore() {
    return sim ? sim.trickScore : 0;
  },
  get pendingTrickPoints() {
    return sim ? sim.tricks.pendingPoints : 0;
  },
  get chain() {
    return sim ? sim.tricks.chain : 1;
  },
  get perfectLandings() {
    return sim ? sim.perfectLandings : 0;
  },
  get cleanLandings() {
    return sim ? sim.cleanLandings : 0;
  },
  get score() {
    return sim ? sim.score : 0;
  },
  get finished() {
    return sim ? sim.finished : false;
  },
  get completed() {
    return sim ? sim.completed : false;
  },
  get gameOverReason() {
    return sim ? sim.gameOverReason : '';
  },
  get rules() {
    return sim ? { ...sim.rules } : null;
  },
  get tuning() {
    return sim ? { ...sim.tuning } : null;
  },
  get zones() {
    return terrain ? terrain.zones.list.map(({ type, start, end }) => ({ type, start, end })) : [];
  },
  get pickups() {
    return terrain ? terrain.pickups.map(({ type, x, y, collected }) => ({ type, x, y, collected })) : [];
  },
  get muted() {
    return audio.muted;
  },
  get best() {
    return save.getBest(currentStage.id);
  },
  // A copy of everything that is saved: sats, upgrades, campaign, daily...
  get save() {
    return structuredClone(save.data);
  },
  get fps() {
    return Math.round(currentFps);
  },
  terrainHeightAt(x) {
    return terrain ? terrain.getHeight(x) : 0;
  },
  selectStage(idxOrId) {
    const index = typeof idxOrId === 'number' ? idxOrId : STAGES.findIndex((s) => s.id === idxOrId);
    if (state === 'menu' && STAGES[index]) ui.selectStage(index);
  },
  // Endless run on a stage (default: the selected one)
  start(stageId) {
    const stage = STAGES.find((s) => s.id === stageId) || STAGES[ui.stageIndex];
    startRun({ mode: 'endless', stageId: stage.id });
  },
  startStory(levelNumber = 1) {
    if (LEVELS[levelNumber - 1]) startRun({ mode: 'story', levelIndex: levelNumber - 1 });
  },
  startDaily() {
    startRun({ mode: 'daily' });
  },
  restart() {
    restartRun();
  },
  pause() {
    pauseGame();
  },
  resume() {
    resumeGame();
  },
  toMenu() {
    goHome();
  },
};

// Initialize app
updateMuteButtons();
ui.showHome();
requestAnimationFrame(frame);
