import type { TacticalInput } from './input.ts';

export interface MobileControlCallbacks {
  onReload(): void;
  onInteract(): void;
  onToggleFlashlight(): void;
  onToggleMap(): void;
  onHeal(): void;
  onGrenade(): void;
  onMelee(): void;
  onSwitchWeapon(kind: 0 | 1 | 2): void;
  onPause(): void;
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
  private readonly pauseBtn: HTMLButtonElement;
  private readonly useBtn: HTMLButtonElement;
  private readonly useLabelEl: HTMLElement;
  private readonly weaponBtns: HTMLButtonElement[];

  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private readonly joyMaxRadius = 48;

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
    this.pauseBtn = document.getElementById('mob-pause-btn') as HTMLButtonElement;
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
  }): void {
    if (!this.enabled) return;
    this.healCntEl.textContent = String(state.syringes);
    this.fragCntEl.textContent = String(state.grenades);
    this.lampBtn.classList.toggle('active', state.flashlightOn);
    this.adsBtn.classList.toggle('active', this.input.isTouchAds());
    this.crouchBtn.classList.toggle('active', this.input.isTouchCrouch());

    for (let i = 0; i < this.weaponBtns.length; i++) {
      this.weaponBtns[i].classList.toggle('active', i === state.weaponKind);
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
    const dx = clientX - this.joyOriginX;
    const dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(this.joyMaxRadius, dist);
    const ang = Math.atan2(dy, dx);
    const kx = Math.cos(ang) * clamped;
    const ky = Math.sin(ang) * clamped;
    this.joyKnob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;

    const norm = clamped / this.joyMaxRadius;
    if (norm < 0.12) {
      this.sprintLockEl.classList.remove('locked');
      this.input.setTouchMove(0, 0, false);
      return;
    }

    const strafe = kx / this.joyMaxRadius;
    const forward = -ky / this.joyMaxRadius;
    // PUBG upward sprint threshold: pushing forward beyond 82% engages sprint cleanly
    const sprinting = forward > 0.82 && Math.abs(strafe) < 0.58;
    this.sprintLockEl.classList.toggle('locked', sprinting);
    this.input.setTouchMove(forward, strafe, sprinting);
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
      el.addEventListener('pointerdown', (e: PointerEvent) => {
        if (!this.enabled) return;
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
    bindTap(this.useBtn, () => this.callbacks.onInteract());
    bindTap(this.pauseBtn, () => this.callbacks.onPause());

    for (const btn of this.weaponBtns) {
      bindTap(btn, () => {
        const slot = Number(btn.dataset.wslot ?? 0) as 0 | 1 | 2;
        this.callbacks.onSwitchWeapon(slot);
      });
    }
  }
}
