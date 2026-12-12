/**
 * Pure deterministic Phase 6 Survival Debrief grading (Rank S / A / B / C / D)
 * and tactical commendation titles for CRIMSON WARD — Chapter I.
 *
 * Zero DOM dependencies for fast Node unit testing.
 */

export type SurvivalRank = 'S' | 'A' | 'B' | 'C' | 'D';

export interface RunDebriefInput {
  readonly extracted: boolean;
  readonly elapsedSec: number;
  readonly kills: number;
  readonly headshots: number;
  readonly tapesRecovered: number;
  readonly totalTapes: number;
  readonly bossDefeated: boolean;
  readonly nightmareMode: boolean;
}

export interface RunDebriefResult {
  readonly rank: SurvivalRank;
  readonly score: number;
  readonly title: string;
  readonly accuracyTag: string;
}

/**
 * Evaluates a completed Chapter I run into a survival-horror rank (`S` through `D`)
 * rewarding fast extraction, Subject Zero boss defeat, cranial precision, tapes, and Nightmare clears.
 */
export function evaluateSurvivalDebrief(input: RunDebriefInput): RunDebriefResult {
  const safeKills = Math.max(0, Math.floor(input.kills || 0));
  const safeHeadshots = Math.max(0, Math.min(safeKills, Math.floor(input.headshots || 0)));
  const safeTapes = Math.max(0, Math.min(Math.max(1, input.totalTapes || 5), Math.floor(input.tapesRecovered || 0)));
  const safeTime = Math.max(1, Number.isFinite(input.elapsedSec) ? input.elapsedSec : 600);

  const headRatio = safeKills > 0 ? safeHeadshots / safeKills : 0;

  let score = 0;
  if (input.extracted) score += 450;
  // Speed bonus: up to 240 pts for fast escapes (< 6 min), tapering smoothly down to 40 pts
  const timeBonus = Math.round(Math.max(40, Math.min(240, 260 - Math.max(0, safeTime - 240) * 0.45)));
  score += input.extracted ? timeBonus : Math.round(timeBonus * 0.25);

  score += Math.min(220, safeKills * 8);
  score += Math.round(headRatio * 140);
  score += safeTapes * 45;
  if (input.bossDefeated) score += 220;
  if (input.nightmareMode) score += 160;

  let rank: SurvivalRank;
  if (!input.extracted) {
    rank = score >= 420 ? 'C' : 'D';
  } else if (score >= 1060) {
    rank = 'S';
  } else if (score >= 860) {
    rank = 'A';
  } else if (score >= 680) {
    rank = 'B';
  } else if (score >= 520) {
    rank = 'C';
  } else {
    rank = 'D';
  }

  let title: string;
  if (!input.extracted) {
    title = input.bossDefeated ? 'FALLEN WARDEN SLAYER' : 'LOST TO ST. JUDE';
  } else if (rank === 'S' && input.bossDefeated) {
    title = input.nightmareMode ? 'NIGHTMARE APEX SURVIVOR' : 'MORGUE WARDEN SLAYER';
  } else if (rank === 'S' || rank === 'A') {
    title = safeTapes >= (input.totalTapes || 5) ? 'ARCHIVE INVESTIGATOR' : 'TACTICAL SURVIVOR';
  } else if (rank === 'B') {
    title = 'FIELD OPERATIVE';
  } else {
    title = 'NARROW ESCAPE';
  }

  const headPct = Math.round(headRatio * 100);
  const accuracyTag = `${headPct}% CRANIAL`;

  return { rank, score, title, accuracyTag };
}
