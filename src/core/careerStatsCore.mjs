const CAREER_STORAGE_KEY = 'axon_bodycam_career_v1';

export function getDefaultCareerStats() {
  return {
    totalKills: 0,
    totalHeadshots: 0,
    totalBreaches: 0,
    soloClears: 0,
    bestSoloClearSec: null,
    pvpWins: 0,
    pvpMatches: 0,
    bestStreak: 0,
  };
}

function toSafeCount(val, fallback = 0) {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0
    ? Math.floor(val)
    : fallback;
}

export function loadCareerStats() {
  const def = getDefaultCareerStats();
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return def;
    }
    const raw = window.localStorage.getItem(CAREER_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    return {
      totalKills: toSafeCount(parsed.totalKills, 0),
      totalHeadshots: toSafeCount(parsed.totalHeadshots, 0),
      totalBreaches: toSafeCount(parsed.totalBreaches, 0),
      soloClears: toSafeCount(parsed.soloClears, 0),
      bestSoloClearSec:
        typeof parsed.bestSoloClearSec === 'number' &&
        Number.isFinite(parsed.bestSoloClearSec) &&
        parsed.bestSoloClearSec > 0
          ? parsed.bestSoloClearSec
          : null,
      pvpWins: toSafeCount(parsed.pvpWins, 0),
      pvpMatches: toSafeCount(parsed.pvpMatches, 0),
      bestStreak: toSafeCount(parsed.bestStreak, 0),
    };
  } catch {
    return def;
  }
}

export function saveCareerStats(stats) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CAREER_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore quota errors
  }
}

export function recordSoloRun(stats, run) {
  const cleared = Boolean(run.cleared);
  const elapsed =
    typeof run.elapsedSec === 'number' && Number.isFinite(run.elapsedSec) && run.elapsedSec > 0
      ? run.elapsedSec
      : null;
  let bestSoloClearSec = stats.bestSoloClearSec;
  if (cleared && elapsed !== null) {
    bestSoloClearSec =
      bestSoloClearSec === null ? elapsed : Math.min(bestSoloClearSec, elapsed);
  }
  return {
    totalKills: stats.totalKills + toSafeCount(run.kills, 0),
    totalHeadshots: stats.totalHeadshots + toSafeCount(run.headshots, 0),
    totalBreaches: stats.totalBreaches + toSafeCount(run.breaches, 0),
    soloClears: stats.soloClears + (cleared ? 1 : 0),
    bestSoloClearSec,
    pvpWins: stats.pvpWins,
    pvpMatches: stats.pvpMatches,
    bestStreak: Math.max(stats.bestStreak, toSafeCount(run.maxStreak, 0)),
  };
}

export function recordPvpMatch(stats, match) {
  return {
    totalKills: stats.totalKills + toSafeCount(match.kills, 0),
    totalHeadshots: stats.totalHeadshots + toSafeCount(match.headshots, 0),
    totalBreaches: stats.totalBreaches + toSafeCount(match.breaches, 0),
    soloClears: stats.soloClears,
    bestSoloClearSec: stats.bestSoloClearSec,
    pvpWins: stats.pvpWins + (match.won ? 1 : 0),
    pvpMatches: stats.pvpMatches + 1,
    bestStreak: Math.max(stats.bestStreak, toSafeCount(match.maxStreak, 0)),
  };
}

export function formatBestTime(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) {
    return '--:--';
  }
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const remStr = rem < 10 ? `0${rem.toFixed(1)}` : rem.toFixed(1);
  return `${String(mins).padStart(2, '0')}:${remStr}`;
}
