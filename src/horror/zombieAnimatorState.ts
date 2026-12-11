export type ZombieClipName =
  | 'idle'
  | 'walk'
  | 'run'
  | 'crawl'
  | 'running_crawl'
  | 'attack'
  | 'neck_bite'
  | 'reaction_hit'
  | 'scream'
  | 'agonizing'
  | 'dying'
  | 'death';

export type ZombieAnimPhase =
  | 'idle'
  | 'walk'
  | 'run'
  | 'crawl'
  | 'attack'
  | 'dying'
  | 'dead';

export interface ZombieBaseTransition {
  clip: ZombieClipName;
  fadeSec: number;
  loop: boolean;
  clampWhenFinished: boolean;
  timeScale: number;
}

export interface ZombieAdditiveHitPulse {
  weight: number;
  timeScale: number;
  headPitchKick: number;
  spinePitchKick: number;
  spineYawKick: number;
}

export interface ZombieStepOutput {
  phase: ZombieAnimPhase;
  baseClip: ZombieClipName;
  baseTimeScale: number;
  transition: ZombieBaseTransition | null;
  additiveHitWeight: number;
  headPitchOffset: number;
  spinePitchOffset: number;
  spineYawOffset: number;
  deathYawOffset: number;
}

/**
 * Pure deterministic state machine for Mixamo-animated infected.
 * Driven strictly by sim snapshots (speed/alive/crippled) and explicit
 * FeelDirector sim events (`BotAttackStart`, `BotHit`, `BotCrippled`, `BotKilled`).
 */
export class ZombieAnimatorState {
  phase: ZombieAnimPhase = 'idle';
  baseClip: ZombieClipName = 'idle';
  baseTimeScale = 1.0;

  crippled = false;
  alive = true;

  private attackTimer = 0;
  private attackCount = 0;
  private hitStackCount = 0;
  private additiveWeight = 0;
  private headPitch = 0;
  private spinePitch = 0;
  private spineYaw = 0;
  private deathYawOffset = 0;
  private deathElapsed = 0;
  private pendingTransition: ZombieBaseTransition | null = null;
  private readonly kind: number;

  constructor(kind: number) {
    this.kind = kind;
  }

  reset(): void {
    this.phase = 'idle';
    this.baseClip = 'idle';
    this.baseTimeScale = 1.0;
    this.crippled = false;
    this.alive = true;
    this.attackTimer = 0;
    this.attackCount = 0;
    this.hitStackCount = 0;
    this.additiveWeight = 0;
    this.headPitch = 0;
    this.spinePitch = 0;
    this.spineYaw = 0;
    this.deathYawOffset = 0;
    this.deathElapsed = 0;
    this.pendingTransition = {
      clip: 'idle',
      fadeSec: 0.15,
      loop: true,
      clampWhenFinished: false,
      timeScale: 1.0,
    };
  }

  onAttackStart(): ZombieBaseTransition | null {
    if (!this.alive) return null;
    this.attackCount++;
    this.phase = 'attack';
    // Alternate standard slash/lunge with vicious neck bite for Stalkers & Brutes
    const useBite = !this.crippled && (this.kind === 1 || (this.kind === 2 && this.attackCount % 2 === 0));
    const clip: ZombieClipName = useBite ? 'neck_bite' : 'attack';
    const timeScale = this.kind === 1 ? 1.45 : this.kind === 2 ? 1.1 : 1.25;
    this.attackTimer = this.kind === 1 ? 0.72 : 0.92;
    this.baseClip = clip;
    this.baseTimeScale = timeScale;
    this.pendingTransition = {
      clip,
      fadeSec: 0.12,
      loop: false,
      clampWhenFinished: false,
      timeScale,
    };
    return this.pendingTransition;
  }

  /**
   * Stacks an additive hit reaction driven by `SimEvKind.BotHit`.
   * zone: 1 = body, 2 = head, 3 = legs.
   */
  onHit(
    zone: number,
    hitDirX: number,
    hitDirZ: number,
    botYaw: number,
    mag: number
  ): ZombieAdditiveHitPulse | null {
    if (!this.alive) return null;

    const fwdX = Math.sin(botYaw);
    const fwdZ = Math.cos(botYaw);
    const rightX = Math.cos(botYaw);
    const rightZ = -Math.sin(botYaw);

    const len = Math.hypot(hitDirX, hitDirZ) || 1;
    const nx = hitDirX / len;
    const nz = hitDirZ / len;
    const frontDot = nx * fwdX + nz * fwdZ; // negative when shot from the front
    const rightDot = nx * rightX + nz * rightZ;

    this.hitStackCount = Math.min(4, this.hitStackCount + 1);
    const clampedMag = Math.max(0.35, Math.min(1.6, mag));
    const zoneBoost = zone === 2 ? 1.25 : zone === 3 ? 0.85 : 1.0;

    // Stacked additive clip weight saturates cleanly without popping
    this.additiveWeight = Math.min(
      0.98,
      Math.max(this.additiveWeight * 0.65 + 0.45 * clampedMag * zoneBoost, 0.45)
    );

    const pitchSign = frontDot <= 0 ? -1 : 1; // bullet traveling into chest whips head/torso back
    const headPitchKick = (zone === 2 ? 0.62 : 0.22) * pitchSign * clampedMag;
    const spinePitchKick = (zone === 1 ? 0.34 : zone === 2 ? 0.2 : 0.14) * pitchSign * clampedMag;
    const spineYawKick = rightDot * (zone === 2 ? 0.28 : 0.38) * clampedMag;

    this.headPitch = Math.max(-0.9, Math.min(0.9, this.headPitch * 0.4 + headPitchKick));
    this.spinePitch = Math.max(-0.55, Math.min(0.55, this.spinePitch * 0.4 + spinePitchKick));
    this.spineYaw = Math.max(-0.55, Math.min(0.55, this.spineYaw * 0.4 + spineYawKick));

    return {
      weight: this.additiveWeight,
      timeScale: 1.35 + Math.min(0.45, this.hitStackCount * 0.1),
      headPitchKick,
      spinePitchKick,
      spineYawKick,
    };
  }

  onCrippled(): ZombieBaseTransition | null {
    if (!this.alive || this.crippled) return null;
    this.crippled = true;
    this.attackTimer = 0;
    this.phase = 'crawl';
    this.baseClip = 'crawl';
    this.baseTimeScale = 1.0;
    this.pendingTransition = {
      clip: 'crawl',
      fadeSec: 0.24,
      loop: true,
      clampWhenFinished: false,
      timeScale: 1.0,
    };
    return this.pendingTransition;
  }

  onKilled(zone: number, hitDirX: number, hitDirZ: number, botYaw: number): ZombieBaseTransition {
    this.alive = false;
    this.attackTimer = 0;
    this.phase = 'dying';
    this.deathElapsed = 0;
    this.additiveWeight = 0;

    const fwdX = Math.sin(botYaw);
    const fwdZ = Math.cos(botYaw);
    const rightX = Math.cos(botYaw);
    const rightZ = -Math.sin(botYaw);
    const len = Math.hypot(hitDirX, hitDirZ) || 1;
    const nx = hitDirX / len;
    const nz = hitDirZ / len;
    const frontDot = nx * fwdX + nz * fwdZ;
    const rightDot = nx * rightX + nz * rightZ;

    // Directional clip choice: frontal/heavy hits throw corpse backward (`death`),
    // flanking/head/crippled kills fold down (`dying`).
    const clip: ZombieClipName =
      !this.crippled && (frontDot < -0.15 || zone === 1) ? 'death' : 'dying';
    this.deathYawOffset = Math.max(-0.32, Math.min(0.32, rightDot * 0.28));
    this.baseClip = clip;
    this.baseTimeScale = zone === 2 ? 1.15 : 1.0;
    this.pendingTransition = {
      clip,
      fadeSec: 0.16,
      loop: false,
      clampWhenFinished: true,
      timeScale: this.baseTimeScale,
    };
    return this.pendingTransition;
  }

  step(dt: number, simSpeed: number, simAlive: boolean, simCrippled: boolean): ZombieStepOutput {
    const safeDt = Math.max(0, Math.min(0.1, dt));

    // Reconcile alive/crippled state if reset or killed outside event (e.g. explosion)
    if (!simAlive && this.alive) {
      this.onKilled(1, 0, -1, 0);
    } else if (simAlive && !this.alive) {
      this.reset();
    }
    if (simAlive && simCrippled && !this.crippled) {
      this.onCrippled();
    }

    // Decay additive flinch & directional bone impulses exponentially
    const decay = Math.exp(-7.5 * safeDt);
    this.additiveWeight *= Math.exp(-4.2 * safeDt);
    if (this.additiveWeight < 0.02) {
      this.additiveWeight = 0;
      this.hitStackCount = 0;
    }
    this.headPitch *= decay;
    this.spinePitch *= decay;
    this.spineYaw *= decay;

    if (!this.alive) {
      this.deathElapsed += safeDt;
      if (this.deathElapsed > 2.6) {
        this.phase = 'dead';
      }
      const tr = this.pendingTransition;
      this.pendingTransition = null;
      return {
        phase: this.phase,
        baseClip: this.baseClip,
        baseTimeScale: this.baseTimeScale,
        transition: tr,
        additiveHitWeight: 0,
        headPitchOffset: this.headPitch,
        spinePitchOffset: this.spinePitch,
        spineYawOffset: this.spineYaw,
        deathYawOffset: this.deathYawOffset,
      };
    }

    if (this.phase === 'attack') {
      this.attackTimer = Math.max(0, this.attackTimer - safeDt);
      if (this.attackTimer > 0) {
        const tr = this.pendingTransition;
        this.pendingTransition = null;
        return {
          phase: this.phase,
          baseClip: this.baseClip,
          baseTimeScale: this.baseTimeScale,
          transition: tr,
          additiveHitWeight: this.additiveWeight,
          headPitchOffset: this.headPitch,
          spinePitchOffset: this.spinePitch,
          spineYawOffset: this.spineYaw,
          deathYawOffset: 0,
        };
      }
    }

    // Speed-synced locomotion state selection (`idle` / `walk` / `run` / `crawl`)
    let desiredPhase: ZombieAnimPhase;
    let desiredClip: ZombieClipName;
    let desiredScale: number;

    if (this.crippled) {
      desiredPhase = 'crawl';
      desiredClip = simSpeed > 1.05 ? 'running_crawl' : 'crawl';
      const refSpeed = desiredClip === 'running_crawl' ? 1.6 : 0.85;
      desiredScale = simSpeed > 0.08 ? Math.max(0.45, Math.min(1.5, simSpeed / refSpeed)) : 0.2;
    } else if (simSpeed < 0.22) {
      desiredPhase = 'idle';
      desiredClip = 'idle';
      desiredScale = this.kind === 2 ? 0.85 : 1.0;
    } else if (simSpeed < 2.35) {
      desiredPhase = 'walk';
      desiredClip = 'walk';
      const strideRef = this.kind === 2 ? 1.15 : 1.38;
      desiredScale = Math.max(0.55, Math.min(1.85, simSpeed / strideRef));
    } else {
      desiredPhase = 'run';
      desiredClip = 'run';
      const strideRef = this.kind === 1 ? 3.5 : 3.0;
      desiredScale = Math.max(0.75, Math.min(1.75, simSpeed / strideRef));
    }

    if (desiredClip !== this.baseClip) {
      const fadeSec =
        this.phase === 'attack'
          ? 0.16
          : desiredPhase === 'run' || this.phase === 'run'
            ? 0.2
            : 0.26;
      this.phase = desiredPhase;
      this.baseClip = desiredClip;
      this.baseTimeScale = desiredScale;
      this.pendingTransition = {
        clip: desiredClip,
        fadeSec,
        loop: true,
        clampWhenFinished: false,
        timeScale: desiredScale,
      };
    } else {
      this.phase = desiredPhase;
      this.baseTimeScale = desiredScale;
    }

    const tr = this.pendingTransition;
    this.pendingTransition = null;
    return {
      phase: this.phase,
      baseClip: this.baseClip,
      baseTimeScale: this.baseTimeScale,
      transition: tr,
      additiveHitWeight: this.additiveWeight,
      headPitchOffset: this.headPitch,
      spinePitchOffset: this.spinePitch,
      spineYawOffset: this.spineYaw,
      deathYawOffset: 0,
    };
  }
}
