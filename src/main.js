// SatsLab Hill Climb — Main entry point, fixed-timestep loop, input handling, UI, and debug hook

import { STAGES, getStageById } from './stages.js';
import { Terrain } from './terrain.js';
import { ParticleSystem } from './particles.js';
import { GameSimulation, FIXED_DT } from './physics.js';
import { Renderer } from './renderer.js';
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
  hud: document.getElementById('hud'),
  hudStageName: document.getElementById('hudStageName'),
  hudBestDist: document.getElementById('hudBestDist'),
  hudDistance: document.getElementById('hudDistance'),
  hudCoins: document.getElementById('hudCoins'),
  hudScore: document.getElementById('hudScore'),
  hudFuelHint: document.getElementById('hudFuelHint'),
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

// Fixed-timestep accumulator
let accumulator = 0;
let lastFrameTime = performance.now();
let currentFps = 60;

// Active keyboard inputs
const keys = {
  gas: false,
  brake: false,
  turbo: false,
};

function clearInputs() {
  keys.gas = false;
  keys.brake = false;
  keys.turbo = false;
}

function createStageWorld(stage) {
  currentStage = stage;
  particles.clear();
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
  clearInputs();

  const dist = Math.floor(sim.maxDistance);
  const score = Math.floor(sim.score);
  const result = recordRunResult(currentStage.id, dist, score);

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

  audio.updateContinuous({ active: false, rpm: 0, throttle: 0, turbo: false, hasFuel: false });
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

    const p = stage.palette;
    const swatchBg = `linear-gradient(180deg, ${p.skyTop} 0%, ${p.skyMid} 52%, ${p.surfaceTop} 53%, ${p.soilTop} 100%)`;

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

    // Set via CSSOM (not a style attribute) so the strict CSP style-src 'self' allows it.
    card.querySelector('.stage-swatch').style.background = swatchBg;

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
  if (stageId) {
    const found = STAGES.findIndex((s) => s.id === stageId);
    if (found >= 0) selectedStageIndex = found;
  }
  const stage = STAGES[selectedStageIndex];
  saveLastStage(stage.id);

  createStageWorld(stage);
  clearInputs();
  accumulator = 0;
  state = 'playing';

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
  clearInputs();
  els.pauseStageTitle.textContent = currentStage.name;
  els.pauseOverlay.classList.remove('hidden');
  audio.updateContinuous({ active: false, rpm: 0, throttle: 0, turbo: false, hasFuel: false });
}

function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing';
  lastFrameTime = performance.now();
  accumulator = 0;
  els.pauseOverlay.classList.add('hidden');
}

function returnToMenu() {
  state = 'menu';
  clearInputs();
  accumulator = 0;
  audio.updateContinuous({ active: false, rpm: 0, throttle: 0, turbo: false, hasFuel: false });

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
  }

  els.hudDistance.innerHTML = `${dist}<span class="unit">m</span>`;
  els.hudBestDist.textContent = `BEST ${bestDist}m`;
  els.hudCoins.textContent = String(sim.coins);
  els.hudScore.textContent = Math.floor(sim.score).toLocaleString();

  // Fuel gauge
  const fuelPct = Math.round(sim.fuel);
  els.hudFuelPct.textContent = `${fuelPct}%`;
  els.hudFuelBar.style.width = `${Math.max(0, Math.min(100, sim.fuel))}%`;
  els.hudFuelBar.classList.toggle('warn', sim.fuel <= 40 && sim.fuel > 22);
  els.hudFuelBar.classList.toggle('critical', sim.fuel <= 22);

  // Next fuel distance indicator when fuel is below 42%
  if (sim.fuel <= 42 && !sim.finished) {
    const nextFuel = terrain.getNextFuelDistance(sim.car.x);
    if (nextFuel !== null) {
      els.hudFuelDist.textContent = `${Math.max(1, Math.round(nextFuel))}m`;
      els.hudFuelHint.classList.remove('hidden');
    } else {
      els.hudFuelHint.classList.add('hidden');
    }
  } else {
    els.hudFuelHint.classList.add('hidden');
  }

  // Boost gauge
  const boostPct = Math.round(sim.boost);
  els.hudBoostPct.textContent = `${boostPct}%`;
  els.hudBoostBar.style.width = `${Math.max(0, Math.min(100, sim.boost))}%`;
  els.hudBoostBar.classList.toggle('active', sim.car.turboActive);

  // Speed (km/h) & RPM
  const speedKmh = Math.round(Math.hypot(sim.car.vx, sim.car.vy) * 3.6);
  els.hudSpeed.textContent = String(speedKmh);
  els.hudRpmBar.style.width = `${Math.round(Math.max(0, Math.min(1, sim.car.rpm)) * 100)}%`;
}

// Keyboard controls
window.addEventListener('keydown', (e) => {
  // Prevent browser scroll on game keys
  if (
    e.code === 'Space' ||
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
    if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyR') restartRun();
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
  }

  if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.gas = true;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.brake = true;
  if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    keys.turbo = true;
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.gas = false;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.brake = false;
  if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
    keys.turbo = false;
  }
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
    renderer.render(sim, alpha, clampedDt, false);

    if (state === 'playing') {
      updateHud();
      audio.updateContinuous({
        active: !sim.finished,
        rpm: sim.car.rpm,
        throttle: sim.car.throttle,
        turbo: sim.car.turboActive,
        hasFuel: sim.fuel > 0,
      });
    }
  } else if (state === 'menu') {
    // Keep vehicle gently resting on spawn pad with subtle idle time for clouds/stars/coins
    sim.time += clampedDt;
    renderer.render(sim, 1, clampedDt, true);
  } else {
    // Paused or Game Over: freeze simulation, keep crisp canvas rendered
    renderer.render(sim, accumulator / FIXED_DT, 0, false);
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
      angle: c.angle,
      omega: c.omega,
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
