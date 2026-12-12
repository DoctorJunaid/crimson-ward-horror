export interface CareerStats {
  totalKills: number;
  totalHeadshots: number;
  totalBreaches: number;
  soloClears: number;
  bestSoloClearSec: number | null;
  bestStreak: number;
  bestEndlessWave: number;
  bestEndlessScore: number;
}

export interface SoloRunSummary {
  cleared: boolean;
  kills: number;
  headshots?: number;
  breaches: number;
  elapsedSec: number;
  maxStreak: number;
}

export interface EndlessRunSummary {
  wave: number;
  score: number;
  kills: number;
  headshots?: number;
  maxCombo: number;
}

export function getDefaultCareerStats(): CareerStats;
export function loadCareerStats(): CareerStats;
export function saveCareerStats(stats: CareerStats): void;
export function recordSoloRun(stats: CareerStats, run: SoloRunSummary): CareerStats;
export function recordEndlessRun(stats: CareerStats, run: EndlessRunSummary): CareerStats;
export function formatBestTime(sec: number | null): string;
