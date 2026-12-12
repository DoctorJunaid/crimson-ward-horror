import { computeMobileJoystickAxes } from '../core/mobileViewport.ts';
import type { TacticalInput } from './input.ts';

export interface MobileControlCallbacks {
  onReload(): void;
  onInteract(): void;
  onToggleFlashlight(): void;
  onToggleMap(): void;
  onToggleKit(): void;
  onHeal(): void;
  onGrenade(): void;
  onMelee(): void;
  onQuickTurn(): void;
  onSwitchWeapon(kind: 0 | 1 | 2 | 3): void;
  onPause(): void;
  onToggleFullscreen(): void;
}

/**
 * PUBG Mobile-style multi-touch controller:
 * - Dynamic floating left joystick with upward auto-sprint threshold
 * - Right-half full-area touch-look drag pad
 * - Primary right FIRE button with simultaneous aim-while-firing drag
 * - Left-side secondary FIRE trigger for two-thumb / claw play
 * - Ergonomic ADS, Jump, Crouch, Reload, Melee, Heal, Frag, Lamp, Map, Pause, and Weapon Tray
 */
export class MobileTouchControls {
  private readonly root: HTMLElement;
  private readonly movePad: HTMLElement;
  private readonly joyRing: HTMLElement;
  private readonly joyKnob: HTMLElement;
  private readonly sprintLockEl: HTMLElement;
  private readonly lookPad: HTMLElement;
  private readonly firePrimaryBtn: HTMLButtonElement;
  private readonly fireLeftBtn: HTMLButtonElement;
  private readonly adsBtn: HTMLButtonElement;
  private readonly crouchBtn: HTMLButtonElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly reloadBtn: HTMLButtonElement;
  private readonly meleeBtn: HTMLButtonElement;
  private readonly healBtn: HTMLButtonElement;
  private readonly fragBtn: HTMLButtonElement;
  private readonly healCntEl: HTMLElement;
  private readonly fragCntEl: HTMLElement;
  private readonly lampBtn: HTMLButtonElement;
  private readonly mapBtn: HTMLButtonElement;
  private readonly kitBtn: HTMLButtonElement | null;
  private readonly kitCntEl: HTMLElement | null;
  private readonly quickTurnBtn: HTMLButtonElement | null;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly fsBtn: HTMLButtonElement | null;
  private readonly useBtn: HTMLButtonElement;
  private readonly useLabelEl: HTMLElement;
  private readonly weaponBtns: HTMLButtonElement[];

  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private readonly joyMaxRadius = 40;

  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  private fireRightPointerId: number | null = null;
  private fireRightLastX = 0;
  private fireRightLastY = 0;

  private fireLeftPointerId: number | null = null;
  private enabled = false;

  constructor(
    private readonly input: TacticalInput,
    private readonly callbacks: MobileControlCallbacks
  ) {
    this.root = document.getElementById('mobile-controls')!;
    this.movePad = document.getElementById('touch-move-pad')!;
    this.joyRing = document.getElementById('touch-joy-ring')!;
    this.joyKnob = document.getElementById('touch-joy-knob')!;
    this.sprintLockEl = document.getElementById('touch-sprint-lock')!;
    this.lookPad = document.getElementById('touch-look-pad')!;

    this.firePrimaryBtn = document.getElementById('mob-fire-btn') as HTMLButtonElement;
    this.fireLeftBtn = document.getElementById('mob-fire-left') as HTMLButtonElement;
    this.adsBtn = document.getElementById('mob-ads-btn') as HTMLButtonElement;
    this.crouchBtn = document.getElementById('mob-crouch-btn') as HTMLButtonElement;
    this.jumpBtn = document.getElementById('mob-jump-btn') as HTMLButtonElement;
    this.reloadBtn = document.getElementById('mob-reload-btn') as HTMLButtonElement;
    this.meleeBtn = document.getElementById('mob-melee-btn') as HTMLButtonElement;
    this.healBtn = document.getElementById('mob-heal-btn') as HTMLButtonElement;
    this.fragBtn = document.getElementById('mob-frag-btn') as HTMLButtonElement;
    this.healCntEl = document.getElementById('mob-heal-cnt')!;
    this.fragCntEl = document.getElementById('mob-frag-cnt')!;
    this.lampBtn = document.getElementById('mob-lamp-btn') as HTMLButtonElement;
    this.mapBtn = document.getElementById('mob-map-btn') as HTMLButtonElement;
    this.kitBtn = document.getElementById('mob-kit-btn') as HTMLButtonElement | null;
    this.kitCntEl = document.getElementById('mob-kit-cnt');
    this.quickTurnBtn = document.getElementById('mob-turn180-btn') as HTMLButtonElement | null;
    this.pauseBtn = document.getElementById('mob-pause-btn') as HTMLButtonElement;
    this.fsBtn = document.getElementById('mob-fs-btn') as HTMLButtonElement | null;
    this.useBtn = document.getElementById('mob-use-btn') as HTMLButtonElement;
    this.useLabelEl = document.getElementById('mob-use-label')!;
    this.weaponBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.mob-wslot'));

    this.bindJoystick();
    this.bindLookPad();
    this.bindActionButtons();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    document.body.classList.toggle('touch-mode', enabled);
    this.root.classList.toggle('hidden', !enabled);
    if (!enabled) {
      this.resetAll();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  resetAll(): void {
    this.joyPointerId = null;
    this.lookPointerId = null;
    this.fireRightPointerId = null;
    this.fireLeftPointerId = null;
    this.joyRing.classList.remove('active');
    this.joyRing.style.left = '';
    this.joyRing.style.top = '';
    this.joyRing.style.bottom = '';
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.sprintLockEl.classList.remove('visible', 'locked');
    this.firePrimaryBtn.classList.remove('pressed');
    this.fireLeftBtn.classList.remove('pressed');
    this.adsBtn.classList.remove('active');
    this.crouchBtn.classList.remove('active');
    this.input.resetTouchState();
  }

  syncHud(state: {
    weaponKind: number;
    syringes: number;
    grenades: number;
    flashlightOn: boolean;
    interactPrompt: string | null;
    scrap?: number;
    canAffordKit?: boolean;
    magnumUnlocked?: boolean;
  }): void {
    if (!this.enabled) return;
    this.healCntEl.textContent = String(state.syringes);
    this.fragCntEl.textContent = String(state.grenades);
    if (this.kitCntEl && state.scrap !== undefined) {
      this.kitCntEl.textContent = String(state.scrap);
    }
    this.kitBtn?.classList.toggle('ready', Boolean(state.canAffordKit));
    this.lampBtn.classList.toggle('active', state.flashlightOn);
    this.fsBtn?.classList.toggle('active', Boolean(document.fullscreenElement));
    this.adsBtn.classList.toggle('active', this.input.isTouchAds());
    this.crouchBtn.classList.toggle('active', this.input.isTouchCrouch());

    for (let i = 0; i < this.weaponBtns.length; i++) {
      const btn = this.weaponBtns[i];
      const slot = Number(btn.dataset.wslot ?? i);
      if (slot === 3) {
        btn.classList.toggle('hidden', !state.magnumUnlocked);
      }
      btn.classList.toggle('active', slot === state.weaponKind);
    }

    if (state.interactPrompt) {
      this.useBtn.classList.remove('hidden');
      this.useLabelEl.textContent = state.interactPrompt.replace(/^\[E\]\s*/i, '');
    } else {
      this.useBtn.classList.add('hidden');
    }
  }

  private bindJoystick(): void {
    this.movePad.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled || this.joyPointerId !== null) return;
      e.preventDefault();
      this.joyPointerId = e.pointerId;
      try {
        this.movePad.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture error
      }
      const ringW = this.joyRing.offsetWidth || 118;
      const half = ringW * 0.5;
      this.joyOriginX = Math.max(half + 8, Math.min(window.innerWidth * 0.42 - half, e.clientX));
      this.joyOriginY = Math.max(window.innerHeight * 0.34, Math.min(window.innerHeight - half - 10, e.clientY));

      this.joyRing.style.left = `${this.joyOriginX - half}px`;
      this.joyRing.style.top = `${this.joyOriginY - half}px`;
      this.joyRing.style.bottom = 'auto';
      this.joyRing.classList.add('active');
      this.sprintLockEl.classList.add('visible');
      this.updateJoystickVector(e.clientX, e.clientY);
    });

    this.movePad.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateJoystickVector(e.clientX, e.clientY);
    });

    const endJoy = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyRing.classList.remove('active');
      this.joyRing.style.left = '';
      this.joyRing.style.top = '';
      this.joyRing.style.bottom = '';
      this.joyKnob.style.transform = 'translate(0px, 0px)';
      this.sprintLockEl.classList.remove('visible', 'locked');
      this.input.setTouchMove(0, 0, false);
    };
    this.movePad.addEventListener('pointerup', endJoy);
    this.movePad.addEventListener('pointercancel', endJoy);
  }

  private updateJoystickVector(clientX: number, clientY: number): void {
    const out = computeMobileJoystickAxes(
      clientX - this.joyOriginX,
      clientY - this.joyOriginY,
      this.joyMaxRadius
    );
    this.joyKnob.style.transform = `translate(${out.knobX.toFixed(1)}px, ${out.knobY.toFixed(1)}px)`;
    this.sprintLockEl.classList.toggle('locked', out.sprinting);
    this.input.setTouchMove(out.forward, out.strafe, out.sprinting);
  }

  private bindLookPad(): void {
    this.lookPad.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled || this.lookPointerId !== null) return;
      e.preventDefault();
      this.lookPointerId = e.pointerId;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      try {
        this.lookPad.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture error
      }
    });

    this.lookPad.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLastX;
      const dy = e.clientY - this.lookLastY;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.input.addTouchLook(dx, dy);
    });

    const endLook = (e: PointerEvent) => {
      if (e.pointerId !== this.lookPointerId) return;
      this.lookPointerId = null;
    };
    this.lookPad.addEventListener('pointerup', endLook);
    this.lookPad.addEventListener('pointercancel', endLook);
  }

  private bindActionButtons(): void {
    // Primary Right FIRE Button — PUBG style: supports dragging to track target while firing!
    this.firePrimaryBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      this.fireRightPointerId = e.pointerId;
      this.fireRightLastX = e.clientX;
      this.fireRightLastY = e.clientY;
      try {
        this.firePrimaryBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      this.firePrimaryBtn.classList.add('pressed');
      this.input.setTouchFire('right', true);
    });

    this.firePrimaryBtn.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.fireRightPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.fireRightLastX;
      const dy = e.clientY - this.fireRightLastY;
      this.fireRightLastX = e.clientX;
      this.fireRightLastY = e.clientY;
      this.input.addTouchLook(dx, dy);
    });

    const endFireRight = (e: PointerEvent) => {
      if (e.pointerId !== this.fireRightPointerId) return;
      this.fireRightPointerId = null;
      this.firePrimaryBtn.classList.remove('pressed');
      this.input.setTouchFire('right', false);
    };
    this.firePrimaryBtn.addEventListener('pointerup', endFireRight);
    this.firePrimaryBtn.addEventListener('pointercancel', endFireRight);

    // Secondary Left FIRE Button (classic PUBG left-thumb shooting while right thumb aims)
    this.fireLeftBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      this.fireLeftPointerId = e.pointerId;
      try {
        this.fireLeftBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      this.fireLeftBtn.classList.add('pressed');
      this.input.setTouchFire('left', true);
    });
    const endFireLeft = (e: PointerEvent) => {
      if (e.pointerId !== this.fireLeftPointerId) return;
      this.fireLeftPointerId = null;
      this.fireLeftBtn.classList.remove('pressed');
      this.input.setTouchFire('left', false);
    };
    this.fireLeftBtn.addEventListener('pointerup', endFireLeft);
    this.fireLeftBtn.addEventListener('pointercancel', endFireLeft);

    const bindTap = (el: HTMLElement, fn: () => void) => {
      let lastPointerDown = 0;
      el.addEventListener('pointerdown', (e: PointerEvent) => {
        if (!this.enabled) return;
        e.preventDefault();
        e.stopPropagation();
        lastPointerDown = performance.now();
        fn();
      });
      el.addEventListener('click', (e: MouseEvent) => {
        if (!this.enabled) return;
        if (performance.now() - lastPointerDown < 350) return;
        e.preventDefault();
        e.stopPropagation();
        fn();
      });
    };

    bindTap(this.adsBtn, () => {
      const on = this.input.toggleTouchAds();
      this.adsBtn.classList.toggle('active', on);
    });

    bindTap(this.crouchBtn, () => {
      const on = this.input.toggleTouchCrouch();
      this.crouchBtn.classList.toggle('active', on);
    });

    this.jumpBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      this.jumpBtn.classList.add('pressed');
      this.input.setTouchJump(true);
    });
    const endJump = () => {
      this.jumpBtn.classList.remove('pressed');
      this.input.setTouchJump(false);
    };
    this.jumpBtn.addEventListener('pointerup', endJump);
    this.jumpBtn.addEventListener('pointercancel', endJump);

    bindTap(this.reloadBtn, () => this.callbacks.onReload());
    bindTap(this.meleeBtn, () => this.callbacks.onMelee());
    bindTap(this.healBtn, () => this.callbacks.onHeal());
    bindTap(this.fragBtn, () => this.callbacks.onGrenade());
    bindTap(this.lampBtn, () => this.callbacks.onToggleFlashlight());
    bindTap(this.mapBtn, () => this.callbacks.onToggleMap());
    if (this.kitBtn) {
      bindTap(this.kitBtn, () => this.callbacks.onToggleKit());
    }
    if (this.quickTurnBtn) {
      bindTap(this.quickTurnBtn, () => this.callbacks.onQuickTurn());
    }
    bindTap(this.useBtn, () => this.callbacks.onInteract());
    bindTap(this.pauseBtn, () => this.callbacks.onPause());
    if (this.fsBtn) {
      bindTap(this.fsBtn, () => this.callbacks.onToggleFullscreen());
    }

    for (const btn of this.weaponBtns) {
      bindTap(btn, () => {
        const slot = Number(btn.dataset.wslot ?? 0) as 0 | 1 | 2 | 3;
        this.callbacks.onSwitchWeapon(slot);
      });
    }
  }
}
