export type ViewmodelClipName = 'Draw' | 'Fire' | 'Reload' | 'Reload_Empty' | 'Holster';

export type ViewmodelAnimMode = 'ready' | 'draw' | 'fire' | 'reload' | 'holster';

export interface ViewmodelAnimCommand {
  clip: ViewmodelClipName;
  fadeSec: number;
  timeScale: number;
  holdAtEnd: boolean;
  restart: boolean;
}

export interface ViewmodelAnimatorSnapshot {
  mode: ViewmodelAnimMode;
  activeKind: 0 | 1 | 2 | 3;
  pendingKind: (0 | 1 | 2 | 3) | null;
  activeClip: ViewmodelClipName;
  stateTimer: number;
}

const CLIP_DURATIONS_SEC: Record<ViewmodelClipName, number> = {
  Draw: 1.03,
  Fire: 0.32,
  Reload: 2.15,
  Reload_Empty: 2.35,
  Holster: 0.24,
};

/**
 * Pure deterministic state machine governing rigged FPS arm/weapon clips
 * (`Draw`, `Fire`, `Reload`, `Reload_Empty`, `Holster`) driven by FeelDirector
 * and weapon-slot requests.
 */
export class ViewmodelAnimatorState {
  mode: ViewmodelAnimMode = 'draw';
  activeKind: 0 | 1 | 2 | 3 = 0;
  pendingKind: (0 | 1 | 2 | 3) | null = null;
  activeClip: ViewmodelClipName = 'Draw';
  stateTimer = 0.55;

  private clipDurations: Record<ViewmodelClipName, number>;

  constructor(durations?: Partial<Record<ViewmodelClipName, number>>) {
    this.clipDurations = {
      ...CLIP_DURATIONS_SEC,
      ...durations,
    };
  }

  getSnapshot(): ViewmodelAnimatorSnapshot {
    return {
      mode: this.mode,
      activeKind: this.activeKind,
      pendingKind: this.pendingKind,
      activeClip: this.activeClip,
      stateTimer: this.stateTimer,
    };
  }

  onInitialEquip(kind: number): ViewmodelAnimCommand {
    const k = Math.max(0, Math.min(3, kind | 0)) as 0 | 1 | 2 | 3;
    this.activeKind = k;
    this.pendingKind = null;
    this.mode = 'draw';
    this.activeClip = 'Draw';
    this.stateTimer = Math.min(0.75, this.clipDurations.Draw);
    return {
      clip: 'Draw',
      fadeSec: 0.04,
      timeScale: 1.35,
      holdAtEnd: true,
      restart: true,
    };
  }

  onWeaponSwitch(nextKind: number): ViewmodelAnimCommand | null {
    const k = Math.max(0, Math.min(3, nextKind | 0)) as 0 | 1 | 2 | 3;
    if (k === this.activeKind && this.pendingKind === null) {
      return null;
    }
    if (k === this.pendingKind && this.mode === 'holster') {
      return null;
    }
    this.pendingKind = k;
    this.mode = 'holster';
    this.activeClip = 'Holster';
    this.stateTimer = 0.14;
    return {
      clip: 'Holster',
      fadeSec: 0.05,
      timeScale: 3.1,
      holdAtEnd: true,
      restart: true,
    };
  }

  onShot(weaponKind: number): ViewmodelAnimCommand {
    const k = Math.max(0, Math.min(3, weaponKind | 0)) as 0 | 1 | 2 | 3;
    this.activeKind = k;
    this.pendingKind = null;
    this.mode = 'fire';
    this.activeClip = 'Fire';
    const timeScale = k === 2 ? 0.72 : k === 3 ? 0.92 : k === 1 ? 1.65 : 1.5;
    this.stateTimer = Math.min(0.55, this.clipDurations.Fire / timeScale);
    return {
      clip: 'Fire',
      fadeSec: 0.02,
      timeScale,
      holdAtEnd: true,
      restart: true,
    };
  }

  onReload(wasEmpty: boolean, simReloadDurationSec = 2.1): ViewmodelAnimCommand {
    this.pendingKind = null;
    this.mode = 'reload';
    const clip: ViewmodelClipName = wasEmpty ? 'Reload_Empty' : 'Reload';
    this.activeClip = clip;
    const rawDur = Math.max(0.5, this.clipDurations[clip]);
    const targetDur = Math.max(0.8, simReloadDurationSec);
    const timeScale = Math.max(0.65, Math.min(2.4, rawDur / targetDur));
    this.stateTimer = targetDur;
    return {
      clip,
      fadeSec: 0.08,
      timeScale,
      holdAtEnd: true,
      restart: true,
    };
  }

  step(dt: number, isSimReloading: boolean): {
    swapVisualKindTo: (0 | 1 | 2 | 3) | null;
    command: ViewmodelAnimCommand | null;
  } {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    if (this.stateTimer > 0) {
      this.stateTimer = Math.max(0, this.stateTimer - safeDt);
    }

    if (this.mode === 'holster' && this.stateTimer <= 0) {
      const next = this.pendingKind ?? this.activeKind;
      this.activeKind = next;
      this.pendingKind = null;
      this.mode = 'draw';
      this.activeClip = 'Draw';
      this.stateTimer = 0.34;
      return {
        swapVisualKindTo: next,
        command: {
          clip: 'Draw',
          fadeSec: 0.05,
          timeScale: 2.0,
          holdAtEnd: true,
          restart: true,
        },
      };
    }

    if (this.mode === 'reload' && !isSimReloading && this.stateTimer <= 0) {
      this.mode = 'ready';
    } else if ((this.mode === 'draw' || this.mode === 'fire') && this.stateTimer <= 0) {
      this.mode = 'ready';
    }

    return { swapVisualKindTo: null, command: null };
  }
}
