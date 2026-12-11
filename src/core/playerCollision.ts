export interface ColliderAabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  enabled: boolean;
}

export interface SafeWaypoint {
  x: number;
  z: number;
  label?: string;
}

export interface PlayerCollisionState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  lastSafeX: number;
  lastSafeY: number;
  lastSafeZ: number;
  stuckTimer: number;
}

export interface CollisionConfig {
  radius: number;
  height: number;
  arenaHalf: number;
  maxStepUp: number;
  maxStandableHeight: number;
}

export const DEFAULT_COLLISION_CONFIG: CollisionConfig = {
  radius: 0.35,
  height: 1.75,
  arenaHalf: 78.5,
  maxStepUp: 0.30,
  maxStandableHeight: 1.38,
};

/**
 * Validated open corridor waypoints across all 6 St. Jude sectors for [U] manual unstuck
 * and emergency anti-trap recovery.
 */
export const ASYLUM_SAFE_WAYPOINTS: readonly SafeWaypoint[] = [
  { x: 0.0, z: 64.0, label: 'ARRIVAL ROAD' },
  { x: 0.0, z: 48.0, label: 'IRON GATE' },
  { x: 0.0, z: 32.0, label: 'COURTYARD SOUTH' },
  { x: 0.0, z: 12.0, label: 'COURTYARD NORTH' },
  { x: 0.0, z: -2.0, label: 'FOYER ENTRANCE' },
  { x: 0.0, z: -11.5, label: 'ST. JUDE FOYER' },
  { x: 11.5, z: -11.8, label: 'FOYER EAST HALL' },
  { x: -11.5, z: -11.8, label: 'FOYER WEST HALL' },
  { x: 20.0, z: -11.8, label: 'WARD B ENTRY' },
  { x: 34.0, z: -11.8, label: 'WARD B HALLWAY' },
  { x: 46.0, z: -11.8, label: 'WARD B EAST' },
  { x: 36.2, z: -2.5, label: 'WARD B BREAKER ROOM' },
  { x: -20.0, z: -11.8, label: 'SURGERY ENTRY' },
  { x: -36.0, z: -11.8, label: 'SURGERY HALLWAY' },
  { x: -46.0, z: -11.8, label: 'SURGERY WEST' },
  { x: -40.2, z: -2.5, label: 'SURGERY BREAKER ROOM' },
  { x: 0.0, z: -34.0, label: 'NORTH MORGUE' },
  { x: 0.0, z: -46.0, label: 'MORGUE NORTH' },
  { x: 0.0, z: -58.0, label: 'GENERATOR YARD' },
];

/**
 * Tests whether a vertical player cylinder centered at (x, y..y+h, z) with radius `r`
 * overlaps any enabled collider.
 */
export function isPositionOverlapping(
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  colliders: readonly ColliderAabb[]
): boolean {
  const rSq = r * r;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!c.enabled) continue;
    if (y + h <= c.minY + 0.005 || y >= c.maxY - 0.005) continue;
    const cx = Math.max(c.minX, Math.min(c.maxX, x));
    const cz = Math.max(c.minZ, Math.min(c.maxZ, z));
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < rSq) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves a circle in XZ against a single AABB with smooth corner sliding
 * (no square-AABB corner snags). Returns push vector applied.
 */
function resolveCircleAabbXZ(
  x: number,
  z: number,
  r: number,
  c: ColliderAabb
): { x: number; z: number; hitX: number; hitZ: number; collided: boolean } {
  const cx = Math.max(c.minX, Math.min(c.maxX, x));
  const cz = Math.max(c.minZ, Math.min(c.maxZ, z));
  const dx = x - cx;
  const dz = z - cz;
  const distSq = dx * dx + dz * dz;

  if (distSq >= r * r) {
    return { x, z, hitX: 0, hitZ: 0, collided: false };
  }

  if (distSq > 1e-8) {
    // Circle center is outside the box: push smoothly along shortest radial normal
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    const push = r - dist + 0.0005;
    return { x: x + nx * push, z: z + nz * push, hitX: nx, hitZ: nz, collided: true };
  }

  // Circle center is inside the box: push out along nearest face
  const penL = x - c.minX + r;
  const penR = c.maxX - x + r;
  const penF = z - c.minZ + r;
  const penB = c.maxZ - z + r;
  const m = Math.min(penL, penR, penF, penB);
  if (m === penL) return { x: c.minX - r - 0.001, z, hitX: -1, hitZ: 0, collided: true };
  if (m === penR) return { x: c.maxX + r + 0.001, z, hitX: 1, hitZ: 0, collided: true };
  if (m === penF) return { x, z: c.minZ - r - 0.001, hitX: 0, hitZ: -1, collided: true };
  return { x, z: c.maxZ + r + 0.001, hitX: 0, hitZ: 1, collided: true };
}

/**
 * Multi-pass circle-vs-AABB depenetration + low-prop landing + automatic stuck recovery.
 * Eliminates corner wedging in doorways, T-junctions, and tight furniture layouts.
 */
export function resolvePlayerCollision(
  state: PlayerCollisionState,
  prevY: number,
  dt: number,
  wishMoving: boolean,
  colliders: readonly ColliderAabb[],
  cfg: CollisionConfig = DEFAULT_COLLISION_CONFIG
): { recoveredFromStuck: boolean } {
  const { radius: r, height: h, arenaHalf, maxStepUp, maxStandableHeight } = cfg;

  state.x = Math.max(-arenaHalf, Math.min(arenaHalf, state.x));
  state.z = Math.max(-arenaHalf, Math.min(arenaHalf, state.z));

  // 1. Vertical support on low cover/props (prevents falling INSIDE desks/beds/barriers on jump)
  if (state.y <= 0) {
    state.y = 0;
    state.vy = 0;
    state.grounded = true;
  } else {
    let stoodOnProp = false;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!c.enabled) continue;
      if (c.maxY > maxStandableHeight) continue;
      if (
        state.x >= c.minX - r * 0.65 &&
        state.x <= c.maxX + r * 0.65 &&
        state.z >= c.minZ - r * 0.65 &&
        state.z <= c.maxZ + r * 0.65 &&
        prevY >= c.maxY - 0.08 &&
        state.y <= c.maxY + 0.04 &&
        state.vy <= 0
      ) {
        state.y = c.maxY + 0.002;
        state.vy = 0;
        state.grounded = true;
        stoodOnProp = true;
        break;
      }
    }
    if (!stoodOnProp && state.y > 0.02) {
      state.grounded = false;
    }
  }

  // 2. Gentle step-up over tiny curbs (<= maxStepUp) if headroom above is clear
  if (state.grounded || state.vy <= 0.4) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!c.enabled) continue;
      const dh = c.maxY - state.y;
      if (dh > 0.01 && dh <= maxStepUp && state.y >= c.minY - 0.1) {
        const cx = Math.max(c.minX, Math.min(c.maxX, state.x));
        const cz = Math.max(c.minZ, Math.min(c.maxZ, state.z));
        const dx = state.x - cx;
        const dz = state.z - cz;
        if (dx * dx + dz * dz < r * r) {
          const topY = c.maxY + 0.004;
          if (!isPositionOverlapping(state.x, topY, state.z, r * 0.9, h, colliders)) {
            state.y = topY;
            state.vy = 0;
            state.grounded = true;
          }
        }
      }
    }
  }

  // 3. 4-pass iterative circle-vs-AABB depenetration with velocity wall-slide projection
  const prevX = state.x;
  const prevZ = state.z;
  for (let pass = 0; pass < 4; pass++) {
    let anyHit = false;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!c.enabled) continue;
      if (state.y + h <= c.minY + 0.005 || state.y >= c.maxY - 0.005) continue;
      const res = resolveCircleAabbXZ(state.x, state.z, r, c);
      if (res.collided) {
        anyHit = true;
        state.x = res.x;
        state.z = res.z;
        // Project velocity onto tangent plane so player slides smoothly along walls
        const vn = state.vx * res.hitX + state.vz * res.hitZ;
        if (vn < 0) {
          state.vx -= res.hitX * vn;
          state.vz -= res.hitZ * vn;
        }
      }
    }
    state.x = Math.max(-arenaHalf, Math.min(arenaHalf, state.x));
    state.z = Math.max(-arenaHalf, Math.min(arenaHalf, state.z));
    if (!anyHit) break;
  }

  // 4. Safe-position breadcrumb + automatic wedge recovery
  const stillOverlapping = isPositionOverlapping(state.x, state.y, state.z, r - 0.025, h, colliders);
  if (!stillOverlapping) {
    // Update breadcrumb when comfortably clear of walls
    if (!isPositionOverlapping(state.x, state.y, state.z, r + 0.04, h, colliders)) {
      state.lastSafeX = state.x;
      state.lastSafeY = state.y;
      state.lastSafeZ = state.z;
    }
    state.stuckTimer = Math.max(0, state.stuckTimer - dt * 2.5);
    return { recoveredFromStuck: false };
  }

  // Player is still wedged inside overlapping geometry after 4 passes!
  const movedDist = Math.hypot(state.x - prevX, state.z - prevZ);
  state.stuckTimer += dt * (wishMoving || movedDist < 0.005 ? 1.5 : 1.0);
  if (state.stuckTimer >= 0.18) {
    // Recover immediately to last safe breadcrumb (or nearest open waypoint)
    const target = findNearestSafePoint(
      state.x,
      state.z,
      state.lastSafeX,
      state.lastSafeY,
      state.lastSafeZ,
      colliders,
      ASYLUM_SAFE_WAYPOINTS,
      cfg
    );
    state.x = target.x;
    state.y = target.y;
    state.z = target.z;
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    state.grounded = true;
    state.stuckTimer = 0;
    return { recoveredFromStuck: true };
  }

  return { recoveredFromStuck: false };
}

/**
 * Finds the nearest guaranteed-clear position for [U] manual unstuck or auto-recovery.
 * Prefers a clean radial nudge around the player first, then the last safe breadcrumb,
 * then the nearest validated asylum corridor waypoint.
 */
export function findNearestSafePoint(
  px: number,
  pz: number,
  lastSafeX: number,
  lastSafeY: number,
  lastSafeZ: number,
  colliders: readonly ColliderAabb[],
  waypoints: readonly SafeWaypoint[] = ASYLUM_SAFE_WAYPOINTS,
  cfg: CollisionConfig = DEFAULT_COLLISION_CONFIG
): { x: number; y: number; z: number; label: string } {
  const { radius: r, height: h, arenaHalf } = cfg;
  const checkR = r + 0.08;

  // 1. Try clean nearby radial ring nudges (0.75m, 1.35m, 2.0m) in 8 directions so unstuck feels natural
  for (const dist of [0.85, 1.45, 2.1]) {
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const cx = Math.max(-arenaHalf + 1, Math.min(arenaHalf - 1, px + Math.cos(ang) * dist));
      const cz = Math.max(-arenaHalf + 1, Math.min(arenaHalf - 1, pz + Math.sin(ang) * dist));
      if (!isPositionOverlapping(cx, 0, cz, checkR, h, colliders)) {
        return { x: cx, y: 0, z: cz, label: 'LOCAL CLEARANCE' };
      }
    }
  }

  // 2. Try last safe breadcrumb if not overlapping
  if (!isPositionOverlapping(lastSafeX, lastSafeY, lastSafeZ, checkR, h, colliders)) {
    return { x: lastSafeX, y: lastSafeY, z: lastSafeZ, label: 'LAST SAFE STEP' };
  }

  // 3. Fall back to nearest validated open corridor waypoint
  let best = waypoints[0] ?? { x: 0, z: 64, label: 'ARRIVAL ROAD' };
  let bestDistSq = Infinity;
  for (const wp of waypoints) {
    if (isPositionOverlapping(wp.x, 0, wp.z, checkR, h, colliders)) continue;
    const d2 = (wp.x - px) ** 2 + (wp.z - pz) ** 2;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      best = wp;
    }
  }
  return { x: best.x, y: 0, z: best.z, label: best.label ?? 'CORRIDOR WAYPOINT' };
}
