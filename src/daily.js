// Daily Block: everyone gets the same track and the same buggy for one UTC day

export const DAILY_UPGRADE_LEVEL = 2;
const DAILY_BIOMES = ['alpine', 'desert', 'lunar'];
const DAY_MS = 86400000;

const BONUS_BASE = 50;
const BONUS_PER_DAY = 10;
const BONUS_MAX = 100;

export function utcDateKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function dayNumber(dateKey) {
  return Math.round(Date.parse(`${dateKey}T00:00:00Z`) / DAY_MS);
}

// FNV-1a, kept positive so seed offsets stay well inside 32 bits
export function dailySeed(dateKey) {
  let h = 0x811c9dc5;
  for (let i = 0; i < dateKey.length; i++) {
    h = Math.imul(h ^ dateKey.charCodeAt(i), 0x01000193);
  }
  return (h >>> 0) % 1000000007;
}

export function dailyBiome(dateKey) {
  const n = dayNumber(dateKey);
  return DAILY_BIOMES[((n % 3) + 3) % 3];
}

// Streak after playing on dateKey. bonus is 0 when today was already paid.
export function advanceStreak(lastDate, streak, dateKey) {
  if (lastDate === dateKey) return { streak, bonus: 0 };
  const consecutive = Boolean(lastDate) && dayNumber(dateKey) - dayNumber(lastDate) === 1;
  const next = consecutive ? streak + 1 : 1;
  return { streak: next, bonus: Math.min(BONUS_MAX, BONUS_BASE + BONUS_PER_DAY * (next - 1)) };
}

// "5h 12m" until the next UTC day
export function timeToNextBlock(now = Date.now()) {
  const minutes = Math.ceil((DAY_MS - (now % DAY_MS)) / 60000);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
