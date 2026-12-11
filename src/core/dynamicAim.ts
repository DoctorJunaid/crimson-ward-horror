import { getWeaponProfile, type ReticleStyle, type WeaponId } from './weaponProfiles.ts';

export interface DynamicAimInput {
  weaponKind: WeaponId;
  /** Horizontal player speed in m/s */
  speed: number;
  /** 0..1 tactical sprint blend */
  sprintBlend: number;
  /** 0..1 crouch blend */
  crouchBlend: number;
  /** 0..1 ADS blend */
  adsBlend: number;
  /** True when player is touching ground */
  grounded: boolean;
  /** Delta time in seconds */
  dt: number;
}

export interface DynamicAimSnapshot {
  weaponKind: WeaponId;
  reticle: ReticleStyle;
  /** Effective dispersion cone half-angle in degrees */
  spreadDeg: number;
  /** Effective dispersion cone half-angle in radians */
  spreadRad: number;
  /** Normalized 0..1 bloom intensity */
  bloomNorm: number;
  /** Visual reticle gap/radius in CSS pixels */
  reticleGapPx: number;
  /** True when standing still & settled for pinpoint aim */
  isFocused: boolean;
  /** True when sprinting or airborne (heavy bloom) */
  isUnsteady: boolean;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Pure, deterministic AAA dynamic aim & accuracy bloom controller.
 * - Standing still (and crouching / ADS) tightens the aim bar into a crisp FOCUS state.
 * - Walking, sprinting, jumping, and firing expand the aim bar and actual shot dispersion.
 * - Each firearm (M4A1, Makarov, Model 12) has distinct reticle geometry, bloom, and recovery.
 */
export class DynamicAimController {
  private weaponKind: WeaponId = 0;
  private shotBloomDeg = 0;
  private smoothedSpreadDeg = 0.22;
  private lastFocused = true;
  private lastUnsteady = false;

  setWeapon(kind: WeaponId): void {
    if (this.weaponKind === kind) return;
    this.weaponKind = kind;
    const p = getWeaponProfile(kind);
    this.shotBloomDeg = Math.min(this.shotBloomDeg, p.shotBloomDeg * 0.5);
    this.smoothedSpreadDeg = p.stillSpreadDeg;
  }

  onShot(kind: WeaponId): void {
    this.weaponKind = kind;
    const p = getWeaponProfile(kind);
    this.shotBloomDeg = Math.min(p.maxSpreadDeg, this.shotBloomDeg + p.shotBloomDeg);
    this.smoothedSpreadDeg = Math.min(p.maxSpreadDeg, this.smoothedSpreadDeg + p.shotBloomDeg * 0.85);
  }

  reset(kind: WeaponId = this.weaponKind): void {
    this.weaponKind = kind;
    const p = getWeaponProfile(kind);
    this.shotBloomDeg = 0;
    this.smoothedSpreadDeg = p.stillSpreadDeg;
    this.lastFocused = true;
    this.lastUnsteady = false;
  }

  update(input: DynamicAimInput): DynamicAimSnapshot {
    const dt = Math.max(0, Math.min(0.1, input.dt));
    if (input.weaponKind !== this.weaponKind) {
      this.setWeapon(input.weaponKind);
    }
    const p = getWeaponProfile(this.weaponKind);

    // Recover firing recoil bloom smoothly back to 0
    if (this.shotBloomDeg > 0) {
      const stillBonus = input.speed < 0.25 && input.grounded ? 1.35 : 1.0;
      this.shotBloomDeg = Math.max(0, this.shotBloomDeg - p.recoveryDegPerSec * stillBonus * dt);
    }

    const crouchScale = 1 - Math.max(0, Math.min(1, input.crouchBlend)) * (1 - p.crouchMult);
    const adsScale = 1 - Math.max(0, Math.min(1, input.adsBlend)) * (1 - p.adsMult);
    const walkFactor = Math.max(0, Math.min(1, input.speed / 3.85));
    const sprintFactor = Math.max(
      Math.max(0, Math.min(1, input.sprintBlend)),
      Math.max(0, Math.min(1, (input.speed - 4.1) / 2.0))
    );
    const airAdd = input.grounded ? 0 : p.airSpreadDeg;

    const stanceTarget =
      (p.stillSpreadDeg +
        walkFactor * p.walkSpreadDeg +
        sprintFactor * p.sprintSpreadDeg +
        airAdd) *
      crouchScale *
      adsScale;

    const targetSpread = Math.min(p.maxSpreadDeg, stanceTarget + this.shotBloomDeg * adsScale);

    // Snappier expansion when moving/shooting; calm controlled settling when coming to a stop
    const rate = targetSpread > this.smoothedSpreadDeg ? 17.5 : 11.5;
    this.smoothedSpreadDeg += (targetSpread - this.smoothedSpreadDeg) * (1 - Math.exp(-rate * dt));
    this.smoothedSpreadDeg = Math.max(
      p.stillSpreadDeg * p.crouchMult * p.adsMult,
      Math.min(p.maxSpreadDeg, this.smoothedSpreadDeg)
    );

    const minRef = p.stillSpreadDeg * p.crouchMult;
    const bloomNorm = Math.max(
      0,
      Math.min(1, (this.smoothedSpreadDeg - minRef) / Math.max(0.25, p.maxSpreadDeg - minRef))
    );

    const isFocused =
      input.grounded &&
      input.speed < 0.3 &&
      sprintFactor < 0.1 &&
      this.shotBloomDeg < p.shotBloomDeg * 0.45 &&
      this.smoothedSpreadDeg <= p.stillSpreadDeg * 1.25;
    const isUnsteady = !input.grounded || sprintFactor > 0.35 || bloomNorm > 0.65;

    this.lastFocused = isFocused;
    this.lastUnsteady = isUnsteady;

    const extraDeg = Math.max(0, this.smoothedSpreadDeg - p.stillSpreadDeg);
    const reticleGapPx = Math.round((p.reticleMinPx + extraDeg * p.reticlePxPerDeg) * 10) / 10;

    return {
      weaponKind: this.weaponKind,
      reticle: p.reticle,
      spreadDeg: this.smoothedSpreadDeg,
      spreadRad: this.smoothedSpreadDeg * DEG_TO_RAD,
      bloomNorm,
      reticleGapPx,
      isFocused,
      isUnsteady,
    };
  }

  getCurrentSpreadRad(): number {
    return this.smoothedSpreadDeg * DEG_TO_RAD;
  }

  isFocused(): boolean {
    return this.lastFocused;
  }

  isUnsteady(): boolean {
    return this.lastUnsteady;
  }
}

/**
 * Applies a deterministic pseudo-random dispersion offset inside a cone of half-angle `spreadRad`
 * around `(aimX, aimY, aimZ)`. Returns exact aim direction when `spreadRad <= 1e-4`.
 */
export function applyAimDispersion(
  aimX: number,
  aimY: number,
  aimZ: number,
  spreadRad: number,
  shotSeed: number
): { dx: number; dy: number; dz: number } {
  const len = Math.hypot(aimX, aimY, aimZ) || 1;
  const fx = aimX / len;
  const fy = aimY / len;
  const fz = aimZ / len;

  if (spreadRad <= 1e-4) {
    return { dx: fx, dy: fy, dz: fz };
  }

  const upRefX = Math.abs(fy) > 0.95 ? 1 : 0;
  const upRefY = Math.abs(fy) > 0.95 ? 0 : 1;
  const upRefZ = 0;

  let rx = fy * upRefZ - fz * upRefY;
  let ry = fz * upRefX - fx * upRefZ;
  let rz = fx * upRefY - fy * upRefX;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  // Deterministic low-discrepancy distribution inside the aim cone
  const h1 = Math.sin(shotSeed * 12.9898 + 78.233) * 43758.5453;
  const h2 = Math.sin(shotSeed * 93.9898 + 17.131) * 28461.1731;
  const u1 = h1 - Math.floor(h1);
  const u2 = h2 - Math.floor(h2);
  const radial = Math.sqrt(u1) * Math.tan(spreadRad);
  const angle = u2 * Math.PI * 2;
  const ox = Math.cos(angle) * radial;
  const oy = Math.sin(angle) * radial;

  const dx = fx + rx * ox + ux * oy;
  const dy = fy + ry * ox + uy * oy;
  const dz = fz + rz * ox + uz * oy;
  const n = Math.hypot(dx, dy, dz) || 1;
  return { dx: dx / n, dy: dy / n, dz: dz / n };
}
