import { computeMobileTouchLookDelta } from '../core/mobileViewport.ts';
import type { GraphicsPreset } from '../engine/presets.ts';

export interface InputCallbacks {
  onFire(): void;
  onReload(): void;
  onInteract(): void;
  onToggleFlashlight(): void;
  onToggleMapExpand(): void;
  onToggleJournal(): void;
  onToggleKit(): void;
  onArmorPlate(): void;
  onThrowGrenade(): void;
  onMelee(): void;
  onQuickTurn(): void;
  onToggleIncendiary(): void;
  onInspect(): void;
  onSwitchWeapon(kind: 0 | 1 | 2 | 3): void;
  onCycleWeapon(delta: 1 | -1): void;
  onRestart(): void;
  onUnstuck(): void;
  onPreset(preset: GraphicsPreset): void;
  onLockChange(locked: boolean): void;
}

export class TacticalInput {
  private readonly keys = new Set<string>();
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private accumDx = 0;
  private accumDy = 0;
  private locked = false;
  private virtualLocked = false;

  private baseSens = 0.0021;
  private adsMult = 0.65;
  private adsToggleMode = false;
  private crouchToggleMode = true;
  private invertY = false;
  private adsToggled = false;
  private crouchToggled = false;
  private lastWheelMs = 0;
  private lockedAtMs = 0;
  private suppressLeanRightUntil = 0;

  // Multi-touch PUBG Mobile input state
  private touchForward = 0;
  private touchStrafe = 0;
  private touchSprint = false;
  private touchCrouch = false;
  private touchJump = false;
  private touchAds = false;
  private touchFireLeft = false;
  private touchFireRight = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: InputCallbacks
  ) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('wheel', this.handleWheel, { passive: true });
    window.addEventListener('contextmenu', this.handleContextMenu);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  setSensitivity(mult: number, adsMult: number): void {
    this.baseSens = 0.0021 * Math.max(0.2, Math.min(3.5, mult));
    this.adsMult = Math.max(0.2, Math.min(1.5, adsMult));
  }

  setInputPrefs(opts: { adsToggle: boolean; crouchToggle: boolean; invertY: boolean }): void {
    this.adsToggleMode = opts.adsToggle;
    this.crouchToggleMode = opts.crouchToggle;
    this.invertY = opts.invertY;
    if (!opts.adsToggle) this.adsToggled = false;
    if (!opts.crouchToggle) this.crouchToggled = false;
  }

  requestLock(): void {
    const req = this.canvas.requestPointerLock as unknown as (
      opts?: { unadjustedMovement?: boolean }
    ) => Promise<void> | void;

    try {
      const maybePromise = req.call(this.canvas, { unadjustedMovement: true });
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          this.canvas.requestPointerLock();
        });
      }
    } catch {
      this.canvas.requestPointerLock();
    }
  }

  releaseLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
  }

  suppressRightLean(durationMs = 260): void {
    this.suppressLeanRightUntil = performance.now() + durationMs;
  }

  setVirtualLock(enabled: boolean): void {
    this.virtualLocked = enabled;
    if (!enabled) {
      this.resetTouchState();
    }
  }

  setTouchMove(forward: number, strafe: number, sprint: boolean): void {
    this.touchForward = Math.max(-1, Math.min(1, forward));
    this.touchStrafe = Math.max(-1, Math.min(1, strafe));
    this.touchSprint = sprint;
    if (sprint && this.touchForward > 0.25 && !this.touchCrouch) {
      this.touchAds = false;
    }
  }

  addTouchLook(dx: number, dy: number): void {
    if (!this.locked && !this.virtualLocked) return;
    const { outDx, outDy } = computeMobileTouchLookDelta(dx, dy, window.innerWidth || 844);
    this.accumDx += outDx;
    this.accumDy += outDy;
  }

  setTouchFire(channel: 'left' | 'right', down: boolean): void {
    const prev = this.touchFireLeft || this.touchFireRight;
    if (channel === 'left') this.touchFireLeft = down;
    else this.touchFireRight = down;
    if (down && !prev && (this.locked || this.virtualLocked)) {
      this.callbacks.onFire();
    }
  }

  toggleTouchAds(): boolean {
    this.touchAds = !this.touchAds;
    return this.touchAds;
  }

  isTouchAds(): boolean {
    return this.touchAds;
  }

  toggleTouchCrouch(): boolean {
    this.touchCrouch = !this.touchCrouch;
    return this.touchCrouch;
  }

  isTouchCrouch(): boolean {
    return this.touchCrouch;
  }

  setTouchJump(down: boolean): void {
    this.touchJump = down;
    if (down) this.touchCrouch = false;
  }

  resetTouchState(): void {
    this.touchForward = 0;
    this.touchStrafe = 0;
    this.touchSprint = false;
    this.touchCrouch = false;
    this.touchJump = false;
    this.touchAds = false;
    this.touchFireLeft = false;
    this.touchFireRight = false;
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
  }

  isLocked(): boolean {
    return this.locked || this.virtualLocked;
  }

  isTriggerHeld(): boolean {
    return (this.locked || this.virtualLocked) && (this.mouseLeftDown || this.touchFireLeft || this.touchFireRight);
  }

  consumeFrameInput(): {
    forward: number;
    strafe: number;
    sprint: boolean;
    crouch: boolean;
    jump: boolean;
    ads: boolean;
    lean: number;
    dyaw: number;
    dpitch: number;
  } {
    const keyForward =
      (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const keyStrafe =
      (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const forward = Math.abs(this.touchForward) > 0.04 ? this.touchForward : keyForward;
    const strafe = Math.abs(this.touchStrafe) > 0.04 ? this.touchStrafe : keyStrafe;
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint;
    const crouchHeld =
      this.keys.has('KeyC') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight');
    const crouch = (this.crouchToggleMode ? this.crouchToggled : crouchHeld) || this.touchCrouch;
    const jump = this.keys.has('Space') || this.touchJump;
    const allowRightLean = performance.now() >= this.suppressLeanRightUntil;
    const lean =
      (this.keys.has('KeyE') && allowRightLean ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);

    if (sprint && forward > 0.1 && !crouch) {
      this.adsToggled = false;
      this.touchAds = false;
    }

    const desktopAds = this.locked && (this.adsToggleMode ? this.adsToggled : this.mouseRightDown);
    const ads = desktopAds || ((this.locked || this.virtualLocked) && this.touchAds);
    const sens = ads ? this.baseSens * this.adsMult : this.baseSens;
    const dyaw = -this.accumDx * sens;
    const dpitch = (this.invertY ? 1 : -1) * this.accumDy * sens;
    this.accumDx = 0;
    this.accumDy = 0;

    return {
      forward,
      strafe,
      sprint,
      crouch,
      jump,
      ads,
      lean,
      dyaw,
      dpitch,
    };
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) this.callbacks.onToggleJournal();
      return;
    }

    this.keys.add(e.code);
    if (e.repeat) return;

    if (
      this.crouchToggleMode &&
      (e.code === 'KeyC' || e.code === 'ControlLeft' || e.code === 'ControlRight')
    ) {
      this.crouchToggled = !this.crouchToggled;
    } else if (e.code === 'Space') {
      this.crouchToggled = false;
    }

    if (document.body.classList.contains('safe-modal-open')) {
      return;
    }

    if (e.code === 'KeyR') this.callbacks.onReload();
    else if (e.code === 'KeyE') this.callbacks.onInteract();
    else if (e.code === 'KeyF') this.callbacks.onToggleFlashlight();
    else if (e.code === 'KeyM') this.callbacks.onToggleMapExpand();
    else if (e.code === 'KeyJ') this.callbacks.onToggleJournal();
    else if (e.code === 'KeyB') this.callbacks.onToggleKit();
    else if (e.code === 'KeyV') this.callbacks.onArmorPlate();
    else if (e.code === 'KeyG') this.callbacks.onThrowGrenade();
    else if (e.code === 'KeyT') this.callbacks.onMelee();
    else if (e.code === 'KeyX') this.callbacks.onQuickTurn();
    else if (e.code === 'KeyH') this.callbacks.onToggleIncendiary();
    else if (e.code === 'KeyI') this.callbacks.onInspect();
    else if (e.code === 'KeyU') this.callbacks.onUnstuck();
    else if (e.code === 'KeyK') this.callbacks.onRestart();
    else if (e.code === 'Digit1') this.callbacks.onSwitchWeapon(0);
    else if (e.code === 'Digit2') this.callbacks.onSwitchWeapon(1);
    else if (e.code === 'Digit3') this.callbacks.onSwitchWeapon(2);
    else if (e.code === 'Digit4') this.callbacks.onSwitchWeapon(3);
    else if (e.code === 'F1') {
      e.preventDefault();
      this.callbacks.onPreset('Photoreal');
    } else if (e.code === 'F2') {
      e.preventDefault();
      this.callbacks.onPreset('High');
    } else if (e.code === 'F3') {
      e.preventDefault();
      this.callbacks.onPreset('Fast');
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Tab') {
      e.preventDefault();
      return;
    }
    this.keys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent) => {
    if (!this.locked || performance.now() - this.lockedAtMs < 70) return;
    this.accumDx += Math.max(-180, Math.min(180, e.movementX));
    this.accumDy += Math.max(-180, Math.min(180, e.movementY));
  };

  private handleMouseDown = (e: MouseEvent) => {
    if (!this.locked && !this.virtualLocked) return;
    if (e.button === 0) {
      this.mouseLeftDown = true;
      this.callbacks.onFire();
    } else if (e.button === 2) {
      if (this.adsToggleMode) {
        this.adsToggled = !this.adsToggled;
      } else {
        this.mouseRightDown = true;
      }
    } else if (e.button === 1) {
      e.preventDefault();
      this.callbacks.onMelee();
    }
  };

  private handleWheel = (e: WheelEvent) => {
    if (!this.locked) return;
    const now = performance.now();
    if (now - this.lastWheelMs < 120) return;
    if (Math.abs(e.deltaY) >= 4) {
      this.lastWheelMs = now;
      this.callbacks.onCycleWeapon(e.deltaY > 0 ? 1 : -1);
    }
  };

  private handleMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mouseLeftDown = false;
    else if (e.button === 2) this.mouseRightDown = false;
  };

  private handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private handlePointerLockChange = () => {
    this.locked = document.pointerLockElement === this.canvas;
    if (this.locked) {
      this.lockedAtMs = performance.now();
      this.accumDx = 0;
      this.accumDy = 0;
    } else {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.adsToggled = false;
      this.crouchToggled = false;
      this.keys.clear();
    }
    this.callbacks.onLockChange(this.locked);
  };

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }
}
