// SatsLab Hill Climb — Main entry point, fixed-timestep loop, input handling, UI, and debug hook

import { STAGES } from './stages.js';
import { Terrain } from './terrain.js';
import { ParticleSystem } from './particles.js';
import { GameSimulation, FIXED_DT, wrapAngle } from './physics.js';
import { Renderer } from './renderer.js';
import { makeStagePreview } from './scenery.js';
import { AudioEngine } from './audio.js';
import {
  getStageBest,
  getAllStageBests,
  recordRunResult,
  getSavedMuted,
  saveMuted,
  getSavedLastStage,
  saveLastStage,
} from './storage.js';

const canvas = document.getElementById('gameCanvas');
const renderer = new Renderer(canvas);
const particles = new ParticleSystem();
const audio = new AudioEngine(getSavedMuted());

// UI elements
const els = {
  srAnnouncer: document.getElementById('srAnnouncer'),
  hud: document.getElementById('hud'),
  hudStageName: document.getElementById('hudStageName'),
  hudBestDist: document.getElementById('hudBestDist'),
  hudDistance: document.getElementById('hudDistance'),
  hudCoins: document.getElementById('hudCoins'),
  hudScore: document.getElementById('hudScore'),
  hudFuelHint: document.getElementById('hudFuelHint'),
  hudFuelHintLabel: document.getElementById('hudFuelHintLabel'),
  hudFuelDist: document.getElementById('hudFuelDist'),
  hudFuelPct: document.getElementById('hudFuelPct'),
  hudFuelBar: document.getElementById('hudFuelBar'),
  hudBoostPct: document.getElementById('hudBoostPct'),
  hudBoostBar: document.getElementById('hudBoostBar'),
  hudSpeed: document.getElementById('hudSpeed'),
  hudRpmBar: document.getElementById('hudRpmBar'),

  btnMute: document.getElementById('btnMute'),
  btnRestartHud: document.getElementById('btnRestartHud'),
  btnPauseHud: document.getElementById('btnPauseHud'),

  menuOverlay: document.getElementById('menuOverlay'),
  stageGrid: document.getElementById('stageGrid'),
  btnStart: document.getElementById('btnStart'),
  btnMuteMenu: document.getElementById('btnMuteMenu'),

  pauseOverlay: document.getElementById('pauseOverlay'),
  pauseStageTitle: document.getElementById('pauseStageTitle'),
  btnResume: document.getElementById('btnResume'),
  btnPauseRestart: document.getElementById('btnPauseRestart'),
  btnPauseMenu: document.getElementById('btnPauseMenu'),

  gameOverOverlay: document.getElementById('gameOverOverlay'),
  goReasonBadge: document.getElementById('goReasonBadge'),
  goTitle: document.getElementById('goTitle'),
  goStageSubtitle: document.getElementById('goStageSubtitle'),
  goDistance: document.getElementById('goDistance'),
  goScore: document.getElementById('goScore'),
  goCoins: document.getElementById('goCoins'),
  goFlips: document.getElementById('goFlips'),
  goBestDistBadge: document.getElementById('goBestDistBadge'),
  goBestScoreBadge: document.getElementById('goBestScoreBadge'),
  goBestSummary: document.getElementById('goBestSummary'),
  btnRetry: document.getElementById('btnRetry'),
  btnGoMenu: document.getElementById('btnGoMenu'),
};

// Game state
let state = 'menu'; // 'menu' | 'playing' | 'paused' | 'gameover'
let selectedStageIndex = Math.max(
  0,
  STAGES.findIndex((s) => s.id === getSavedLastStage())
);
let currentStage = STAGES[selectedStageIndex];
let terrain = null;
let sim = null;
let stageBestAtStart = { bestDistance: 0, bestScore: 0 };
let beatBestNotified = false;
let gameOverDelayTimer = 0;
let pendingGameOverInfo = null;
let runUnrecorded = false; // true from run start until its result has been saved (once)
let gameOverShownAt = 0;
const GAME_OVER_GRACE_MS = 300; // ignore Space/Enter taps meant for the run that just ended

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

// Save the current run's result. Safe to call from every exit path: records at most once.
function commitRunResult() {
  if (!runUnrecorded || !sim) return null;
  runUnrecorded = false;
  return recordRunResult(currentStage.id, Math.floor(sim.maxDistance), Math.floor(sim.score));
}

function createStageWorld(stage) {
  currentStage = stage;
  particles.clear();
  particles.exhaustColor = stage.palette.exhaust;
  terrain = new Terrain(stage);
  stageBestAtStart = getStageBest(stage.id);
  beatBestNotified = false;
  gameOverDelayTimer = 0;
  pendingGameOverInfo = null;

  sim = new GameSimulation(stage, terrain, particles, {
    onCoinPickup(x, y, combo) {
      audio.playCoin(combo);
      renderer.addPopup('+25', x, y, '#fde047', 14);
    },
    onFuelPickup(x, y) {
      audio.playFuel();
      renderer.addPopup('FUEL FULL!', x, y, '#4ade80', 20);
    },
    onFlip(label, _bonus, combo, x, y) {
      audio.playFlip(combo);
      renderer.addPopup(label, x, y, '#38bdf8', 22);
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
    onGameOver(reason, isCrash) {
      if (isCrash) {
        audio.playCrash();
      }
      pendingGameOverInfo = { reason, isCrash };
      // Brief settle window so crash sparks & tumble are visible before overlay pops
      gameOverDelayTimer = isCrash ? 0.55 : 0.25;
    },
  });

  renderer.resetCamera(sim.car.x, sim.car.y);
}

function showGameOverScreen(reason, isCrash) {
  state = 'gameover';
  gameOverShownAt = performance.now();
  disarmTurbo();

  const dist = Math.floor(sim.maxDistance);
  const score = Math.floor(sim.score);
  const result = commitRunResult() || {
    ...getStageBest(currentStage.id),
    newBestDistance: false,
    newBestScore: false,
  };

  els.goReasonBadge.textContent = reason.toUpperCase();
  els.goReasonBadge.className = `modal-kicker ${isCrash ? 'danger' : 'warn'}`;
  els.goTitle.textContent = isCrash ? 'WIPED OUT' : 'OUT OF FUEL';
  els.goStageSubtitle.textContent = currentStage.name;

  els.goDistance.textContent = `${dist}m`;
  els.goScore.textContent = score.toLocaleString();
  els.goCoins.textContent = String(sim.coins);
  els.goFlips.textContent = String(sim.flips);

  els.goBestDistBadge.classList.toggle('hidden', !result.newBestDistance || dist === 0);
  els.goBestScoreBadge.classList.toggle('hidden', !result.newBestScore || score === 0);
  els.goBestSummary.textContent = `${result.bestDistance}m · ${result.bestScore.toLocaleString()} PTS`;

  els.hud.classList.add('hidden');
  els.pauseOverlay.classList.add('hidden');
  els.menuOverlay.classList.add('hidden');
  els.gameOverOverlay.classList.remove('hidden');

  announce(`${reason}. Distance ${dist} meters, score ${score}.`);
  audio.silence();
}

// Stage card scenes are drawn once, then the same canvas is reused each time the menu is rebuilt
const stagePreviews = new Map();

function getStagePreview(stage) {
  let preview = stagePreviews.get(stage.id);
  if (!preview) {
    preview = makeStagePreview(stage);
    preview.className = 'stage-preview';
    preview.setAttribute('aria-hidden', 'true');
    stagePreviews.set(stage.id, preview);
  }
  return preview;
}

function buildStageCards() {
  const bests = getAllStageBests();
  els.stageGrid.innerHTML = '';

  STAGES.forEach((stage, idx) => {
    const best = bests[stage.id] || { bestDistance: 0, bestScore: 0 };
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `stage-card${idx === selectedStageIndex ? ' selected' : ''}`;
    card.style.setProperty('--stage-accent', stage.accent);
    card.dataset.index = String(idx);

    card.innerHTML = `
      <div class="stage-swatch">
        <span class="stage-num">${idx + 1}</span>
      </div>
      <div class="stage-name">${stage.name}</div>
      <div class="stage-desc">${stage.subtitle}</div>
      <div class="stage-tags">
        <span class="stage-tag">${stage.gravityLabel}</span>
        <span class="stage-tag">${stage.gripLabel}</span>
      </div>
      <div class="stage-best">
        <span>BEST <strong>${best.bestDistance || 0}m</strong></span>
        <span><strong>${(best.bestScore || 0).toLocaleString()}</strong> PTS</span>
      </div>
    `;

    card.querySelector('.stage-swatch').prepend(getStagePreview(stage));

    card.addEventListener('click', () => {
      audio.unlock();
      selectStage(idx, true);
    });
    card.addEventListener('dblclick', () => {
      audio.unlock();
      selectStage(idx, false);
      startRun();
    });

    els.stageGrid.appendChild(card);
  });
}

function selectStage(indexOrId, playSound = true) {
  let idx = selectedStageIndex;
  if (typeof indexOrId === 'number') {
    idx = ((indexOrId % STAGES.length) + STAGES.length) % STAGES.length;
  } else if (typeof indexOrId === 'string') {
    const found = STAGES.findIndex((s) => s.id === indexOrId);
    if (found >= 0) idx = found;
  }

  selectedStageIndex = idx;
  const stage = STAGES[idx];
  saveLastStage(stage.id);

  // Highlight selected stage card
  const cards = els.stageGrid.querySelectorAll('.stage-card');
  cards.forEach((el, i) => {
    el.classList.toggle('selected', i === selectedStageIndex);
  });

  // Refresh scenic menu backdrop to match selected stage
  if (state === 'menu') {
    createStageWorld(stage);
  }
  if (playSound) audio.playClick();
}

function startRun(stageId = null) {
  commitRunResult(); // a run abandoned by restarting still counts

  if (stageId) {
    const found = STAGES.findIndex((s) => s.id === stageId);
    if (found >= 0) selectedStageIndex = found;
  }
  const stage = STAGES[selectedStageIndex];
  saveLastStage(stage.id);

  createStageWorld(stage);
  disarmTurbo();
  accumulator = 0;
  state = 'playing';
  runUnrecorded = true;

  els.hudStageName.textContent = stage.name;
  els.hudStageName.style.color = stage.accent;
  els.menuOverlay.classList.add('hidden');
  els.pauseOverlay.classList.add('hidden');
  els.gameOverOverlay.classList.add('hidden');
  els.hud.classList.remove('hidden');

  updateHud();
}

function restartRun() {
  audio.playClick();
  startRun();
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  disarmTurbo();
  els.pauseStageTitle.textContent = currentStage.name;
  els.pauseOverlay.classList.remove('hidden');
  announce('Paused');
  audio.silence();
}

function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing';
  lastFrameTime = performance.now();
  accumulator = 0;
  els.pauseOverlay.classList.add('hidden');
}

function returnToMenu() {
  commitRunResult(); // before the stage cards below read the bests
  state = 'menu';
  disarmTurbo();
  accumulator = 0;
  audio.silence();

  els.hud.classList.add('hidden');
  els.pauseOverlay.classList.add('hidden');
  els.gameOverOverlay.classList.add('hidden');
  els.menuOverlay.classList.remove('hidden');

  buildStageCards();
  createStageWorld(STAGES[selectedStageIndex]);
}

function updateMuteButtons() {
  const muted = audio.muted;
  els.btnMute.textContent = muted ? 'SFX OFF' : 'SFX ON';
  els.btnMuteMenu.textContent = muted ? 'AUDIO: OFF (M)' : 'AUDIO: ON (M)';
}

function toggleMute() {
  const muted = audio.toggleMute();
  saveMuted(muted);
  updateMuteButtons();
}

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

function updateHud() {
  if (!sim) return;

  const dist = Math.floor(sim.maxDistance);
  const bestDist = Math.max(stageBestAtStart.bestDistance, dist);

  if (
    state === 'playing' &&
    !beatBestNotified &&
    stageBestAtStart.bestDistance > 0 &&
    dist > stageBestAtStart.bestDistance
  ) {
    beatBestNotified = true;
    renderer.addPopup('NEW BEST!', sim.car.x, sim.car.y + 2.4, '#fde047');
    announce('New best distance');
  }

  setHudText(hudDistanceText, String(dist));
  setHudText(els.hudBestDist, `BEST ${bestDist}m`);
  setHudText(els.hudCoins, String(sim.coins));
  setHudText(els.hudScore, Math.floor(sim.score).toLocaleString());

  // Fuel gauge
  setHudText(els.hudFuelPct, `${Math.round(sim.fuel)}%`);
  setHudBar(els.hudFuelBar, sim.fuel);
  els.hudFuelBar.classList.toggle('warn', sim.fuel <= 40 && sim.fuel > 22);
  els.hudFuelBar.classList.toggle('critical', sim.fuel <= 22);

  // Fuel badge beside the driving line below 42%: arrow + distance to the next canister. Once the
  // tank is critical it pulses, and shows even when no canister is known ahead.
  const critical = sim.fuel <= 22;
  const nextFuel =
    sim.fuel <= 42 && !sim.finished ? terrain.getNextFuelDistance(sim.car.x) : null;
  const showHint = !sim.finished && (nextFuel !== null || critical);
  els.hudFuelHint.classList.toggle('hidden', !showHint);
  if (showHint) {
    els.hudFuelHint.classList.toggle('critical', critical);
    els.hudFuelHint.classList.toggle('no-target', nextFuel === null);
    setHudText(els.hudFuelHintLabel, critical ? 'LOW FUEL' : 'NEXT FUEL');
    if (nextFuel !== null) {
      setHudText(els.hudFuelDist, `${Math.max(1, Math.round(nextFuel))}m`);
    }
  }

  // Boost gauge
  setHudText(els.hudBoostPct, `${Math.round(sim.boost)}%`);
  setHudBar(els.hudBoostBar, sim.boost);
  els.hudBoostBar.classList.toggle('active', sim.car.turboActive);

  // Speed (km/h) & RPM
  const speedKmh = Math.round(Math.hypot(sim.car.vx, sim.car.vy) * 3.6);
  setHudText(els.hudSpeed, String(speedKmh));
  setHudBar(els.hudRpmBar, Math.round(sim.car.rpm * 100));
}

// Keyboard controls
let swallowSpaceUp = false; // buttons click on Space keyup, so a handled Space must eat both

window.addEventListener('keydown', (e) => {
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
  if (
    e.code === 'ArrowUp' ||
    e.code === 'ArrowDown' ||
    e.code === 'ArrowLeft' ||
    e.code === 'ArrowRight'
  ) {
    e.preventDefault();
  }

  // Unlock Web Audio on first user gesture
  audio.unlock();

  // Global mute toggle
  if (e.code === 'KeyM' && !e.repeat) {
    toggleMute();
    return;
  }

  if (state === 'menu') {
    if (e.repeat) return;
    if (e.code === 'Digit1') selectStage(0);
    else if (e.code === 'Digit2') selectStage(1);
    else if (e.code === 'Digit3') selectStage(2);
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA') selectStage(selectedStageIndex - 1);
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') selectStage(selectedStageIndex + 1);
    else if (e.code === 'Enter' || e.code === 'Space') startRun();
    return;
  }

  if (state === 'paused') {
    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape' || e.code === 'Enter') resumeGame();
    else if (e.code === 'KeyR') restartRun();
    return;
  }

  if (state === 'gameover') {
    if (e.repeat) return;
    if (e.code === 'Enter' || e.code === 'Space') {
      if (performance.now() - gameOverShownAt >= GAME_OVER_GRACE_MS) restartRun();
    } else if (e.code === 'KeyR') restartRun();
    else if (e.code === 'Escape') returnToMenu();
    return;
  }

  // state === 'playing'
  if (!e.repeat) {
    if (e.code === 'KeyR') {
      restartRun();
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      pauseGame();
      return;
    }
    if (action === 'turbo') {
      heldKeys.add(e.code);
      refreshInputs();
    }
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
  if (state === 'playing' && !pendingGameOverInfo) {
    pauseGame();
  }
});

window.addEventListener('pointerdown', () => {
  audio.unlock();
});

window.addEventListener('resize', () => {
  renderer.resize();
});

// Button listeners
els.btnStart.addEventListener('click', () => {
  audio.unlock();
  startRun();
});
els.btnMuteMenu.addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});
els.btnMute.addEventListener('click', () => {
  audio.unlock();
  toggleMute();
});
els.btnRestartHud.addEventListener('click', () => {
  audio.unlock();
  restartRun();
});
els.btnPauseHud.addEventListener('click', () => {
  audio.unlock();
  pauseGame();
});
els.btnResume.addEventListener('click', () => {
  audio.unlock();
  resumeGame();
});
els.btnPauseRestart.addEventListener('click', () => {
  audio.unlock();
  restartRun();
});
els.btnPauseMenu.addEventListener('click', () => {
  audio.unlock();
  returnToMenu();
});
els.btnRetry.addEventListener('click', () => {
  audio.unlock();
  restartRun();
});
els.btnGoMenu.addEventListener('click', () => {
  audio.unlock();
  returnToMenu();
});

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

    // Handle post-crash settle delay before Game Over modal
    if (pendingGameOverInfo) {
      gameOverDelayTimer -= clampedDt;
      if (gameOverDelayTimer <= 0) {
        const info = pendingGameOverInfo;
        pendingGameOverInfo = null;
        showGameOverScreen(info.reason, info.isCrash);
      }
    }

    const alpha = accumulator / FIXED_DT;
    renderer.render(sim, alpha, clampedDt);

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

// Debug hook for automated testing & inspection
window.__game = {
  get state() {
    return state;
  },
  get stageId() {
    return currentStage ? currentStage.id : null;
  },
  get stageIndex() {
    return selectedStageIndex;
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
  get fuel() {
    return sim ? sim.fuel : 0;
  },
  get boost() {
    return sim ? sim.boost : 0;
  },
  get coins() {
    return sim ? sim.coins : 0;
  },
  get flips() {
    return sim ? sim.flips : 0;
  },
  get score() {
    return sim ? sim.score : 0;
  },
  get finished() {
    return sim ? sim.finished : false;
  },
  get gameOverReason() {
    return sim ? sim.gameOverReason : '';
  },
  get muted() {
    return audio.muted;
  },
  get best() {
    return getStageBest(currentStage.id);
  },
  get fps() {
    return Math.round(currentFps);
  },
  terrainHeightAt(x) {
    return terrain ? terrain.getHeight(x) : 0;
  },
  selectStage(idxOrId) {
    selectStage(idxOrId, false);
  },
  start(stageId) {
    startRun(stageId || null);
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
    returnToMenu();
  },
};

// Initialize app
updateMuteButtons();
buildStageCards();
createStageWorld(STAGES[selectedStageIndex]);
requestAnimationFrame(frame);
