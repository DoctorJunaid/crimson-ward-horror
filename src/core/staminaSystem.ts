export interface StaminaConfig {
  maxStamina: number;
  sprintDrainPerSec: number;
  meleeCost: number;
  jumpCost: number;
  regenIdlePerSec: number;
  regenWalkPerSec: number;
  recoveryDelaySec: number;
  exhaustedClearThreshold: number;
}

export const DEFAULT_STAMINA_CONFIG: StaminaConfig = {
  maxStamina: 100,
  sprintDrainPerSec: 23.5,
  meleeCost: 22,
  jumpCost: 11,
  regenIdlePerSec: 32,
  regenWalkPerSec: 21,
  recoveryDelaySec: 0.52,
  exhaustedClearThreshold: 28,
};

export interface StaminaStepInput {
  wantsSprint: boolean;
  isMoving: boolean;
  dt: number;
}

export interface StaminaStepResult {
  canSprint: boolean;
  ratio: number;
  exhausted: boolean;
  justExhausted: boolean;
}

/**
 * Pure survival-horror stamina & breath controller.
 * Enforces tense sprint/melee exertion without feeling sluggish:
 * hitting 0 triggers a brief recovery gate until stamina reaches 28%.
 */
export class StaminaController {
  private stamina: number;
  private exhausted = false;
  private regenDelay = 0;
  private readonly cfg: StaminaConfig;

  constructor(cfg: StaminaConfig = DEFAULT_STAMINA_CONFIG) {
    this.cfg = cfg;
    this.stamina = cfg.maxStamina;
  }

  reset(): void {
    this.stamina = this.cfg.maxStamina;
    this.exhausted = false;
    this.regenDelay = 0;
  }

  getValue(): number {
    return this.stamina;
  }

  getRatio(): number {
    return Math.max(0, Math.min(1, this.stamina / this.cfg.maxStamina));
  }

  isExhausted(): boolean {
    return this.exhausted;
  }

  consumeBurst(amount: number): boolean {
    const prevExhausted = this.exhausted;
    this.stamina = Math.max(0, this.stamina - Math.max(0, amount));
    this.regenDelay = Math.max(this.regenDelay, this.cfg.recoveryDelaySec);
    if (this.stamina <= 0.01) {
      this.stamina = 0;
      this.exhausted = true;
    }
    return !prevExhausted && this.exhausted;
  }

  consumeMelee(): boolean {
    return this.consumeBurst(this.cfg.meleeCost);
  }

  consumeJump(): boolean {
    return this.consumeBurst(this.cfg.jumpCost);
  }

  step(input: StaminaStepInput): StaminaStepResult {
    const dt = Math.max(0, Math.min(0.1, input.dt));
    let justExhausted = false;
    const canSprint = input.wantsSprint && input.isMoving && !this.exhausted && this.stamina > 0;

    if (canSprint) {
      this.stamina = Math.max(0, this.stamina - this.cfg.sprintDrainPerSec * dt);
      this.regenDelay = this.cfg.recoveryDelaySec;
      if (this.stamina <= 0.01) {
        this.stamina = 0;
        if (!this.exhausted) {
          this.exhausted = true;
          justExhausted = true;
        }
      }
    } else if (this.regenDelay > 0) {
      this.regenDelay = Math.max(0, this.regenDelay - dt);
    } else if (this.stamina < this.cfg.maxStamina) {
      const rate = input.isMoving ? this.cfg.regenWalkPerSec : this.cfg.regenIdlePerSec;
      this.stamina = Math.min(this.cfg.maxStamina, this.stamina + rate * dt);
      if (this.exhausted && this.stamina >= this.cfg.exhaustedClearThreshold) {
        this.exhausted = false;
      }
    }

    return {
      canSprint: canSprint && !this.exhausted,
      ratio: this.getRatio(),
      exhausted: this.exhausted,
      justExhausted,
    };
  }
}
