import * as THREE from 'three';
import {
  ZombieAnimatorState,
  type ZombieBaseTransition,
  type ZombieClipName,
} from './zombieAnimatorState.ts';

export interface ZombieClipLibrary {
  baseClips: Map<ZombieClipName, THREE.AnimationClip>;
  additiveHitClip: THREE.AnimationClip | null;
}

const KNOWN_CLIPS: ZombieClipName[] = [
  'idle',
  'walk',
  'run',
  'crawl',
  'running_crawl',
  'attack',
  'neck_bite',
  'reaction_hit',
  'scream',
  'agonizing',
  'dying',
  'death',
];

/**
 * Indexes all packed Mixamo clips by canonical name and builds a single shared
 * additive `reaction_hit` clip via `THREE.AnimationUtils.makeClipAdditive`.
 */
export function buildZombieClipLibrary(animations: THREE.AnimationClip[]): ZombieClipLibrary {
  const baseClips = new Map<ZombieClipName, THREE.AnimationClip>();
  for (const clip of animations) {
    const low = clip.name.toLowerCase().trim();
    for (const key of KNOWN_CLIPS) {
      if (low === key || low.includes(key)) {
        if (!baseClips.has(key)) {
          baseClips.set(key, clip);
        }
      }
    }
  }

  // Fallback mapping if a custom skin only shipped a subset of clips
  const fallback = baseClips.get('walk') ?? animations[0];
  if (fallback) {
    for (const key of KNOWN_CLIPS) {
      if (!baseClips.has(key)) {
        baseClips.set(key, fallback);
      }
    }
  }

  let additiveHitClip: THREE.AnimationClip | null = null;
  const hitSrc = baseClips.get('reaction_hit');
  if (hitSrc) {
    const cloned = hitSrc.clone();
    cloned.name = 'reaction_hit_additive';
    // Strip Hips position track from additive flinch so it never doubles root height
    cloned.tracks = cloned.tracks.filter(
      (t) => !(t.name.toLowerCase().includes('hips') && t.name.endsWith('.position'))
    );
    THREE.AnimationUtils.makeClipAdditive(cloned);
    additiveHitClip = cloned;
  }

  return { baseClips, additiveHitClip };
}

/**
 * Three.js AnimationMixer driver for one infected actor, backed by the pure
 * `ZombieAnimatorState` state machine.
 */
export class ZombieAnimator {
  readonly state: ZombieAnimatorState;
  private readonly mixer: THREE.AnimationMixer;
  private readonly baseActions = new Map<ZombieClipName, THREE.AnimationAction>();
  private readonly additiveHitAction: THREE.AnimationAction | null = null;
  private currentBaseAction: THREE.AnimationAction | null = null;
  private readonly spine1: THREE.Bone | null;
  private readonly head: THREE.Bone | null;

  constructor(
    model: THREE.Object3D,
    library: ZombieClipLibrary,
    kind: number,
    phaseOffsetSec: number,
    spine1: THREE.Bone | null,
    head: THREE.Bone | null
  ) {
    this.state = new ZombieAnimatorState(kind);
    this.mixer = new THREE.AnimationMixer(model);
    this.spine1 = spine1;
    this.head = head;

    for (const [name, clip] of library.baseClips.entries()) {
      const act = this.mixer.clipAction(clip);
      this.baseActions.set(name, act);
    }

    if (library.additiveHitClip) {
      const addAct = this.mixer.clipAction(library.additiveHitClip);
      addAct.blendMode = THREE.AdditiveAnimationBlendMode;
      addAct.loop = THREE.LoopOnce;
      addAct.clampWhenFinished = false;
      addAct.setEffectiveWeight(0);
      this.additiveHitAction = addAct;
    }

    const startAction = this.baseActions.get('idle') ?? this.baseActions.get('walk') ?? null;
    if (startAction) {
      startAction.play();
      startAction.time = phaseOffsetSec % Math.max(0.25, startAction.getClip().duration);
      this.currentBaseAction = startAction;
    }
  }

  private applyTransition(tr: ZombieBaseTransition | null): void {
    if (!tr) return;
    const next = this.baseActions.get(tr.clip);
    if (!next) return;

    next.enabled = true;
    next.loop = tr.loop ? THREE.LoopRepeat : THREE.LoopOnce;
    next.clampWhenFinished = tr.clampWhenFinished;
    next.timeScale = tr.timeScale;

    if (this.currentBaseAction && this.currentBaseAction !== next) {
      next.reset();
      next.play();
      this.currentBaseAction.crossFadeTo(next, tr.fadeSec, false);
    } else if (this.currentBaseAction === next && !tr.loop) {
      next.reset();
      next.fadeIn(tr.fadeSec).play();
    } else if (!this.currentBaseAction) {
      next.reset().fadeIn(tr.fadeSec).play();
    }
    this.currentBaseAction = next;
  }

  triggerAttackStart(): void {
    const tr = this.state.onAttackStart();
    this.applyTransition(tr);
  }

  triggerHit(zone: number, hitDirX: number, hitDirZ: number, botYaw: number, mag: number): void {
    const pulse = this.state.onHit(zone, hitDirX, hitDirZ, botYaw, mag);
    if (pulse && this.additiveHitAction) {
      this.additiveHitAction.enabled = true;
      this.additiveHitAction.timeScale = pulse.timeScale;
      this.additiveHitAction.setEffectiveWeight(pulse.weight);
      this.additiveHitAction.reset().play();
    }
  }

  triggerCrippled(): void {
    const tr = this.state.onCrippled();
    this.applyTransition(tr);
  }

  triggerKilled(zone: number, hitDirX: number, hitDirZ: number, botYaw: number): void {
    const tr = this.state.onKilled(zone, hitDirX, hitDirZ, botYaw);
    if (this.additiveHitAction) {
      this.additiveHitAction.setEffectiveWeight(0);
      this.additiveHitAction.stop();
    }
    this.applyTransition(tr);
  }

  reset(): void {
    this.state.reset();
    if (this.additiveHitAction) {
      this.additiveHitAction.setEffectiveWeight(0);
      this.additiveHitAction.stop();
    }
    const idle = this.baseActions.get('idle') ?? this.baseActions.get('walk') ?? null;
    if (idle) {
      this.mixer.stopAllAction();
      idle.reset().play();
      this.currentBaseAction = idle;
    }
  }

  update(
    dt: number,
    simSpeed: number,
    simAlive: boolean,
    simCrippled: boolean
  ): { deathYawOffset: number } {
    const out = this.state.step(dt, simSpeed, simAlive, simCrippled);
    if (out.transition) {
      this.applyTransition(out.transition);
    }

    if (this.currentBaseAction) {
      this.currentBaseAction.timeScale = out.baseTimeScale;
    }
    if (this.additiveHitAction) {
      this.additiveHitAction.setEffectiveWeight(out.additiveHitWeight);
    }

    this.mixer.update(dt);

    // Subtle directional hit recoil layered cleanly onto Spine1 & Head bones
    if (out.additiveHitWeight > 0.01) {
      if (this.spine1) {
        this.spine1.rotation.x += out.spinePitchOffset;
        this.spine1.rotation.y += out.spineYawOffset;
      }
      if (this.head) {
        this.head.rotation.x += out.headPitchOffset;
      }
    }

    return { deathYawOffset: out.deathYawOffset };
  }
}
