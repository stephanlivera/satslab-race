// Safe localStorage persistence for per-stage high scores and user preferences

const STORAGE_KEY = 'satslab_hillclimb_v1';

const DEFAULT_DATA = {
  best: {},
  muted: false,
  lastStage: 'alpine',
};

function readRaw() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DATA, best: {} };
    const parsed = JSON.parse(raw);
    return {
      best: parsed && typeof parsed.best === 'object' && parsed.best !== null ? parsed.best : {},
      muted: Boolean(parsed && parsed.muted),
      lastStage: typeof (parsed && parsed.lastStage) === 'string' ? parsed.lastStage : 'alpine',
    };
  } catch {
    return { ...DEFAULT_DATA, best: {} };
  }
}

function writeRaw(data) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function getStageBest(stageId) {
  const data = readRaw();
  const entry = data.best[stageId];
  return {
    bestDistance: entry && Number.isFinite(entry.bestDistance) ? entry.bestDistance : 0,
    bestScore: entry && Number.isFinite(entry.bestScore) ? entry.bestScore : 0,
  };
}

export function getAllStageBests() {
  const data = readRaw();
  return data.best;
}

export function recordRunResult(stageId, distance, score) {
  const data = readRaw();
  const prev = data.best[stageId] || { bestDistance: 0, bestScore: 0 };
  const newBestDistance = distance > (prev.bestDistance || 0);
  const newBestScore = score > (prev.bestScore || 0);

  data.best[stageId] = {
    bestDistance: Math.max(prev.bestDistance || 0, Math.floor(distance)),
    bestScore: Math.max(prev.bestScore || 0, Math.floor(score)),
  };
  writeRaw(data);

  return {
    bestDistance: data.best[stageId].bestDistance,
    bestScore: data.best[stageId].bestScore,
    newBestDistance,
    newBestScore,
  };
}

export function getSavedMuted() {
  return readRaw().muted;
}

export function saveMuted(muted) {
  const data = readRaw();
  data.muted = Boolean(muted);
  writeRaw(data);
}

export function getSavedLastStage() {
  return readRaw().lastStage;
}

export function saveLastStage(stageId) {
  const data = readRaw();
  data.lastStage = stageId;
  writeRaw(data);
}
