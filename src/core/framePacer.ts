/**
 * Frame pacing, real-time catch-up, hitstop cooldown gating, and non-destructive
 * adaptive resolution scaling.
 *
 * Prevents the classic fixed-timestep "slow motion" bug whenever frame times dip
 * below 20 FPS, prevents chained combat hitstop from bogging down full-auto fire,
 * and smoothly preserves 60 FPS headroom without disabling visual features.
 */

export const MAX_REALTIME_DT = 0.125; // Keep 1:1 real-time speed down to 8 FPS
export const TAB_SWITCH_DT_CAP = 0.75; // Ignore multi-second background-tab pauses without penalizing brief frame hitches
export const HITSTOP_COOLDOWN_SEC = 0.45;
export const HITSTOP_TIME_SCALE = 0.28;
export const MAX_HITSTOP_DURATION = 0.026;

export interface FrameStepResult {
  /** Real wall-clock delta clamped for tab-switch safety (1:1 time down to 8 FPS). */
  dt: number;
  /** Simulation delta passed to the 128Hz sim (applies crisp bounded hitstop only). */
  simDt: number;
  /** Next hitstop timer remaining. */
  nextHitstopTimer: number;
  /** Next hitstop cooldown remaining. */
  nextHitstopCooldown: number;
}

export function computeFrameStep(
  rawDeltaSec: number,
  hitstopTimer: number,
  hitstopCooldown: number
): FrameStepResult {
  const safeRaw = Number.isFinite(rawDeltaSec) ? rawDeltaSec : 1 / 60;
  // If tab was backgrounded (> 0.25s), resume cleanly with a single 1/60s tick rather than a jump
  const dt =
    safeRaw > TAB_SWITCH_DT_CAP
      ? 1 / 60
      : Math.max(0.0005, Math.min(MAX_REALTIME_DT, safeRaw));

  const nextHitstopCooldown = Math.max(0, hitstopCooldown - dt);
  const nextHitstopTimer = Math.max(0, hitstopTimer - dt);
  const simDt = hitstopTimer > 0 ? dt * HITSTOP_TIME_SCALE : dt;

  return {
    dt,
    simDt,
    nextHitstopTimer,
    nextHitstopCooldown,
  };
}

export function tryArmHitstop(
  requestedSec: number,
  currentTimer: number,
  currentCooldown: number
): { hitstopTimer: number; hitstopCooldown: number; triggered: boolean } {
  if (currentCooldown > 0 || requestedSec <= 0) {
    return { hitstopTimer: currentTimer, hitstopCooldown: currentCooldown, triggered: false };
  }
  const clamped = Math.min(MAX_HITSTOP_DURATION, requestedSec);
  return {
    hitstopTimer: Math.max(currentTimer, clamped),
    hitstopCooldown: HITSTOP_COOLDOWN_SEC,
    triggered: true,
  };
}

/**
 * Splits a potentially large frame delta into safe sub-steps (<= maxStep)
 * so 2nd-order camera/viewmodel springs stay rock-solid even during a 10 FPS spike
 * without running in slow motion.
 */
export function computeSpringSubsteps(dt: number, maxStep = 0.02): { count: number; stepDt: number } {
  const clamped = Math.max(0.0005, Math.min(MAX_REALTIME_DT, dt));
  const count = Math.max(1, Math.min(8, Math.ceil(clamped / maxStep)));
  return { count, stepDt: clamped / count };
}

export interface AdaptiveScalerOptions {
  minScale?: number;
  maxScale?: number;
  stepDown?: number;
  stepUp?: number;
  slowFrameMs?: number;
  fastFrameMs?: number;
  downHoldSec?: number;
  upHoldSec?: number;
}

export class AdaptiveResolutionGovernor {
  private scale = 1.0;
  private emaMs = 16.67;
  private slowAccumSec = 0;
  private fastAccumSec = 0;
  private readonly minScale: number;
  private readonly maxScale: number;
  private readonly stepDown: number;
  private readonly stepUp: number;
  private readonly slowFrameMs: number;
  private readonly fastFrameMs: number;
  private readonly downHoldSec: number;
  private readonly upHoldSec: number;

  constructor(opts: AdaptiveScalerOptions = {}) {
    this.minScale = opts.minScale ?? 0.78;
    this.maxScale = opts.maxScale ?? 1.0;
    this.stepDown = opts.stepDown ?? 0.07;
    this.stepUp = opts.stepUp ?? 0.05;
    this.slowFrameMs = opts.slowFrameMs ?? 23.5; // < ~42.5 FPS sustained
    this.fastFrameMs = opts.fastFrameMs ?? 17.5; // > ~57 FPS sustained
    this.downHoldSec = opts.downHoldSec ?? 1.5;
    this.upHoldSec = opts.upHoldSec ?? 2.6;
  }

  getScale(): number {
    return this.scale;
  }

  getSmoothedFrameMs(): number {
    return this.emaMs;
  }

  reset(): void {
    this.scale = this.maxScale;
    this.emaMs = 16.67;
    this.slowAccumSec = 0;
    this.fastAccumSec = 0;
  }

  /**
   * Feed real frame delta in milliseconds. Returns `true` only when scale changed
   * so caller never resizes WebGL render targets unnecessarily.
   */
  sample(rawFrameMs: number): boolean {
    if (!Number.isFinite(rawFrameMs) || rawFrameMs <= 0 || rawFrameMs > 250) {
      return false;
    }
    this.emaMs = this.emaMs * 0.9 + rawFrameMs * 0.1;
    const sec = rawFrameMs / 1000;

    if (this.emaMs > this.slowFrameMs && this.scale > this.minScale + 1e-4) {
      this.slowAccumSec += sec;
      this.fastAccumSec = 0;
      if (this.slowAccumSec >= this.downHoldSec) {
        this.slowAccumSec = 0;
        const next = Math.max(this.minScale, Number((this.scale - this.stepDown).toFixed(3)));
        if (Math.abs(next - this.scale) >= 0.01) {
          this.scale = next;
          return true;
        }
      }
    } else if (this.emaMs < this.fastFrameMs && this.scale < this.maxScale - 1e-4) {
      this.fastAccumSec += sec;
      this.slowAccumSec = 0;
      if (this.fastAccumSec >= this.upHoldSec) {
        this.fastAccumSec = 0;
        const next = Math.min(this.maxScale, Number((this.scale + this.stepUp).toFixed(3)));
        if (Math.abs(next - this.scale) >= 0.01) {
          this.scale = next;
          return true;
        }
      }
    } else {
      this.slowAccumSec = Math.max(0, this.slowAccumSec - sec * 0.5);
      this.fastAccumSec = Math.max(0, this.fastAccumSec - sec * 0.5);
    }

    return false;
  }
}
