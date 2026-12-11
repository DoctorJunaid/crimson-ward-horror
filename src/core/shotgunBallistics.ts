export interface PelletRayDir {
  dx: number;
  dy: number;
  dz: number;
}

export const SHOTGUN_PELLET_COUNT = 8;
export const SHOTGUN_RPM = 64; // 0.9375s deliberate heavy pump-action cycle
export const SHOTGUN_CYCLE_SEC = 60 / SHOTGUN_RPM;
export const SHOTGUN_SPREAD_RAD = 0.048; // ~2.75 deg tight tactical 12G 00-buckshot cone

/**
 * Generates deterministic 8-pellet 12-gauge 00-buckshot spread rays around the aim vector:
 * 1 center anchor pellet + 7 outer ring pellets with slight shot-index rotation so every
 * pump blast produces a crisp, tactile buckshot pattern with predictable stopping power.
 */
export function buildBuckshotSpreadRays(
  aimX: number,
  aimY: number,
  aimZ: number,
  shotIndex: number,
  adsBlend: number,
  pelletCount = SHOTGUN_PELLET_COUNT,
  dynamicSpreadRad?: number
): PelletRayDir[] {
  const len = Math.hypot(aimX, aimY, aimZ) || 1;
  const fx = aimX / len;
  const fy = aimY / len;
  const fz = aimZ / len;

  // Orthonormal basis perpendicular to aim direction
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

  // Tighter choke when aiming down sights, or exact live dynamic spread cone
  const baseSpread =
    typeof dynamicSpreadRad === 'number' && dynamicSpreadRad > 0.005
      ? dynamicSpreadRad
      : SHOTGUN_SPREAD_RAD * (1.0 - Math.max(0, Math.min(1, adsBlend)) * 0.28);
  const spread = Math.max(0.028, Math.min(0.145, baseSpread));
  const rays: PelletRayDir[] = [];

  for (let i = 0; i < pelletCount; i++) {
    if (i === 0) {
      rays.push({ dx: fx, dy: fy, dz: fz });
      continue;
    }
    const ringCount = pelletCount - 1;
    const angle = ((i - 1) / ringCount) * Math.PI * 2 + shotIndex * 0.73;
    const radial = spread * (i % 3 === 0 ? 0.52 : i % 2 === 0 ? 0.98 : 0.76);
    const ox = Math.cos(angle) * radial;
    const oy = Math.sin(angle) * radial;

    const dx = fx + rx * ox + ux * oy;
    const dy = fy + ry * ox + uy * oy;
    const dz = fz + rz * ox + uz * oy;
    const n = Math.hypot(dx, dy, dz) || 1;
    rays.push({ dx: dx / n, dy: dy / n, dz: dz / n });
  }

  return rays;
}

/**
 * Computes buckshot damage with Hard Rule #1 enforced:
 * a healthy full-HP infected can never be one-shot killed by a single blast (leaves >= 1 HP
 * with massive stagger/cripple), whereas any wounded target is obliterated cleanly.
 */
export function computeShotgunDamage(
  rawTotalDamage: number,
  botCurrentHp: number,
  botMaxHp: number
): number {
  const safeRaw = Math.max(0, rawTotalDamage);
  if (botCurrentHp >= botMaxHp - 0.5) {
    return Math.min(safeRaw, Math.max(0, botMaxHp - 1));
  }
  return safeRaw;
}
