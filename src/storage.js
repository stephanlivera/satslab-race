// Save data v2 with a safe path from (and back to) v1.
//
// v2 lives under its own key and v1 is kept in its original shape: v3 of the game rewrites the v1
// key with only three fields, so sharing one key would lose all v4 progress after a rollback.
// There is one in-memory copy. It is written on run end, purchases and settings changes only.

import { MAX_LEVEL, UPGRADES, defaultUpgrades } from './upgrades.js';
import { advanceStreak } from './daily.js';
import { MODES } from './modes.js';
import { STAGES } from './stages.js';

export const KEY_V1 = 'satslab_hillclimb_v1';
export const KEY_V2 = 'satslab_hillclimb_v2';
export const KEY_CORRUPT = 'satslab_hillclimb_v2_corrupt';
export const SAVE_VERSION = 2;

const STAGE_IDS = STAGES.map((s) => s.id);
const DAILY_HISTORY = 14; // days
const BACK_PAY_MAX = 300; // sats
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_KEY = /^[A-Za-z0-9][\w-]{0,39}$/; // also rules out __proto__

const MAX_DISTANCE = 1e7;
const MAX_SCORE = 1e10;
const MAX_SATS = 1e9;
const MAX_TIME = 3600;
const MAX_STREAK = 36500;

// ---------- Validation ----------

function isRecord(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function whole(v, max) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, Math.floor(v)) : 0;
}

function cleanBest(raw) {
  const best = {};
  if (!isRecord(raw)) return best;
  for (const [id, entry] of Object.entries(raw)) {
    if (!RECORD_KEY.test(id) || !isRecord(entry)) continue; // unknown stage ids are kept
    best[id] = {
      bestDistance: whole(entry.bestDistance, MAX_DISTANCE),
      bestScore: whole(entry.bestScore, MAX_SCORE),
    };
  }
  return best;
}

function cleanUpgrades(raw) {
  const levels = defaultUpgrades();
  if (isRecord(raw)) {
    for (const { id } of UPGRADES) levels[id] = whole(raw[id], MAX_LEVEL);
  }
  return levels;
}

function cleanCampaign(raw) {
  const campaign = {};
  if (!isRecord(raw)) return campaign;
  for (const [id, entry] of Object.entries(raw)) {
    if (!RECORD_KEY.test(id) || !isRecord(entry)) continue;
    const stars = Array.isArray(entry.stars) ? entry.stars : [];
    const time = entry.bestTime;
    campaign[id] = {
      stars: [stars[0] === true, stars[1] === true, stars[2] === true],
      bestTime: typeof time === 'number' && time > 0 && time <= MAX_TIME ? time : null,
    };
  }
  return campaign;
}

function trimDaily(best) {
  const days = Object.keys(best).sort().slice(-DAILY_HISTORY);
  return Object.fromEntries(days.map((day) => [day, best[day]]));
}

function cleanDaily(raw) {
  const daily = { lastDate: '', streak: 0, best: {} };
  if (!isRecord(raw)) return daily;
  if (typeof raw.lastDate === 'string' && DATE_KEY.test(raw.lastDate) && !Number.isNaN(Date.parse(raw.lastDate))) {
    daily.lastDate = raw.lastDate;
    daily.streak = whole(raw.streak, MAX_STREAK);
  }
  if (isRecord(raw.best)) {
    for (const [day, distance] of Object.entries(raw.best)) {
      if (DATE_KEY.test(day)) daily.best[day] = whole(distance, MAX_DISTANCE);
    }
    daily.best = trimDaily(daily.best);
  }
  return daily;
}

function cleanV1(raw) {
  return {
    best: cleanBest(raw.best),
    muted: Boolean(raw.muted),
    lastStage: STAGE_IDS.includes(raw.lastStage) ? raw.lastStage : 'alpine',
  };
}

function cleanV2(raw) {
  return {
    version: SAVE_VERSION,
    ...cleanV1(raw),
    lastMode: MODES.includes(raw.lastMode) ? raw.lastMode : 'story',
    sats: whole(raw.sats, MAX_SATS),
    upgrades: cleanUpgrades(raw.upgrades),
    campaign: cleanCampaign(raw.campaign),
    daily: cleanDaily(raw.daily),
  };
}

// ---------- Loading ----------

// Returns { data, version, corrupt, raw } without ever throwing
function readKey(storage, key, clean) {
  let raw = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { data: null, version: 0, corrupt: false, raw: null };
  }
  if (raw === null || raw === undefined || raw === '') {
    return { data: null, version: 0, corrupt: false, raw: null };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) throw new Error('not an object');
    return { data: clean(parsed), version: Number(parsed.version) || 0, corrupt: false, raw };
  } catch {
    return { data: null, version: 0, corrupt: true, raw };
  }
}

function mergeBests(target, other) {
  for (const [id, entry] of Object.entries(other)) {
    const own = Object.hasOwn(target, id) ? target[id] : { bestDistance: 0, bestScore: 0 };
    target[id] = {
      bestDistance: Math.max(own.bestDistance, entry.bestDistance),
      bestScore: Math.max(own.bestScore, entry.bestScore),
    };
  }
}

export class SaveStore {
  constructor(storage) {
    this.storage = storage;
    this.readOnly = !storage;
    this.backPay = 0; // sats paid by a first migration in this session
    this.data = cleanV2({});
    if (storage) this.load();
  }

  load() {
    const v2 = readKey(this.storage, KEY_V2, cleanV2);
    const v1 = readKey(this.storage, KEY_V1, cleanV1);

    // Written by a newer version of the game: play from memory and leave the file alone
    if (v2.version > SAVE_VERSION) this.readOnly = true;

    if (v2.data) {
      this.data = v2.data;
      if (v1.data) mergeBests(this.data.best, v1.data.best);
      return;
    }

    if (v1.data) this.data = cleanV2(v1.data);

    if (v2.corrupt) {
      this.write(KEY_CORRUPT, v2.raw);
      this.save();
    } else if (v1.data) {
      // First migration: earlier driving wasn't for nothing
      let meters = 0;
      for (const id of STAGE_IDS) meters += this.getBest(id).bestDistance;
      this.backPay = Math.min(BACK_PAY_MAX, Math.floor(meters / 10));
      this.data.sats = this.backPay;
      this.save();
    }
  }

  write(key, text) {
    if (this.readOnly) return;
    try {
      this.storage.setItem(key, text);
    } catch {
      // Storage full or blocked: keep playing from memory
    }
  }

  save() {
    const { best, muted, lastStage } = this.data;
    this.write(KEY_V2, JSON.stringify(this.data));
    this.write(KEY_V1, JSON.stringify({ best, muted, lastStage }));
  }

  // ---------- Reading ----------

  getBest(stageId) {
    const { best } = this.data;
    return Object.hasOwn(best, stageId) ? { ...best[stageId] } : { bestDistance: 0, bestScore: 0 };
  }

  getDailyBest(dateKey) {
    return this.data.daily.best[dateKey] || 0;
  }

  // ---------- Changes (each one writes once) ----------

  setMuted(muted) {
    this.data.muted = Boolean(muted);
    this.save();
  }

  // Remembered now, written with the next save
  setLast(mode, stageId = null) {
    this.data.lastMode = mode;
    if (stageId) this.data.lastStage = stageId;
  }

  // Returns false when the level is maxed or too expensive
  buyUpgrade(id, cost) {
    const { upgrades } = this.data;
    if (cost === null || this.data.sats < cost || upgrades[id] >= MAX_LEVEL) return false;
    this.data.sats -= cost;
    upgrades[id]++;
    this.save();
    return true;
  }

  // One call per run, for every mode.
  // result: { mode, key, distance, score, sats, stars, time, starSats }
  // Returns what changed: { newBestDistance, newBestScore, previousBest, best..., newStars, ... }
  recordRun(result) {
    const { data } = this;
    const distance = whole(result.distance, MAX_DISTANCE);
    const score = whole(result.score, MAX_SCORE);
    const out = {
      previousBest: 0,
      bestDistance: distance,
      bestScore: score,
      newBestDistance: false,
      newBestScore: false,
      newStars: [false, false, false],
      starSats: 0,
      streakBonus: 0,
      streak: data.daily.streak,
      bestTime: null,
      totalSats: 0,
    };

    if (result.mode === 'endless') {
      const prev = this.getBest(result.key);
      out.previousBest = prev.bestDistance;
      out.newBestDistance = distance > prev.bestDistance;
      out.newBestScore = score > prev.bestScore;
      out.bestDistance = Math.max(prev.bestDistance, distance);
      out.bestScore = Math.max(prev.bestScore, score);
      data.best[result.key] = { bestDistance: out.bestDistance, bestScore: out.bestScore };
    } else if (result.mode === 'story') {
      const prev = data.campaign[result.key] || { stars: [false, false, false], bestTime: null };
      const stars = prev.stars.map((had, i) => had || result.stars[i]);
      out.newStars = stars.map((has, i) => has && !prev.stars[i]);
      out.starSats = out.newStars.filter(Boolean).length * result.starSats;
      out.bestTime = prev.bestTime;
      if (result.stars[0]) {
        const time = Math.round(result.time * 100) / 100;
        out.bestTime = prev.bestTime === null ? time : Math.min(prev.bestTime, time);
      }
      if (stars.some(Boolean)) data.campaign[result.key] = { stars, bestTime: out.bestTime };
    } else {
      const { daily } = data;
      out.previousBest = this.getDailyBest(result.key);
      out.newBestDistance = distance > out.previousBest;
      out.bestDistance = Math.max(out.previousBest, distance);
      // The first run that gets going counts as today's
      if (distance >= 10) {
        const { streak, bonus } = advanceStreak(daily.lastDate, daily.streak, result.key);
        daily.lastDate = result.key;
        daily.streak = streak;
        out.streak = streak;
        out.streakBonus = bonus;
        daily.best = trimDaily({ ...daily.best, [result.key]: out.bestDistance });
      }
    }

    out.totalSats = whole(result.sats, MAX_SATS) + out.starSats + out.streakBonus;
    data.sats = Math.min(MAX_SATS, data.sats + out.totalSats);
    this.save();
    return out;
  }
}

// Reading window.localStorage itself can throw when site data is blocked
export function openBrowserStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
