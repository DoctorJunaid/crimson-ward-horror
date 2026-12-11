import type { NavCollider } from './zombieNavigation.ts';

export interface ActiveGrenade {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  fuse: number;
  maxFuse: number;
  bounces: number;
}

export interface GrenadeStepResult {
  detonated: ActiveGrenade[];
  bounced: boolean;
  bouncePos: { x: number; y: number; z: number } | null;
}

export const GRENADE_RADIUS = 0.075;
export const GRENADE_GRAVITY = 14.8;
export const GRENADE_FUSE_SEC = 2.35;
export const GRENADE_BLAST_RADIUS = 7.4;

function clampPointOutsideColliders(
  x: number,
  y: number,
  z: number,
  colliders: readonly NavCollider[],
  radius: number
): { x: number; y: number; z: number } {
  let cx = x;
  let cy = Math.max(radius, y);
  let cz = z;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!c.enabled) continue;
    const nx = Math.max(c.minX, Math.min(cx, c.maxX));
    const ny = Math.max(c.minY, Math.min(cy, c.maxY));
    const nz = Math.max(c.minZ, Math.min(cz, c.maxZ));
    const dx = cx - nx;
    const dy = cy - ny;
    const dz = cz - nz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < radius * radius) {
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = radius - d + 0.005;
        cx += (dx / d) * push;
        cy += (dy / d) * push;
        cz += (dz / d) * push;
      } else {
        const penL = cx - (c.minX - radius);
        const penR = c.maxX + radius - cx;
        const penB = cz - (c.minZ - radius);
        const penF = c.maxZ + radius - cz;
        const m = Math.min(penL, penR, penB, penF);
        if (m === penL) cx = c.minX - radius - 0.005;
        else if (m === penR) cx = c.maxX + radius + 0.005;
        else if (m === penB) cz = c.minZ - radius - 0.005;
        else cz = c.maxZ + radius + 0.005;
      }
    }
  }
  return { x: cx, y: Math.max(radius, cy), z: cz };
}

/**
 * Computes a clean, non-wall-clipping spawn pose and overhand throw velocity
 * inheriting subtle player momentum for natural AAA tactical throws.
 */
export function createThrownGrenade(
  id: number,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  playerVx: number,
  playerVz: number,
  colliders: readonly NavCollider[],
  fuseSec = GRENADE_FUSE_SEC
): ActiveGrenade {
  const len = Math.hypot(dirX, dirY, dirZ) || 1;
  const ux = dirX / len;
  const uy = dirY / len;
  const uz = dirZ / len;

  // Right vector orthogonal to horizontal forward
  const hLen = Math.hypot(ux, uz) || 1;
  const rx = -uz / hLen;
  const rz = ux / hLen;

  // Sweep spawn offset out from eye so throwing close to a wall never puts grenade behind it
  let sx = eyeX;
  let sy = eyeY - 0.06;
  let sz = eyeZ;
  const targetX = eyeX + ux * 0.48 + rx * 0.14;
  const targetY = Math.max(0.25, eyeY + uy * 0.32 - 0.08);
  const targetZ = eyeZ + uz * 0.48 + rz * 0.14;

  const steps = 4;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const cx = eyeX + (targetX - eyeX) * t;
    const cy = eyeY - 0.06 + (targetY - (eyeY - 0.06)) * t;
    const cz = eyeZ + (targetZ - eyeZ) * t;
    const clamped = clampPointOutsideColliders(cx, cy, cz, colliders, GRENADE_RADIUS + 0.02);
    if (Math.hypot(clamped.x - cx, clamped.y - cy, clamped.z - cz) > 0.04) {
      break;
    }
    sx = cx;
    sy = cy;
    sz = cz;
  }

  const throwSpeed = 13.6;
  const vx = ux * throwSpeed + playerVx * 0.35;
  const vy = uy * throwSpeed + 2.75;
  const vz = uz * throwSpeed + playerVz * 0.35;

  return {
    id,
    x: sx,
    y: sy,
    z: sz,
    vx,
    vy,
    vz,
    rx: 0.2,
    ry: Math.atan2(ux, uz),
    rz: 0,
    avx: 9.5 + (id % 3) * 2.1,
    avy: 4.2,
    avz: -6.8,
    fuse: fuseSec,
    maxFuse: fuseSec,
    bounces: 0,
  };
}

/**
 * Advances all live grenades by `dt` using swept sub-stepped sphere-vs-AABB bounces
 * so grenades bank cleanly off walls, bounce on concrete floors, and never tunnel.
 */
export function stepGrenades(
  grenades: ActiveGrenade[],
  dt: number,
  colliders: readonly NavCollider[],
  arenaHalf = 78.5
): GrenadeStepResult {
  const detonated: ActiveGrenade[] = [];
  let bounced = false;
  let bouncePos: { x: number; y: number; z: number } | null = null;

  for (let i = grenades.length - 1; i >= 0; i--) {
    const g = grenades[i];
    g.fuse -= dt;

    // Gravity + subtle aerodynamic drag
    g.vy -= GRENADE_GRAVITY * dt;
    const airDrag = Math.exp(-0.22 * dt);
    g.vx *= airDrag;
    g.vz *= airDrag;

    const speed = Math.hypot(g.vx, g.vy, g.vz);
    const subSteps = Math.max(1, Math.min(8, Math.ceil((speed * dt) / 0.06)));
    const subDt = dt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      g.x += g.vx * subDt;
      g.y += g.vy * subDt;
      g.z += g.vz * subDt;

      // Floor collision (y = GRENADE_RADIUS)
      if (g.y < GRENADE_RADIUS) {
        const impactVy = Math.abs(g.vy);
        g.y = GRENADE_RADIUS;
        if (impactVy > 1.2) {
          g.vy = impactVy * 0.42;
          g.vx *= 0.76;
          g.vz *= 0.76;
          g.avx *= 0.7;
          g.avz *= 0.7;
          g.bounces++;
          if (impactVy > 1.35) {
            bounced = true;
            bouncePos = { x: g.x, y: g.y, z: g.z };
          }
        } else {
          // Rolling to a natural concrete rest
          g.vy = 0;
          const rollDamp = Math.exp(-5.4 * subDt);
          g.vx *= rollDamp;
          g.vz *= rollDamp;
          g.avx *= rollDamp;
          g.avy *= rollDamp;
          g.avz *= rollDamp;
        }
      }

      // Arena perimeter bounds
      if (g.x < -arenaHalf) {
        g.x = -arenaHalf;
        g.vx = Math.abs(g.vx) * 0.55;
      } else if (g.x > arenaHalf) {
        g.x = arenaHalf;
        g.vx = -Math.abs(g.vx) * 0.55;
      }
      if (g.z < -arenaHalf) {
        g.z = -arenaHalf;
        g.vz = Math.abs(g.vz) * 0.55;
      } else if (g.z > arenaHalf) {
        g.z = arenaHalf;
        g.vz = -Math.abs(g.vz) * 0.55;
      }

      // 3D Sphere-vs-AABB bounce against all solid walls, ceilings, beds, desks, and props
      for (let ci = 0; ci < colliders.length; ci++) {
        const c = colliders[ci];
        if (!c.enabled) continue;
        const nx = Math.max(c.minX, Math.min(g.x, c.maxX));
        const ny = Math.max(c.minY, Math.min(g.y, c.maxY));
        const nz = Math.max(c.minZ, Math.min(g.z, c.maxZ));
        const dx = g.x - nx;
        const dy = g.y - ny;
        const dz = g.z - nz;
        const d2 = dx * dx + dy * dy + dz * dz;

        if (d2 < GRENADE_RADIUS * GRENADE_RADIUS) {
          let normX = 0;
          let normY = 0;
          let normZ = 0;
          let pen = 0;

          if (d2 > 1e-8) {
            const d = Math.sqrt(d2);
            normX = dx / d;
            normY = dy / d;
            normZ = dz / d;
            pen = GRENADE_RADIUS - d + 0.002;
          } else {
            // Center penetrated inside box — pick shallowest exit face
            const pL = g.x - (c.minX - GRENADE_RADIUS);
            const pR = c.maxX + GRENADE_RADIUS - g.x;
            const pD = g.y - (c.minY - GRENADE_RADIUS);
            const pU = c.maxY + GRENADE_RADIUS - g.y;
            const pB = g.z - (c.minZ - GRENADE_RADIUS);
            const pF = c.maxZ + GRENADE_RADIUS - g.z;
            const m = Math.min(pL, pR, pD, pU, pB, pF);
            if (m === pL) { normX = -1; pen = pL; }
            else if (m === pR) { normX = 1; pen = pR; }
            else if (m === pD) { normY = -1; pen = pD; }
            else if (m === pU) { normY = 1; pen = pU; }
            else if (m === pB) { normZ = -1; pen = pB; }
            else { normZ = 1; pen = pF; }
          }

          g.x += normX * pen;
          g.y += normY * pen;
          g.z += normZ * pen;

          const vn = g.vx * normX + g.vy * normY + g.vz * normZ;
          if (vn < 0) {
            const impactSpd = -vn;
            const restitution = Math.abs(normY) > 0.65 ? 0.42 : 0.56;
            g.vx -= (1 + restitution) * vn * normX;
            g.vy -= (1 + restitution) * vn * normY;
            g.vz -= (1 + restitution) * vn * normZ;
            // Tangential wall friction
            g.vx *= 0.84;
            g.vz *= 0.84;
            g.avx = (g.vz - g.vx) * 2.2;
            g.avz = -g.vx * 2.4;
            g.bounces++;
            if (impactSpd > 1.35) {
              bounced = true;
              bouncePos = { x: g.x, y: g.y, z: g.z };
            }
          }
        }
      }
    }

    // Integrate spin
    g.rx += g.avx * dt;
    g.ry += g.avy * dt;
    g.rz += g.avz * dt;

    if (g.fuse <= 0) {
      detonated.push(g);
      grenades.splice(i, 1);
    }
  }

  return { detonated, bounced, bouncePos };
}

/**
 * Checks 3D line-of-sight from an explosion core to a target point so concrete walls
 * block blast shrapnel fairly for both zombies and the player.
 */
export function hasBlastLineOfSight(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  colliders: readonly NavCollider[]
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.25) return true;

  const invD = 1 / dist;
  const ux = dx * invD;
  const uy = dy * invD;
  const uz = dz * invD;

  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    // Low props (beds, crates, desks < 1.35m) don't fully shield against overhead shrapnel;
    // full walls/pillars (>= 1.8m) do!
    if (!c.enabled || c.maxY - c.minY < 1.8) continue;
    let tmin = 0.08;
    let tmax = dist - 0.12;
    const axes: [number, number, number, number][] = [
      [ax, ux, c.minX, c.maxX],
      [ay, uy, c.minY, c.maxY],
      [az, uz, c.minZ, c.maxZ],
    ];
    let hit = true;
    for (let k = 0; k < 3; k++) {
      const [o, d, mn, mx] = axes[k];
      if (Math.abs(d) < 1e-6) {
        if (o < mn || o > mx) {
          hit = false;
          break;
        }
      } else {
        let t1 = (mn - o) / d;
        let t2 = (mx - o) / d;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) {
          hit = false;
          break;
        }
      }
    }
    if (hit) return false;
  }
  return true;
}

/**
 * Computes shrapnel blast damage falloff: lethal core within 2.8m, steep falloff to outer radius.
 */
export function computeBlastDamage(
  dist: number,
  radius: number,
  maxDamage: number
): number {
  if (dist >= radius) return 0;
  const coreRadius = radius * 0.36;
  if (dist <= coreRadius) return maxDamage;
  const u = (dist - coreRadius) / Math.max(0.01, radius - coreRadius);
  return Math.round(maxDamage * Math.pow(1 - u, 1.45));
}
