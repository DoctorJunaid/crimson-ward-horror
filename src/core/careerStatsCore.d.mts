export interface CareerStats {
  totalKills: number;
  totalHeadshots: number;
  totalBreaches: number;
  soloClears: number;
  bestSoloClearSec: number | null;
  pvpWins: number;
  pvpMatches: number;
  bestStreak: number;
}

export interface SoloRunSummary {
  cleared: boolean;
  kills: number;
  headshots?: number;
  breaches: number;
  elapsedSec: number;
  maxStreak: number;
}

export interface PvpMatchSummary {
  won: boolean;
  kills: number;
  headshots: number;
  breaches: number;
  maxStreak: number;
}

export function getDefaultCareerStats(): CareerStats;
export function loadCareerStats(): CareerStats;
export function saveCareerStats(stats: CareerStats): void;
export function recordSoloRun(stats: CareerStats, run: SoloRunSummary): CareerStats;
export function recordPvpMatch(stats: CareerStats, match: PvpMatchSummary): CareerStats;
export function formatBestTime(sec: number | null): string;
