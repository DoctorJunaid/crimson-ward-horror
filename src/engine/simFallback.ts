import { SimEvKind, type SimEngineHandle } from './wasmBridge.ts';
import {
  ASYLUM_SAFE_WAYPOINTS,
  DEFAULT_COLLISION_CONFIG,
  findNearestSafePoint,
  resolvePlayerCollision,
  type PlayerCollisionState,
} from '../core/playerCollision.ts';
import {
  buildBuckshotSpreadRays,
  computeShotgunDamage,
} from '../core/shotgunBallistics.ts';
import { WEAPON_PROFILES, getWeaponProfile } from '../core/weaponProfiles.ts';
import { applyAimDispersion } from '../core/dynamicAim.ts';
import { StaminaController } from '../core/staminaSystem.ts';
import {
  computeZombieWaypoint,
  filterActiveNavColliders,
  isPointBlocked,
  isSegmentClear,
  moveBotWithCollisions,
  safeKnockbackBot,
  separateBotFromColliders,
  type NavCylinderObstacle,
} from '../core/zombieNavigation.ts';
import {
  GRENADE_BLAST_RADIUS,
  GRENADE_FUSE_SEC,
  computeBlastDamage,
  createThrownGrenade,
  hasBlastLineOfSight,
  stepGrenades,
  type ActiveGrenade,
} from '../core/grenadePhysics.ts';
import {
  BRUTE_CHARGE_COOLDOWN_SEC,
  BRUTE_CHARGE_DURATION_SEC,
  BRUTE_CHARGE_SPEED,
  BRUTE_CHARGE_WINDUP_SEC,
  BRUTE_STUN_DMG_MULT,
  BRUTE_WALL_STUN_SEC,
  EnemyKind,
  EnemySpecialPhase,
  HOWLER_SHRIEK_ALERT_RADIUS,
  HOWLER_SHRIEK_COOLDOWN_SEC,
  HOWLER_SHRIEK_WINDUP_SEC,
  STALKER_LEAP_COOLDOWN_SEC,
  STALKER_LEAP_DURATION_SEC,
  STALKER_LEAP_MAX_DIST,
  STALKER_LEAP_MIN_DIST,
  STALKER_LEAP_SPEED_MULT,
  computeStalkerWeaveDir,
  getEnemyArchetype,
  shouldBruteStartCharge,
  shouldHowlerStartShriek,
} from '../core/enemyArchetypes.ts';
import {
  deriveStealthEyeState,
  evaluateBotDetection,
  findStealthTakedownTarget,
  type StealthBotSnapshot,
  type StealthPlayerState,
} from '../core/stealthSystem.ts';
import { computeUpgradeModifiers } from '../core/survivalCrafting.ts';
import {
  ARC_TRAP_CRIT_MULT,
  BOSS_MAX_HP,
  BOSS_SLAM_COOLDOWN_SEC,
  BOSS_SLAM_DAMAGE,
  BOSS_SLAM_RADIUS,
  computeArcShockImpact,
  computeBossPhase,
  shouldBossTriggerSlam,
} from '../core/bossEncounter.ts';

interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  enabled: boolean;
}

interface SimBot {
  id: number;
  kind: number;
  x: number;
  y: number;
  z: number;
  homeX: number;
  homeY: number;
  homeZ: number;
  yaw: number;
  hp: number;
  maxHp: number;
  legHp: number;
  crippled: boolean;
  alerted: boolean;
  suspicion: number;
  state: number; // 0 idle, 1 patrol/chase, 2 attack, 4 dead
  speed: number;
  flinch: number;
  deathProg: number;
  lastZone: number;
  windup: number;
  attackCooldown: number;
  attackFired: boolean;
  specialPhase: EnemySpecialPhase;
  specialTimer: number;
  specialCooldown: number;
  chargeDirX: number;
  chargeDirZ: number;
  investigateX: number;
  investigateZ: number;
  wpX: number;
  wpZ: number;
  navTimer: number;
  stuckCheckX: number;
  stuckCheckZ: number;
  stuckTimer: number;
  dormantReserve: boolean;
  bossEnraged: boolean;
  slamCooldown: number;
  burnTimer: number;
  staggerTimer: number;
}

interface SimBarrel {
  id: number;
  x: number;
  y: number;
  z: number;
  state: number;
  hp: number;
}

const FIXED_DT = 1 / 128;
const EVENT_STRIDE = 10;
const MAX_EVENTS = 256;
const ARENA_HALF = 79.0;

const WEAPON_CFG = WEAPON_PROFILES;

function rayAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
): number | null {
  let tmin = 0.05;
  let tmax = 90.0;
  const axes: [number, number, number, number][] = [
    [ox, dx, b.minX, b.maxX],
    [oy, dy, b.minY, b.maxY],
    [oz, dz, b.minZ, b.maxZ],
  ];
  for (const [o, d, mn, mx] of axes) {
    if (Math.abs(d) < 1e-6) {
      if (o < mn || o > mx) return null;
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
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

/**
 * Deterministic TypeScript fallback implementing `SimEngineHandle` and the same
 * 10-float `WebAssembly.Memory` event ring buffer when `src/wasm/pkg` is absent
 * (e.g. environments without Rust/Cargo). Always bypassed when Rust WASM exists.
 */
export function createJsSimFallback(): { engine: SimEngineHandle; memory: WebAssembly.Memory } {
  const memory = new WebAssembly.Memory({ initial: 2 });
  const eventF32 = new Float32Array(memory.buffer, 0, MAX_EVENTS * EVENT_STRIDE);
  let eventCount = 0;

  const pushEvent = (
    kind: SimEvKind,
    id: number,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    mag: number,
    zone: number
  ) => {
    if (eventCount >= MAX_EVENTS) return;
    const b = eventCount * EVENT_STRIDE;
    eventF32[b] = kind;
    eventF32[b + 1] = id;
    eventF32[b + 2] = x;
    eventF32[b + 3] = y;
    eventF32[b + 4] = z;
    eventF32[b + 5] = dx;
    eventF32[b + 6] = dy;
    eventF32[b + 7] = dz;
    eventF32[b + 8] = mag;
    eventF32[b + 9] = zone;
    eventCount++;
  };

  const colliders: Aabb[] = [];
  const activeNavColliders: Aabb[] = [];
  let navCollidersDirty = true;
  const refreshNavColliders = (): Aabb[] => {
    if (navCollidersDirty) {
      filterActiveNavColliders(colliders, activeNavColliders);
      navCollidersDirty = false;
    }
    return activeNavColliders;
  };
  const barrelObstaclesBuf: NavCylinderObstacle[] = [];
  const botSnapshotsBuf: StealthBotSnapshot[] = [];
  const stealthPlayerBuf: StealthPlayerState = {
    x: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    crouchBlend: 0,
    sprintBlend: 0,
    flashlightOn: true,
  };
  const detectBotBuf: StealthBotSnapshot = {
    id: 0,
    kind: 0,
    x: 0,
    z: 0,
    yaw: 0,
    alive: true,
    alerted: false,
    suspicion: 0,
  };
  let aiSubTick = 0;
  const bots: SimBot[] = [];
  const barrels: SimBarrel[] = [];
  const activeGrenades: ActiveGrenade[] = [];
  const pendingBarrelChains: { br: SimBarrel; timer: number }[] = [];
  let nextGrenadeId = 1;
  let grenadeBounceFlag = false;
  let throwCooldown = 0;
  let tinnitusLevel = 0;
  const explosions: { x: number; y: number; z: number; r: number; micro: boolean }[] = [];
  let curExp: { x: number; y: number; z: number; r: number; micro: boolean } | null = null;

  let acc = 0;
  let ticks = 0n;
  let px = 0;
  let py = 0;
  let pz = 64;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let yaw = 0;
  let pitch = 0;
  let grounded = true;
  let coyoteTimer = 0;
  let jumpBufferTimer = 0;
  let prevJumpPressed = false;
  let lastSafeX = 0;
  let lastSafeY = 0;
  let lastSafeZ = 64;
  let stuckTimer = 0;
  let crouchBlend = 0;
  let adsBlend = 0;
  let tacSprintBlend = 0;
  let leanAmt = 0;
  let walkPhase = 0;
  let breathPhase = 0;
  let strideAccum = 0;
  let landImpulse = 0;
  let wallObs = 0;
  const staminaCtrl = new StaminaController();
  let exhaustedTriggered = false;
  let spotStingTriggered = false;
  let difficultyMode: 'survival' | 'nightmare' = 'survival';
  let upgradeMods = computeUpgradeModifiers({ carbine: 0, sidearm: 0, shotgun: 0, conditioning: 0 });
  let nearestAlertDist = 999;
  let flashlightOn = true;
  let maxSuspicion = 0;
  let stealthStateCode = 0; // 0 hidden, 1 caution, 2 spotted
  let takedownTargetKind = -1;
  const specialCues: { code: number; x: number; y: number; z: number }[] = [];
  let curCue: { code: number; x: number; y: number; z: number } | null = null;
  const pushCue = (code: number, x: number, y: number, z: number) => {
    if (specialCues.length < 16) specialCues.push({ code, x, y, z });
  };

  let inpFwd = 0;
  let inpStrafe = 0;
  let inpSprint = false;
  let inpCrouch = false;
  let inpJump = false;
  let inpAds = false;
  let inpLean = 0;

  let weaponKind = 0;
  const ammo = [
    WEAPON_CFG[0].magSize,
    WEAPON_CFG[1].magSize,
    WEAPON_CFG[2].magSize,
    WEAPON_CFG[3].magSize,
  ];
  const reserve = [
    WEAPON_CFG[0].startReserve,
    WEAPON_CFG[1].startReserve,
    WEAPON_CFG[2].startReserve,
    WEAPON_CFG[3].startReserve,
  ];
  let magnumUnlocked = false;
  let incendiaryShells = 0;
  let incendiaryMode = true;
  let lastShotIncendiary = false;
  let sidearmOnlyMode = false;
  let glassCannonMode = false;
  let stealthDarknessMult = 1.0;
  let quickTurnRemaining = 0;
  let finisherTargetId = -1;
  let finisherTargetKind = -1;
  let dynamicSpreadRad = (WEAPON_CFG[0].stillSpreadDeg * Math.PI) / 180;
  let fireCooldown = 0;
  let reloadTimer = 0;
  let reloadDur = WEAPON_CFG[0].reloadSec;
  let autoReloadFlag = false;
  let drawProgress = 1.0;
  let muzzleFlash = 0;
  let recKick = 0;
  let recRoll = 0;
  let dzYaw = 0;
  let dzPitch = 0;

  let playerHp = 100;
  let syringes = 3;
  let grenades = 4;
  let plateTimer = 0;
  let plateDone = false;
  let meleeTimer = 0;
  let meleeCd = 0;
  let damageFlash = 0;
  let camShake = 0;
  let expFlash = 0;
  let suppression = 0;
  let hurtRoll = 0;
  let fovImpulse = 0;
  let aimPunchP = 0;
  let aimPunchY = 0;
  let timeSinceDmg = 6;
  let missionActive = false;
  let missionTime = 0;
  let missionCleared = false;
  let shotsFired = 0;
  let shotsHit = 0;
  let headshots = 0;
  let kills = 0;

  let lastHitX = 0;
  let lastHitY = 0;
  let lastHitZ = 0;
  let lastHitNx = 0;
  let lastHitNy = 1;
  let lastHitNz = 0;
  let lastHitWorld = false;
  let lastHitZone = 0;
  let lastHitKilled = false;
  let lastHitCrippled = false;

  const eyeY = () => py + 1.66 - crouchBlend * 0.48;
  const aimDir = () => {
    const ay = yaw + dzYaw;
    const ap = Math.max(-1.48, Math.min(1.48, pitch + dzPitch));
    const cp = Math.cos(ap);
    return { x: -Math.sin(ay) * cp, y: Math.sin(ap), z: -Math.cos(ay) * cp };
  };

  const makeBot = (
    id: number,
    kind: number,
    x: number,
    y: number,
    z: number,
    byaw: number,
    dormantReserve = false
  ): SimBot => {
    const arch = getEnemyArchetype(kind);
    return {
      id,
      kind: arch.kind,
      x,
      y,
      z,
      homeX: x,
      homeY: y,
      homeZ: z,
      yaw: byaw,
      hp: dormantReserve ? 0 : arch.maxHp,
      maxHp: arch.maxHp,
      legHp: arch.legHp,
      crippled: false,
      alerted: false,
      suspicion: 0,
      state: dormantReserve ? 4 : 0,
      speed: 0,
      flinch: 0,
      deathProg: dormantReserve ? 1 : 0,
      lastZone: 0,
      windup: 0,
      attackCooldown: 0,
      attackFired: false,
      specialPhase: EnemySpecialPhase.None,
      specialTimer: 0,
      specialCooldown: 1.8 + (id % 5) * 0.55,
      chargeDirX: 0,
      chargeDirZ: 1,
      investigateX: x,
      investigateZ: z,
      wpX: x,
      wpZ: z,
      navTimer: (id % 7) * 0.03,
      stuckCheckX: x,
      stuckCheckZ: z,
      stuckTimer: 0,
      dormantReserve,
      bossEnraged: false,
      slamCooldown: 3.5,
      burnTimer: 0,
      staggerTimer: 0,
    };
  };

  const nearestWorldHit = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) => {
    let best = 90;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (dy < -1e-5) {
      const tf = -oy / dy;
      if (tf > 0.05 && tf < best) best = tf;
    }
    for (const c of colliders) {
      if (!c.enabled) continue;
      const t = rayAabb(ox, oy, oz, dx, dy, dz, c);
      if (t !== null && t < best) {
        best = t;
        const hx = ox + dx * t;
        const hy = oy + dy * t;
        const hz = oz + dz * t;
        const d0 = Math.abs(hx - c.minX);
        const d1 = Math.abs(c.maxX - hx);
        const d2 = Math.abs(hy - c.minY);
        const d3 = Math.abs(c.maxY - hy);
        const d4 = Math.abs(hz - c.minZ);
        const d5 = Math.abs(c.maxZ - hz);
        const m = Math.min(d0, d1, d2, d3, d4, d5);
        if (m === d0) { nx = -1; ny = 0; nz = 0; }
        else if (m === d1) { nx = 1; ny = 0; nz = 0; }
        else if (m === d3) { nx = 0; ny = 1; nz = 0; }
        else if (m === d2) { nx = 0; ny = -1; nz = 0; }
        else if (m === d4) { nx = 0; ny = 0; nz = -1; }
        else { nx = 0; ny = 0; nz = 1; }
      }
    }
    return { t: best, nx, ny, nz };
  };

  const colState: PlayerCollisionState = {
    x: px,
    y: py,
    z: pz,
    vx: 0,
    vy: 0,
    vz: 0,
    grounded: true,
    lastSafeX: px,
    lastSafeY: py,
    lastSafeZ: pz,
    stuckTimer: 0,
  };

  const resolvePlayerAabb = (prevY: number, wishMoving: boolean) => {
    colState.x = px;
    colState.y = py;
    colState.z = pz;
    colState.vx = vx;
    colState.vy = vy;
    colState.vz = vz;
    colState.grounded = grounded;
    colState.lastSafeX = lastSafeX;
    colState.lastSafeY = lastSafeY;
    colState.lastSafeZ = lastSafeZ;
    colState.stuckTimer = stuckTimer;

    resolvePlayerCollision(colState, prevY, FIXED_DT, wishMoving, colliders, {
      ...DEFAULT_COLLISION_CONFIG,
      height: 1.75 - crouchBlend * 0.45,
      arenaHalf: ARENA_HALF - 0.5,
    });

    px = colState.x;
    py = colState.y;
    pz = colState.z;
    vx = colState.vx;
    vy = colState.vy;
    vz = colState.vz;
    grounded = colState.grounded;
    lastSafeX = colState.lastSafeX;
    lastSafeY = colState.lastSafeY;
    lastSafeZ = colState.lastSafeZ;
    stuckTimer = colState.stuckTimer;
  };

  const raycastBot = (
    bot: SimBot,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ): { zone: number; t: number } | null => {
    if (bot.state === 4) return null;
    const s = bot.kind === EnemyKind.Boss ? 1.54 : bot.kind === 2 ? 1.25 : bot.kind === 1 ? 0.92 : 1.0;
    const rad = bot.kind === EnemyKind.Boss ? 0.48 : 0.38 * s;
    const hScale = bot.crippled ? 0.55 : 1.0;
    const zones: { zone: number; minY: number; maxY: number; r: number }[] = [
      { zone: 2, minY: bot.y + 1.45 * s * hScale, maxY: bot.y + 1.88 * s * hScale, r: rad * 0.65 },
      { zone: 1, minY: bot.y + 0.78 * s * hScale, maxY: bot.y + 1.45 * s * hScale, r: rad },
      { zone: 3, minY: bot.y, maxY: bot.y + 0.78 * s * hScale, r: rad * 0.92 },
    ];
    let best: { zone: number; t: number } | null = null;
    for (const z of zones) {
      const t = rayAabb(ox, oy, oz, dx, dy, dz, {
        minX: bot.x - z.r,
        minY: z.minY,
        minZ: bot.z - z.r,
        maxX: bot.x + z.r,
        maxY: z.maxY,
        maxZ: bot.z + z.r,
      });
      if (t !== null && (!best || t < best.t)) {
        best = { zone: z.zone, t };
      }
    }
    return best;
  };

  const triggerExplosion = (
    ex: number,
    ey: number,
    ez: number,
    radius: number,
    maxBotDmg: number,
    sourceId: number
  ) => {
    explosions.push({ x: ex, y: ey, z: ez, r: radius, micro: false });
    pushEvent(SimEvKind.Explosion, sourceId, ex, ey, ez, 0, 1, 0, 1.0, 0);

    // Massive acoustic shockwave alerts infected across adjacent wings
    const alertR2 = 42.0 * 42.0;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      if (b.state !== 4 && (b.x - ex) ** 2 + (b.z - ez) ** 2 <= alertR2) {
        b.alerted = true;
      }
    }

    const blastEyeY = Math.max(0.45, ey);

    // Shrapnel damage, crippling, and safe non-phasing blast knockback on zombies
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      if (b.state === 4) continue;
      const dx = b.x - ex;
      const dz = b.z - ez;
      const bDist = Math.hypot(dx, dz);
      if (bDist >= radius) continue;
      if (!hasBlastLineOfSight(ex, blastEyeY, ez, b.x, b.y + 1.05, b.z, colliders)) continue;

      const bDmg = computeBlastDamage(bDist, radius, maxBotDmg);
      if (bDmg <= 0) continue;

      const invD = bDist > 1e-4 ? 1 / bDist : 1;
      const dirX = bDist > 1e-4 ? dx * invD : 0;
      const dirZ = bDist > 1e-4 ? dz * invD : 1;

      b.hp = Math.max(0, b.hp - bDmg);
      b.alerted = true;
      b.flinch = 1.0;
      b.lastZone = 1;

      // Swept non-phasing blast impulse
      const kbFactor = Math.max(0.25, 1 - bDist / radius);
      const kbDist = kbFactor * (b.kind === EnemyKind.Boss ? 0.55 : b.kind === 2 ? 1.15 : 2.1);
      const bRad = getEnemyArchetype(b.kind).radius;
      const pushed = safeKnockbackBot(b.x, b.z, dirX, dirZ, kbDist, bRad, colliders);
      b.x = pushed.x;
      b.z = pushed.z;

      if (!b.crippled && b.hp > 0 && bDist < radius * 0.65) {
        b.crippled = true;
        pushEvent(SimEvKind.BotCrippled, b.id, b.x, b.y + 0.5, b.z, dirX, 0, dirZ, 1.0, 3);
      }

      pushEvent(
        SimEvKind.BotHit,
        b.id,
        b.x,
        b.y + 1.1,
        b.z,
        dirX,
        0.25,
        dirZ,
        Math.min(1.8, bDmg / 48),
        1
      );

      if (b.hp <= 0) {
        b.state = 4;
        kills++;
        pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.0, b.z, dirX, 0.35, dirZ, 1.4, 1);
      }
    }

    // Staggered chain-detonation on nearby intact fuel barrels
    for (let i = 0; i < barrels.length; i++) {
      const br = barrels[i];
      if (br.state !== 0) continue;
      const brDist = Math.hypot(br.x - ex, br.z - ez);
      if (brDist > 0.25 && brDist < radius * 0.92) {
        if (hasBlastLineOfSight(ex, blastEyeY, ez, br.x, br.y + 0.65, br.z, colliders)) {
          br.state = 1; // armed for chain detonation
          pendingBarrelChains.push({ br, timer: 0.14 + Math.min(0.16, brDist * 0.02) });
        }
      }
    }

    // Player shockwave trauma, exposure flash, tinnitus, and fair LOS-checked self-damage
    const pDist = Math.hypot(px - ex, pz - ez);
    if (pDist < 15.0) {
      const prox = 1 - pDist / 15.0;
      camShake = Math.min(1.4, camShake + prox * 0.72);
      expFlash = Math.max(expFlash, prox * 0.82);
      tinnitusLevel = Math.min(1.0, Math.max(tinnitusLevel, prox * 0.95));

      const selfRadius = radius * 0.82;
      if (pDist < selfRadius && playerHp > 0 && hasBlastLineOfSight(ex, blastEyeY, ez, px, eyeY() - 0.3, pz, colliders)) {
        const selfDmg = Math.min(58, computeBlastDamage(pDist, selfRadius, 58));
        if (selfDmg > 0) {
          playerHp = Math.max(0, playerHp - selfDmg);
          timeSinceDmg = 0;
          damageFlash = Math.min(1.0, damageFlash + 0.85);
          const invP = pDist > 1e-4 ? 1 / pDist : 1;
          const ax = (px - ex) * invP;
          const az = (pz - ez) * invP;
          const rgtX = Math.cos(yaw);
          const rgtZ = -Math.sin(yaw);
          hurtRoll = Math.max(-0.22, Math.min(0.22, -(ax * rgtX + az * rgtZ) * 0.18));
          pushEvent(SimEvKind.PlayerHurt, sourceId, ex, ey, ez, ax, 0, az, Math.min(1.3, selfDmg / 32), 0);
        }
      }
    }
  };

  const stepSimTick = () => {
    ticks += 1n;
    if (missionActive && !missionCleared && playerHp > 0) {
      missionTime += FIXED_DT;
      const targetCrouch = inpCrouch ? 1 : 0;
      crouchBlend += (targetCrouch - crouchBlend) * Math.min(1, 15 * FIXED_DT);
      const targetAds = inpAds && !inpSprint ? 1 : 0;
      adsBlend += (targetAds - adsBlend) * Math.min(1, 16 * FIXED_DT);
      const wantsSprint = inpSprint && inpFwd > 0.1 && !inpCrouch && !inpAds;
      const isMovingIntent = Math.hypot(inpFwd, inpStrafe) > 0.1;
      const stamRes = staminaCtrl.step({
        wantsSprint,
        isMoving: isMovingIntent,
        dt: wantsSprint ? FIXED_DT : FIXED_DT * upgradeMods.staminaRegenMult,
      });
      if (stamRes.justExhausted) exhaustedTriggered = true;
      const targetSprint = stamRes.canSprint ? 1 : 0;
      tacSprintBlend += (targetSprint - tacSprintBlend) * Math.min(1, 12 * FIXED_DT);
      leanAmt += (inpLean - leanAmt) * Math.min(1, 14 * FIXED_DT);

      // Free, fluid AAA movement speeds & crisp stop/start acceleration
      const moveSpeed = inpCrouch ? 2.25 : targetSprint > 0.5 ? 6.15 : inpAds ? 2.55 : 3.85;
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      const rgtX = Math.cos(yaw);
      const rgtZ = -Math.sin(yaw);
      let mx = fwdX * inpFwd + rgtX * inpStrafe;
      let mz = fwdZ * inpFwd + rgtZ * inpStrafe;
      const mlen = Math.hypot(mx, mz);
      if (mlen > 1) {
        mx /= mlen;
        mz /= mlen;
      }
      const accel = grounded ? (mlen > 0.05 ? 22.0 : 19.0) : 4.6;
      const blend = 1 - Math.exp(-accel * FIXED_DT);
      vx += (mx * moveSpeed - vx) * blend;
      vz += (mz * moveSpeed - vz) * blend;
      if (grounded && mlen < 0.05 && Math.hypot(vx, vz) < 0.03) {
        vx = 0;
        vz = 0;
      }

      // Coyote time + jump input buffer for crisp, never-eaten jumps
      if (grounded) coyoteTimer = 0.10;
      else coyoteTimer = Math.max(0, coyoteTimer - FIXED_DT);
      if (inpJump && !prevJumpPressed) jumpBufferTimer = 0.10;
      else jumpBufferTimer = Math.max(0, jumpBufferTimer - FIXED_DT);
      prevJumpPressed = inpJump;

      if (jumpBufferTimer > 0 && coyoteTimer > 0) {
        vy = 5.0;
        grounded = false;
        coyoteTimer = 0;
        jumpBufferTimer = 0;
        if (staminaCtrl.consumeJump()) exhaustedTriggered = true;
      }

      const prevY = py;
      const wasGrounded = grounded;
      const prevVy = vy;
      vy -= 13.2 * FIXED_DT;
      px += vx * FIXED_DT;
      py += vy * FIXED_DT;
      pz += vz * FIXED_DT;
      resolvePlayerAabb(prevY, mlen > 0.05);
      if (!wasGrounded && grounded && prevVy < -2.4) {
        const mag = Math.min(1, Math.abs(prevVy) / 8.5);
        landImpulse = Math.max(landImpulse, mag * 0.13);
        pushEvent(SimEvKind.Land, 0, px, py, pz, 0, -1, 0, mag, 0);
      }

      const hSpd = Math.hypot(vx, vz);
      if (grounded && hSpd > 0.35) {
        walkPhase += hSpd * FIXED_DT * 2.35;
        strideAccum += hSpd * FIXED_DT;
        if (strideAccum >= 1.92) {
          strideAccum = 0;
          pushEvent(SimEvKind.Footstep, inpCrouch ? 1 : 0, px, py, pz, 0, 1, 0, Math.min(1, hSpd / 6.15), 0);
        }
      }
      breathPhase += FIXED_DT * 1.85;

      timeSinceDmg += FIXED_DT;
      if (timeSinceDmg >= 5.5 && playerHp < 42) {
        playerHp = Math.min(42, playerHp + 4.0 * FIXED_DT);
      }
    }

    // Smooth 180° Quick-Turn whip-pan sweep
    if (quickTurnRemaining > 0) {
      const turnRate = Math.PI / 0.17;
      const stepYaw = Math.min(quickTurnRemaining, turnRate * FIXED_DT);
      yaw += stepYaw;
      quickTurnRemaining = Math.max(0, quickTurnRemaining - stepYaw);
    }

    // Weapon timers & decay
    if (fireCooldown > 0) fireCooldown = Math.max(0, fireCooldown - FIXED_DT);
    if (drawProgress < 1) drawProgress = Math.min(1, drawProgress + FIXED_DT * 2.6);
    if (reloadTimer > 0) {
      reloadTimer = Math.max(0, reloadTimer - FIXED_DT);
      if (reloadTimer === 0) {
        const cap = getWeaponProfile(weaponKind).magSize;
        const need = cap - ammo[weaponKind];
        const take = Math.min(need, reserve[weaponKind]);
        ammo[weaponKind] += take;
        reserve[weaponKind] -= take;
      }
    }
    if (plateTimer > 0) {
      plateTimer = Math.max(0, plateTimer - FIXED_DT);
      if (plateTimer === 0) {
        plateDone = true;
        if (syringes > 0) {
          syringes--;
          playerHp = Math.min(upgradeMods.maxPlayerHp, playerHp + 45);
        }
      }
    }
    if (meleeTimer > 0) meleeTimer = Math.max(0, meleeTimer - FIXED_DT);
    if (meleeCd > 0) meleeCd = Math.max(0, meleeCd - FIXED_DT);
    if (throwCooldown > 0) throwCooldown = Math.max(0, throwCooldown - FIXED_DT);

    // Step live 3D frag grenades (swept bounces + fuse detonation)
    if (activeGrenades.length > 0) {
      const gStep = stepGrenades(activeGrenades, FIXED_DT, colliders, ARENA_HALF - 0.5);
      if (gStep.bounced) {
        grenadeBounceFlag = true;
        if (gStep.bouncePos) {
          const bp = gStep.bouncePos;
          const br2 = 8.5 * 8.5;
          for (let bi = 0; bi < bots.length; bi++) {
            const b = bots[bi];
            if (b.state !== 4 && (b.x - bp.x) ** 2 + (b.z - bp.z) ** 2 <= br2) {
              b.alerted = true;
            }
          }
        }
      }
      for (let di = 0; di < gStep.detonated.length; di++) {
        const dg = gStep.detonated[di];
        triggerExplosion(dg.x, dg.y + 0.14, dg.z, GRENADE_BLAST_RADIUS, 295, dg.id);
      }
    }

    // Step staggered fuel-barrel chain detonations
    for (let ci = pendingBarrelChains.length - 1; ci >= 0; ci--) {
      const ch = pendingBarrelChains[ci];
      ch.timer -= FIXED_DT;
      if (ch.timer <= 0) {
        pendingBarrelChains.splice(ci, 1);
        if (ch.br.state !== 2) {
          ch.br.state = 2;
          triggerExplosion(ch.br.x, ch.br.y + 0.6, ch.br.z, 7.0, 275, ch.br.id);
        }
      }
    }

    muzzleFlash *= Math.exp(-26 * FIXED_DT);
    recKick *= Math.exp(-16 * FIXED_DT);
    recRoll *= Math.exp(-14 * FIXED_DT);
    dzYaw *= Math.exp(-10 * FIXED_DT);
    dzPitch *= Math.exp(-10 * FIXED_DT);
    landImpulse *= Math.exp(-12 * FIXED_DT);
    damageFlash *= Math.exp(-9 * FIXED_DT);
    camShake *= Math.exp(-7.5 * FIXED_DT);
    expFlash *= Math.exp(-10 * FIXED_DT);
    tinnitusLevel *= Math.exp(-0.62 * FIXED_DT);
    suppression *= Math.exp(-2.8 * FIXED_DT);
    hurtRoll *= Math.exp(-8.5 * FIXED_DT);
    fovImpulse *= Math.exp(-9.5 * FIXED_DT);
    aimPunchP *= Math.exp(-11 * FIXED_DT);
    aimPunchY *= Math.exp(-11 * FIXED_DT);

    const d = aimDir();
    const wHit = nearestWorldHit(px, eyeY(), pz, d.x, d.y, d.z);
    const obsTarget = Math.max(0, Math.min(1, (0.78 - wHit.t) / 0.35));
    wallObs += (obsTarget - wallObs) * Math.min(1, 16 * FIXED_DT);

    // Step infected AI with directional stealth detection, 4 distinct archetype behaviors,
    // geometry-verified doorway navgraph, swept non-phasing collisions, and pack alerts
    // Decoupled 32 Hz Zombie AI & Stealth tick (player movement/weapons stay at full 128 Hz).
    // Cuts zombie collision/LOS CPU by 4x on top of analytical 2D slab raycasts with identical feel.
    if ((Number(ticks) & 3) !== 0) {
      return;
    }
    const AI_DT = FIXED_DT * 4;
    aiSubTick = (aiSubTick + 1) & 1023;
    const navCols = refreshNavColliders();

    nearestAlertDist = 999;
    maxSuspicion = 0;
    const isNightmare = difficultyMode === 'nightmare';
    const spdScale = isNightmare ? 1.18 : 1.0;
    const dmgScale = (isNightmare ? 1.35 : 1.0) * (glassCannonMode ? 2.0 : 1.0);
    const simElapsedSec = Number(ticks) * FIXED_DT;

    stealthPlayerBuf.x = px;
    stealthPlayerBuf.z = pz;
    stealthPlayerBuf.yaw = yaw;
    stealthPlayerBuf.speed = Math.hypot(vx, vz);
    stealthPlayerBuf.crouchBlend = crouchBlend;
    stealthPlayerBuf.sprintBlend = tacSprintBlend;
    stealthPlayerBuf.flashlightOn = flashlightOn;

    barrelObstaclesBuf.length = 0;
    for (let i = 0; i < barrels.length; i++) {
      const br = barrels[i];
      if (br.state === 0) {
        barrelObstaclesBuf.push({ x: br.x, z: br.z, radius: 0.46, active: true });
      }
    }

    let snapCount = 0;
    finisherTargetId = -1;
    finisherTargetKind = -1;
    let bestFinisherDist2 = 2.45 * 2.45;

    if (missionActive && playerHp > 0) {
      for (let bi = 0; bi < bots.length; bi++) {
        const b = bots[bi];
        const arch = getEnemyArchetype(b.kind);
        const bRad = arch.radius;
        b.flinch = Math.max(0, b.flinch - AI_DT * 3.0);
        if (b.specialCooldown > 0) b.specialCooldown = Math.max(0, b.specialCooldown - AI_DT);
        if (b.slamCooldown > 0) b.slamCooldown = Math.max(0, b.slamCooldown - AI_DT);
        if (b.staggerTimer > 0) b.staggerTimer = Math.max(0, b.staggerTimer - AI_DT);

        if (b.state === 4) {
          b.speed = 0;
          b.burnTimer = Math.max(0, b.burnTimer - AI_DT * 1.5);
          b.specialPhase = EnemySpecialPhase.None;
          if (b.deathProg < 1) {
            b.deathProg = Math.min(1, b.deathProg + AI_DT * 0.95);
          }
          continue;
        }

        // Fire burn damage-over-time (Dragon's Breath 12G / burning oil slicks)
        if (b.burnTimer > 0) {
          b.burnTimer = Math.max(0, b.burnTimer - AI_DT);
          b.alerted = true;
          b.suspicion = 1;
          const burnTickDmg = 24.0 * AI_DT * (glassCannonMode ? 1.5 : 1.0);
          b.hp = Math.max(0, b.hp - burnTickDmg);
          if (b.flinch < 0.25) b.flinch = 0.28;
          if (b.hp <= 0) {
            b.state = 4;
            kills++;
            pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.1, b.z, 0, 1, 0, 1.15, 1);
            continue;
          }
        }

        const dx = px - b.x;
        const dz = pz - b.z;
        const distSq = dx * dx + dz * dz;

        // Distant unalerted bots (> 44m away, behind walls & fog) tick ambient shambling at 8 Hz
        const farUnalerted = !b.alerted && distSq > 44.0 * 44.0;
        if (farUnalerted && ((aiSubTick + bi) & 3) !== 0) {
          continue;
        }
        const stepDt = farUnalerted ? AI_DT * 4 : AI_DT;
        const dist = Math.sqrt(distSq);

        // Keep bot strictly outside any wall/furniture/barrel margin
        if (isPointBlocked(b.x, b.z, navCols, bRad, barrelObstaclesBuf)) {
          const freed = separateBotFromColliders(b.x, b.z, navCols, bRad, barrelObstaclesBuf);
          b.x = freed.x;
          b.z = freed.z;
        }

        const clearLine = dist < 34.0 && isSegmentClear(b.x, b.z, px, pz, navCols, 0.2);

        const wasAlerted = b.alerted;
        let investigating = false;
        if (!b.alerted) {
          detectBotBuf.id = b.id;
          detectBotBuf.kind = b.kind;
          detectBotBuf.x = b.x;
          detectBotBuf.z = b.z;
          detectBotBuf.yaw = b.yaw;
          detectBotBuf.alive = true;
          detectBotBuf.alerted = false;
          detectBotBuf.suspicion = b.suspicion;
          const det = evaluateBotDetection(
            detectBotBuf,
            stealthPlayerBuf,
            clearLine && (stealthDarknessMult >= 0.95 || dist < 12.5 || flashlightOn),
            isNightmare,
            stepDt * stealthDarknessMult
          );
          b.suspicion = det.suspicion;
          if (det.suspicion > maxSuspicion && dist < 26.0) {
            maxSuspicion = det.suspicion;
          }
          if (det.investigating) {
            investigating = true;
            b.investigateX = px;
            b.investigateZ = pz;
          }
          if (det.alerted) {
            b.alerted = true;
            b.suspicion = 1;
          }
        } else {
          b.suspicion = 1;
        }

        if (!wasAlerted && b.alerted) {
          const packR = arch.packAlertRadius;
          const packR2 = packR * packR;
          for (let oi = 0; oi < bots.length; oi++) {
            const ob = bots[oi];
            if (ob.state !== 4 && !ob.alerted) {
              const odx = ob.x - b.x;
              const odz = ob.z - b.z;
              if (odx * odx + odz * odz <= packR2) {
                ob.alerted = true;
                ob.suspicion = 1;
              }
            }
          }
          if (dist < 18.0) {
            spotStingTriggered = true;
          }
        }

        if (b.alerted && dist < nearestAlertDist) {
          nearestAlertDist = dist;
        }
        if (b.attackCooldown > 0) b.attackCooldown = Math.max(0, b.attackCooldown - stepDt);

        // Only populate stealth-takedown snapshot for nearby living bots (< 5m)
        if (distSq < 25.0) {
          let snapObj = botSnapshotsBuf[snapCount];
          if (!snapObj) {
            snapObj = { id: 0, kind: 0, x: 0, z: 0, yaw: 0, alive: true, alerted: false, suspicion: 0 };
            botSnapshotsBuf.push(snapObj);
          }
          snapObj.id = b.id;
          snapObj.kind = b.kind;
          snapObj.x = b.x;
          snapObj.z = b.z;
          snapObj.yaw = b.yaw;
          snapObj.alive = true;
          snapObj.alerted = b.alerted;
          snapObj.suspicion = b.suspicion;
          snapCount++;
        }

        // Track closest staggered / crippled / electro-stunned enemy eligible for a brutal combat finisher
        if (distSq < bestFinisherDist2 && clearLine) {
          const isFinishable =
            b.crippled ||
            b.staggerTimer > 0 ||
            b.specialPhase === EnemySpecialPhase.ElectroStunned ||
            b.specialPhase === EnemySpecialPhase.BruteStunned ||
            (b.burnTimer > 0 && b.hp <= b.maxHp * 0.6);
          if (isFinishable) {
            bestFinisherDist2 = distSq;
            finisherTargetId = b.id;
            finisherTargetKind = b.kind;
          }
        }

        // Subject Zero Boss Phase II Enrage Overdrive transition (<= 55% HP)
        if (b.kind === EnemyKind.Boss && !b.bossEnraged && computeBossPhase(b.hp, b.maxHp) === 2) {
          b.bossEnraged = true;
          b.alerted = true;
          b.suspicion = 1;
          b.flinch = 0.85;
          b.slamCooldown = 1.4;
          pushCue(6, b.x, b.y + 2.2, b.z);
          const alertR2 = 28.0 * 28.0;
          for (let oi = 0; oi < bots.length; oi++) {
            const ob = bots[oi];
            if (ob.state !== 4 && (ob.x - b.x) ** 2 + (ob.z - b.z) ** 2 <= alertR2) {
              ob.alerted = true;
              ob.suspicion = 1;
            }
          }
          if (dist < 24.0) {
            const prox = Math.max(0.25, 1 - dist / 24.0);
            camShake = Math.min(1.5, camShake + 0.55 * prox);
            fovImpulse = Math.min(7.5, fovImpulse + 4.2 * prox);
            suppression = Math.min(1.0, suppression + 0.45 * prox);
          }
        }

        const bossRageSpd = b.kind === EnemyKind.Boss && b.bossEnraged ? 1.24 : 1.0;
        const bossRageDmg = b.kind === EnemyKind.Boss && b.bossEnraged ? 1.25 : 1.0;
        const lungeReach = arch.lungeReach;
        const meleeDmg = Math.round(arch.meleeDamage * dmgScale * bossRageDmg);
        const chaseSpd = arch.chaseSpeed * spdScale * bossRageSpd * (b.crippled ? 0.48 : 1.0);
        const patrolSpd = arch.patrolSpeed * spdScale * bossRageSpd * (b.crippled ? 0.48 : 1.0);

        // --- ARCHETYPE SPECIAL PHASES (ElectroStunned, Brute/Boss Bull-Rush, Wall-Stun, Howler Bio-Shriek, Stalker Leap) ---
        if (
          b.specialPhase === EnemySpecialPhase.BruteStunned ||
          b.specialPhase === EnemySpecialPhase.ElectroStunned
        ) {
          b.speed = 0;
          b.state = 0;
          b.specialTimer -= stepDt;
          if (b.specialTimer <= 0) {
            b.specialPhase = EnemySpecialPhase.None;
          }
          continue;
        }

        if (b.specialPhase === EnemySpecialPhase.BruteChargeWindup) {
          b.speed = 0;
          b.state = 2;
          b.yaw = Math.atan2(dx, dz);
          const dLen = dist > 1e-4 ? dist : 1;
          b.chargeDirX = dx / dLen;
          b.chargeDirZ = dz / dLen;
          b.specialTimer -= stepDt;
          if (b.specialTimer <= 0) {
            b.specialPhase = EnemySpecialPhase.BruteCharging;
            b.specialTimer = BRUTE_CHARGE_DURATION_SEC;
          }
          continue;
        }

        if (b.specialPhase === EnemySpecialPhase.BruteCharging) {
          b.state = 1;
          b.specialTimer -= stepDt;
          const stepDist = BRUTE_CHARGE_SPEED * spdScale * stepDt;
          const res = moveBotWithCollisions(
            b.x,
            b.z,
            b.chargeDirX,
            b.chargeDirZ,
            stepDist,
            bRad,
            navCols,
            barrelObstaclesBuf
          );
          b.x = res.x;
          b.z = res.z;
          b.yaw = Math.atan2(b.chargeDirX, b.chargeDirZ);
          b.speed = res.moved / stepDt;

          const postDist = Math.hypot(px - b.x, pz - b.z);
          if (postDist <= (b.kind === EnemyKind.Boss ? 1.55 : 1.32) && isSegmentClear(b.x, b.z, px, pz, navCols, 0.16)) {
            const awayLen = postDist > 1e-4 ? postDist : 1;
            const ax = (px - b.x) / awayLen;
            const az = (pz - b.z) / awayLen;
            const slamDmg = Math.round((b.kind === EnemyKind.Boss ? 44 : 38) * dmgScale);
            playerHp = Math.max(0, playerHp - slamDmg);
            timeSinceDmg = 0;
            damageFlash = 1.0;
            camShake = Math.min(1.5, camShake + 0.65);
            fovImpulse = Math.min(7.0, fovImpulse + 4.0);
            vx += ax * 5.2;
            vz += az * 5.2;
            hurtRoll = Math.max(-0.22, Math.min(0.22, -ax * 0.18));
            pushEvent(SimEvKind.BotAttackHit, b.id, b.x, b.y + 1.5, b.z, -ax, 0, -az, slamDmg, 0);
            pushEvent(SimEvKind.PlayerHurt, b.id, b.x, b.y + 1.4, b.z, ax, 0, az, 1.35, 0);
            b.specialPhase = EnemySpecialPhase.None;
            b.specialCooldown = BRUTE_CHARGE_COOLDOWN_SEC;
            b.attackCooldown = 1.1;
          } else if (res.moved < stepDist * 0.42) {
            // Slammed straight into a concrete wall or pillar -> WALL STUNNED (1.5x crit window!)
            b.specialPhase = EnemySpecialPhase.BruteStunned;
            b.specialTimer = BRUTE_WALL_STUN_SEC;
            b.specialCooldown = BRUTE_CHARGE_COOLDOWN_SEC;
            b.speed = 0;
            b.flinch = 1.0;
            pushCue(2, b.x, b.y + 1.4, b.z);
            if (postDist < 12.0) {
              camShake = Math.min(1.4, camShake + 0.32 * (1 - postDist / 12.0));
            }
          } else if (b.specialTimer <= 0) {
            b.specialPhase = EnemySpecialPhase.None;
            b.specialCooldown = BRUTE_CHARGE_COOLDOWN_SEC;
          }
          continue;
        }

        if (b.specialPhase === EnemySpecialPhase.HowlerShriekWindup) {
          b.speed = 0;
          b.state = 2;
          b.yaw = Math.atan2(dx, dz);
          b.specialTimer -= stepDt;
          if (b.specialTimer <= 0) {
            // Unleash Sonic Bio-Shriek! Wakes every infected within 32m & shocks player
            b.specialPhase = EnemySpecialPhase.None;
            b.specialCooldown = HOWLER_SHRIEK_COOLDOWN_SEC;
            pushCue(4, b.x, b.y + 1.5, b.z);
            const r2 = HOWLER_SHRIEK_ALERT_RADIUS * HOWLER_SHRIEK_ALERT_RADIUS;
            for (let oi = 0; oi < bots.length; oi++) {
              const ob = bots[oi];
              if (ob.state !== 4 && (ob.x - b.x) ** 2 + (ob.z - b.z) ** 2 <= r2) {
                ob.alerted = true;
                ob.suspicion = 1;
              }
            }
            if (dist < 24.0) {
              const prox = Math.max(0.2, 1 - dist / 24.0);
              suppression = Math.min(1.0, suppression + 0.52 * prox);
              tinnitusLevel = Math.min(1.0, Math.max(tinnitusLevel, 0.44 * prox));
              camShake = Math.min(1.4, camShake + 0.36 * prox);
              fovImpulse = Math.min(6.5, fovImpulse + 3.4 * prox);
            }
          }
          continue;
        }

        if (b.specialPhase === EnemySpecialPhase.StalkerLeap) {
          b.specialTimer -= stepDt;
          if (b.specialTimer <= 0) {
            b.specialPhase = EnemySpecialPhase.None;
            b.specialCooldown = STALKER_LEAP_COOLDOWN_SEC;
          }
        }

        // --- STANDARD ATTACK WINDUP / MELEE / SPECIAL TRIGGERS ---
        if (b.windup > 0) {
          b.speed = 0.1;
          b.windup -= stepDt;
          if (b.windup <= 0) {
            b.attackFired = true;
            b.attackCooldown = arch.attackCooldownSec * (isNightmare ? 0.85 : 1.0);
            if (dist <= lungeReach + 0.55 && isSegmentClear(b.x, b.z, px, pz, navCols, 0.16)) {
              const awayLen = dist > 1e-4 ? dist : 1;
              const ax = (px - b.x) / awayLen;
              const az = (pz - b.z) / awayLen;
              playerHp = Math.max(0, playerHp - meleeDmg);
              timeSinceDmg = 0;
              damageFlash = 0.95;
              camShake = Math.min(1.4, camShake + 0.34);
              const mag = Math.max(0.35, Math.min(1.4, meleeDmg / 28));
              const rgtX = Math.cos(yaw);
              const rgtZ = -Math.sin(yaw);
              const sdot = ax * rgtX + az * rgtZ;
              hurtRoll = Math.max(-0.18, Math.min(0.18, -sdot * 0.14 * mag));
              pushEvent(SimEvKind.BotAttackHit, b.id, b.x, b.y + 1.4, b.z, -ax, 0, -az, meleeDmg, 0);
              pushEvent(SimEvKind.PlayerHurt, b.id, b.x, b.y + 1.3, b.z, ax, 0, az, mag, 0);
            }
          }
        } else if (
          b.alerted &&
          b.kind === EnemyKind.Boss &&
          b.bossEnraged &&
          shouldBossTriggerSlam(2, dist, b.slamCooldown, clearLine)
        ) {
          // Subject Zero Phase II Shockwave Cleaver Ground Slam!
          b.slamCooldown = BOSS_SLAM_COOLDOWN_SEC;
          b.attackCooldown = 1.25;
          b.speed = 0;
          b.state = 2;
          b.yaw = Math.atan2(dx, dz);
          pushCue(7, b.x, b.y + 0.4, b.z);
          pushEvent(SimEvKind.BotAttackStart, b.id, b.x, b.y + 1.8, b.z, dx / Math.max(0.1, dist), 0, dz / Math.max(0.1, dist), 1.6, 0);
          if (dist <= BOSS_SLAM_RADIUS && isSegmentClear(b.x, b.z, px, pz, navCols, 0.22)) {
            const awayLen = dist > 1e-4 ? dist : 1;
            const ax = (px - b.x) / awayLen;
            const az = (pz - b.z) / awayLen;
            const falloff = Math.max(0.45, 1.0 - dist / BOSS_SLAM_RADIUS);
            const slamDmg = Math.round(BOSS_SLAM_DAMAGE * falloff * dmgScale);
            playerHp = Math.max(0, playerHp - slamDmg);
            timeSinceDmg = 0;
            damageFlash = Math.min(1.0, damageFlash + 0.9);
            camShake = Math.min(1.6, camShake + 0.78 * falloff);
            fovImpulse = Math.min(7.5, fovImpulse + 4.4 * falloff);
            vx += ax * 5.8 * falloff;
            vz += az * 5.8 * falloff;
            hurtRoll = Math.max(-0.22, Math.min(0.22, -ax * 0.19));
            pushEvent(SimEvKind.BotAttackHit, b.id, b.x, b.y + 0.8, b.z, -ax, 0, -az, slamDmg, 0);
            pushEvent(SimEvKind.PlayerHurt, b.id, b.x, b.y + 0.8, b.z, ax, 0, az, 1.4, 0);
          } else if (dist < 14.0) {
            camShake = Math.min(1.4, camShake + 0.35 * (1 - dist / 14.0));
          }
        } else if (
          b.alerted &&
          (b.kind === EnemyKind.Brute || b.kind === EnemyKind.Boss) &&
          shouldBruteStartCharge(dist, clearLine, b.specialCooldown, b.crippled)
        ) {
          b.specialPhase = EnemySpecialPhase.BruteChargeWindup;
          b.specialTimer = b.kind === EnemyKind.Boss && b.bossEnraged ? BRUTE_CHARGE_WINDUP_SEC * 0.78 : BRUTE_CHARGE_WINDUP_SEC;
          b.yaw = Math.atan2(dx, dz);
          b.speed = 0;
          pushCue(1, b.x, b.y + (b.kind === EnemyKind.Boss ? 2.1 : 1.6), b.z);
          pushEvent(SimEvKind.BotAttackStart, b.id, b.x, b.y + 1.5, b.z, dx / Math.max(0.1, dist), 0, dz / Math.max(0.1, dist), 1.35, 0);
        } else if (
          b.alerted &&
          b.kind === EnemyKind.Howler &&
          shouldHowlerStartShriek(dist, clearLine, b.specialCooldown)
        ) {
          b.specialPhase = EnemySpecialPhase.HowlerShriekWindup;
          b.specialTimer = HOWLER_SHRIEK_WINDUP_SEC;
          b.yaw = Math.atan2(dx, dz);
          b.speed = 0;
          pushCue(3, b.x, b.y + 1.5, b.z);
          pushEvent(SimEvKind.BotAttackStart, b.id, b.x, b.y + 1.5, b.z, dx / Math.max(0.1, dist), 0, dz / Math.max(0.1, dist), 1.2, 0);
        } else if (
          b.alerted &&
          dist <= lungeReach &&
          b.attackCooldown <= 0 &&
          isSegmentClear(b.x, b.z, px, pz, navCols, 0.18)
        ) {
          b.state = 2;
          b.speed = 0;
          b.yaw = Math.atan2(dx, dz);
          b.windup = arch.attackWindupSec * (isNightmare ? 0.85 : 1.0);
          const dirX = dist > 1e-4 ? dx / dist : 0;
          const dirZ = dist > 1e-4 ? dz / dist : 1;
          pushEvent(SimEvKind.BotAttackStart, b.id, b.x, b.y + 1.4, b.z, dirX, 0, dirZ, 1.0, 0);
        } else if (b.alerted && dist < 64) {
          // Stalker mid-range feral leap trigger
          if (
            b.kind === EnemyKind.Stalker &&
            !b.crippled &&
            b.specialPhase === EnemySpecialPhase.None &&
            b.specialCooldown <= 0 &&
            clearLine &&
            dist >= STALKER_LEAP_MIN_DIST &&
            dist <= STALKER_LEAP_MAX_DIST
          ) {
            b.specialPhase = EnemySpecialPhase.StalkerLeap;
            b.specialTimer = STALKER_LEAP_DURATION_SEC;
          }

          b.state = 1;
          b.navTimer -= stepDt;
          b.stuckTimer += stepDt;
          const distToWp = Math.hypot(b.wpX - b.x, b.wpZ - b.z);

          if (b.stuckTimer >= 0.42) {
            const movedSince = Math.hypot(b.x - b.stuckCheckX, b.z - b.stuckCheckZ);
            b.stuckCheckX = b.x;
            b.stuckCheckZ = b.z;
            b.stuckTimer = 0;
            if (movedSince < 0.15) {
              b.navTimer = 0;
            }
          }

          if (b.navTimer <= 0 || distToWp < 0.72) {
            const wp = computeZombieWaypoint(b.x, b.z, px, pz, navCols, barrelObstaclesBuf, bRad);
            b.wpX = wp.x;
            b.wpZ = wp.z;
            b.navTimer = 0.28;
          }

          const wdx = b.wpX - b.x;
          const wdz = b.wpZ - b.z;
          const wDist = Math.hypot(wdx, wdz);
          let dirX = wDist > 0.05 ? wdx / wDist : dx / Math.max(0.01, dist);
          let dirZ = wDist > 0.05 ? wdz / wDist : dz / Math.max(0.01, dist);

          // Stalker agile serpentine dodge when closing open corridors
          if (b.kind === EnemyKind.Stalker && clearLine && b.specialPhase !== EnemySpecialPhase.StalkerLeap) {
            const wDir = computeStalkerWeaveDir(dirX, dirZ, dist, simElapsedSec, b.id, b.crippled);
            dirX = wDir.x;
            dirZ = wDir.z;
          }

          // Smooth pack spacing so multiple zombies fan naturally without piling or jamming doorways
          let sepX = 0;
          let sepZ = 0;
          for (let oi = 0; oi < bots.length; oi++) {
            if (oi === bi) continue;
            const ob = bots[oi];
            if (ob.state === 4) continue;
            const sx = b.x - ob.x;
            const sz = b.z - ob.z;
            const sd2 = sx * sx + sz * sz;
            if (sd2 > 1e-4 && sd2 < 0.82 * 0.82) {
              const sd = Math.sqrt(sd2);
              const w = (0.82 - sd) / 0.82;
              sepX += (sx / sd) * w;
              sepZ += (sz / sd) * w;
            }
          }
          dirX += sepX * 0.42;
          dirZ += sepZ * 0.42;
          const dLen = Math.hypot(dirX, dirZ) || 1;
          dirX /= dLen;
          dirZ /= dLen;

          let spd = dist < 26 ? chaseSpd : patrolSpd;
          if (b.specialPhase === EnemySpecialPhase.StalkerLeap) {
            spd *= STALKER_LEAP_SPEED_MULT;
          } else if (b.kind === EnemyKind.Howler && clearLine && dist < 8.5 && b.specialCooldown > 1.5) {
            // Howlers stalk cautiously at mid-range between shrieks
            spd *= 0.55;
          }

          const res = moveBotWithCollisions(
            b.x,
            b.z,
            dirX,
            dirZ,
            spd * stepDt,
            bRad,
            navCols,
            barrelObstaclesBuf
          );
          b.x = res.x;
          b.z = res.z;
          if (res.moved > 1e-4) {
            b.yaw = Math.atan2(res.moveDirX, res.moveDirZ);
            b.speed = res.moved / stepDt;
          } else {
            b.navTimer = 0;
            b.speed = 0;
          }
        } else if (investigating) {
          // Suspicious enemy pauses & slowly turns/creeps toward noise or glimpse
          const idx = b.investigateX - b.x;
          const idz = b.investigateZ - b.z;
          const idist = Math.hypot(idx, idz);
          if (idist > 0.6) {
            const targetYaw = Math.atan2(idx, idz);
            let diff = targetYaw - b.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            b.yaw += diff * Math.min(1, 3.2 * stepDt);
            const res = moveBotWithCollisions(
              b.x,
              b.z,
              idx / idist,
              idz / idist,
              patrolSpd * 0.42 * stepDt,
              bRad,
              navCols,
              barrelObstaclesBuf
            );
            b.x = res.x;
            b.z = res.z;
            b.speed = res.moved / stepDt;
            b.state = res.moved > 1e-4 ? 1 : 0;
          } else {
            b.speed = 0;
            b.state = 0;
          }
        } else {
          // Ambient shambling around home anchor with full wall/object collision checks
          const tPhase = simElapsedSec * 0.42 + b.id * 1.7;
          const tx = b.homeX + Math.sin(tPhase) * 1.65;
          const tz = b.homeZ + Math.cos(tPhase * 0.8) * 1.65;
          const tdx = tx - b.x;
          const tdz = tz - b.z;
          const td = Math.hypot(tdx, tdz);
          if (td > 0.25) {
            const spd = patrolSpd * 0.48;
            const res = moveBotWithCollisions(
              b.x,
              b.z,
              tdx / td,
              tdz / td,
              spd * stepDt,
              bRad,
              navCols,
              barrelObstaclesBuf
            );
            b.x = res.x;
            b.z = res.z;
            if (res.moved > 1e-4) {
              b.yaw = Math.atan2(res.moveDirX, res.moveDirZ);
              b.speed = res.moved / stepDt;
              b.state = 1;
            } else {
              b.speed = 0;
              b.state = 0;
            }
          } else {
            b.speed = 0;
            b.state = 0;
          }
        }
      }
    }

    const eyeState = deriveStealthEyeState(nearestAlertDist < 24.0, maxSuspicion);
    stealthStateCode = eyeState === 'spotted' ? 2 : eyeState === 'caution' ? 1 : 0;

    botSnapshotsBuf.length = snapCount;
    const tdCand =
      snapCount > 0
        ? findStealthTakedownTarget(
            stealthPlayerBuf,
            botSnapshotsBuf,
            (bx, bz) => isSegmentClear(px, pz, bx, bz, navCols, 0.16)
          )
        : null;
    takedownTargetKind = tdCand ? tdCand.botKind : -1;
  };

  const engine: SimEngineHandle = {
    clear_colliders: () => { colliders.length = 0; navCollidersDirty = true; },
    add_collider: (minX, minY, minZ, maxX, maxY, maxZ) => {
      colliders.push({ minX, minY, minZ, maxX, maxY, maxZ, enabled: true });
      navCollidersDirty = true;
      return colliders.length - 1;
    },
    set_collider_enabled: (idx, enabled) => {
      if (colliders[idx]) {
        colliders[idx].enabled = enabled;
        navCollidersDirty = true;
      }
    },
    clear_destructibles: () => {},
    add_destructible: () => {},
    clear_bots: () => { bots.length = 0; },
    add_bot: (x, y, z, _px, _pz, byaw) => { bots.push(makeBot(bots.length, 0, x, y, z, byaw)); },
    add_enemy: (kind, x, y, z, byaw) => { bots.push(makeBot(bots.length, kind, x, y, z, byaw, false)); },
    add_dormant_enemy: (kind, x, y, z, byaw) => { bots.push(makeBot(bots.length, kind, x, y, z, byaw, true)); },
    deploy_ambush_bot: (kind, x, y, z, byaw) => {
      // 1. Prefer an unused dormant reserve slot matching exact archetype (zero visual hitch)
      let slot = bots.find((b) => b.dormantReserve && b.state === 4 && b.kind === kind);
      // 2. Fallback: recycle a distant killed enemy of the exact same archetype (>16m from player)
      if (!slot) {
        slot = bots.find(
          (b) =>
            b.state === 4 &&
            b.kind === kind &&
            (b.x - px) ** 2 + (b.z - pz) ** 2 > 16.0 * 16.0
        );
      }
      if (!slot) return false;
      const arch = getEnemyArchetype(slot.kind);
      slot.x = x;
      slot.y = y;
      slot.z = z;
      slot.yaw = byaw;
      slot.hp = arch.maxHp;
      slot.maxHp = arch.maxHp;
      slot.legHp = arch.legHp;
      slot.crippled = false;
      slot.alerted = true;
      slot.suspicion = 1.0;
      slot.state = 1;
      slot.speed = 0;
      slot.flinch = 0;
      slot.deathProg = 0;
      slot.lastZone = 0;
      slot.windup = 0;
      slot.attackCooldown = 0.5;
      slot.attackFired = false;
      slot.specialPhase = EnemySpecialPhase.None;
      slot.specialTimer = 0;
      slot.specialCooldown = 2.0;
      slot.investigateX = px;
      slot.investigateZ = pz;
      slot.wpX = x;
      slot.wpZ = z;
      slot.navTimer = 0;
      slot.stuckCheckX = x;
      slot.stuckCheckZ = z;
      slot.stuckTimer = 0;
      return true;
    },
    alert_enemies_in_radius: (x, _y, z, radius) => {
      const r2 = radius * radius;
      for (const b of bots) {
        if (b.state !== 4 && (b.x - x) ** 2 + (b.z - z) ** 2 <= r2) b.alerted = true;
      }
    },
    clear_barrels: () => { barrels.length = 0; },
    add_barrel: (x, y, z) => { barrels.push({ id: barrels.length, x, y, z, state: 0, hp: 35 }); },
    clear_props: () => {},
    add_prop: () => {},
    start_mission: () => { missionActive = true; },
    toggle_he_rounds: () => false,
    he_rounds_enabled: () => false,
    set_hell_mode: () => {},
    toggle_hell_mode: () => false,
    hell_mode: () => false,
    set_pvp_mode: () => {},
    pvp_mode: () => false,
    set_player_pose: (x, y, z, nyaw) => {
      px = x; py = y; pz = z; vx = 0; vy = 0; vz = 0; yaw = nyaw; pitch = 0;
      lastSafeX = x; lastSafeY = y; lastSafeZ = z; stuckTimer = 0; grounded = true;
    },
    unstuck_player: () => {
      const safe = findNearestSafePoint(
        px,
        pz,
        lastSafeX,
        lastSafeY,
        lastSafeZ,
        colliders,
        ASYLUM_SAFE_WAYPOINTS,
        DEFAULT_COLLISION_CONFIG
      );
      px = safe.x;
      py = safe.y;
      pz = safe.z;
      vx = 0;
      vy = 0;
      vz = 0;
      grounded = true;
      stuckTimer = 0;
      lastSafeX = safe.x;
      lastSafeY = safe.y;
      lastSafeZ = safe.z;
      return safe.label;
    },
    set_player_hp: (hp) => { playerHp = Math.max(0, hp); },
    refill_loadout: () => {
      ammo[0] = WEAPON_CFG[0].magSize; reserve[0] = WEAPON_CFG[0].startReserve;
      ammo[1] = WEAPON_CFG[1].magSize; reserve[1] = WEAPON_CFG[1].startReserve;
      ammo[2] = WEAPON_CFG[2].magSize; reserve[2] = WEAPON_CFG[2].startReserve;
      ammo[3] = WEAPON_CFG[3].magSize; reserve[3] = WEAPON_CFG[3].startReserve;
      syringes = 3; grenades = 4;
    },
    player_armor: () => 0,
    set_player_armor: () => {},
    armor_plates: () => syringes,
    set_armor_plates: (p) => { syringes = Math.min(6, p); },
    start_armor_plate: () => {
      if (plateTimer > 0 || syringes === 0 || playerHp <= 0 || playerHp >= upgradeMods.maxPlayerHp - 0.5) return false;
      plateTimer = 1.05;
      return true;
    },
    is_plating: () => plateTimer > 0,
    plate_progress: () => (plateTimer > 0 ? 1 - plateTimer / 1.05 : 0),
    take_plate_completed: () => { const d = plateDone; plateDone = false; return d; },
    apply_aim_punch: (pk, yk) => { aimPunchP += pk; aimPunchY += yk; },
    add_fov_impulse: (deg) => { fovImpulse = Math.max(-5, Math.min(10, fovImpulse + deg)); },
    fov_impulse: () => fovImpulse,
    aim_punch_pitch: () => aimPunchP,
    aim_punch_yaw: () => aimPunchY,
    slide_blend: () => 0,
    take_slide_triggered: () => false,
    vault_blend: () => 0,
    take_vault_triggered: () => false,
    set_weapon_kind: (kind) => {
      const k = Math.max(0, Math.min(3, kind | 0));
      if (k === 3 && !magnumUnlocked) return false;
      if (sidearmOnlyMode && k !== 1 && k !== 3) return false;
      if (k === weaponKind) return false;
      weaponKind = k;
      reloadTimer = 0;
      drawProgress = 0;
      dynamicSpreadRad = (getWeaponProfile(k).stillSpreadDeg * Math.PI) / 180;
      return true;
    },
    weapon_kind: () => weaponKind,
    weapon_draw_progress: () => drawProgress,
    trigger_melee: () => {
      if (meleeCd > 0) return 3;
      meleeTimer = 0.42;
      meleeCd = 0.65;
      if (staminaCtrl.consumeMelee()) exhaustedTriggered = true;
      const d = aimDir();
      for (const b of bots) {
        if (b.state === 4) continue;
        const dist = Math.hypot(b.x - px, b.z - pz);
        if (dist < 2.2 && isSegmentClear(px, pz, b.x, b.z, colliders, 0.16)) {
          const meleeMult = b.specialPhase === EnemySpecialPhase.ElectroStunned ? ARC_TRAP_CRIT_MULT : 1.0;
          b.hp -= Math.round(24 * meleeMult);
          b.alerted = true;
          b.flinch = 1;
          const bRad = getEnemyArchetype(b.kind).radius;
          const kbAmt = b.kind === EnemyKind.Boss ? 0.25 : 0.75;
          const pushed = safeKnockbackBot(b.x, b.z, d.x, d.z, kbAmt, bRad, colliders);
          b.x = pushed.x;
          b.z = pushed.z;
          lastHitX = b.x; lastHitY = b.y + 1.2; lastHitZ = b.z;
          lastHitZone = 1; lastHitCrippled = false; lastHitKilled = b.hp <= 0;
          pushEvent(SimEvKind.BotHit, b.id, b.x, b.y + 1.2, b.z, d.x, d.y, d.z, 0.9, 1);
          if (b.hp <= 0) {
            b.state = 4; kills++;
            pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.2, b.z, d.x, d.y, d.z, 1.0, 1);
          }
          return 1;
        }
      }
      return 0;
    },
    melee_progress: () => (meleeTimer > 0 ? 1 - meleeTimer / 0.42 : 0),
    suppression: () => suppression,
    add_suppression: (amt) => { suppression = Math.min(1, suppression + amt); },
    hurt_roll: () => hurtRoll,
    wall_obstruction: () => wallObs,
    stride_pitch_nod: () => 0,
    set_dynamic_spread: (rad) => {
      dynamicSpreadRad = Math.max(0, Math.min(0.28, rad));
    },
    get_dynamic_spread: () => dynamicSpreadRad,
    is_grounded: () => grounded,
    crouch_blend: () => crouchBlend,
    stamina: () => staminaCtrl.getRatio(),
    is_exhausted: () => staminaCtrl.isExhausted(),
    take_exhausted_trigger: () => {
      const f = exhaustedTriggered;
      exhaustedTriggered = false;
      return f;
    },
    set_difficulty: (mode) => {
      difficultyMode = mode === 'nightmare' ? 'nightmare' : 'survival';
    },
    nearest_alert_bot_dist: () => nearestAlertDist,
    take_spot_sting: () => {
      const f = spotStingTriggered;
      spotStingTriggered = false;
      return f;
    },
    has_los: (ax, ay, az, bx, by, bz) => {
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.05) return true;
      const hit = nearestWorldHit(ax, ay, az, dx / dist, dy / dist, dz / dist);
      return hit.t >= dist - 0.15;
    },
    fill_frame_snapshot: (out) => {
      out[0] = px; out[1] = eyeY(); out[2] = pz;
      out[3] = yaw; out[4] = pitch;
      out[5] = aimPunchP; out[6] = aimPunchY;
      out[7] = walkPhase; out[8] = breathPhase;
      out[9] = Math.hypot(vx, vz);
      out[10] = adsBlend; out[11] = tacSprintBlend;
      out[12] = 0; out[13] = 0;
      out[14] = leanAmt; out[15] = landImpulse;
      out[16] = 0; out[17] = hurtRoll;
      out[18] = camShake; out[19] = fovImpulse;
      out[20] = dzYaw; out[21] = dzPitch;
      out[22] = recKick; out[23] = recRoll;
      out[24] = reloadTimer > 0 ? 1 - reloadTimer / reloadDur : 0;
      out[25] = reloadTimer > 0 ? 1 : 0;
      out[26] = plateTimer > 0 ? 1 - plateTimer / 1.05 : 0;
      out[27] = plateTimer > 0 ? 1 : 0;
      out[28] = meleeTimer > 0 ? 1 - meleeTimer / 0.42 : 0;
      out[29] = drawProgress;
      out[30] = muzzleFlash; out[31] = expFlash;
      out[32] = damageFlash; out[33] = suppression;
      out[34] = wallObs; out[35] = playerHp;
      out[36] = 0; out[37] = syringes;
      out[38] = ammo[weaponKind]; out[39] = reserve[weaponKind];
    },
    add_ammo_and_bombs: (extraRes, extraBombs) => {
      reserve[weaponKind] += extraRes;
      grenades = Math.min(12, grenades + extraBombs);
    },
    add_weapon_ammo: (kind, amount) => {
      const k = Math.max(0, Math.min(3, kind | 0));
      reserve[k] += amount;
    },
    force_breach_destructible: () => false,
    restore_all_destructibles: () => {},
    force_detonate_barrel: (id) => {
      const br = barrels[id];
      if (!br || br.state === 2) return;
      br.state = 2;
      triggerExplosion(br.x, br.y + 0.6, br.z, 7.0, 275, br.id);
    },
    respawn_barrel: (id) => {
      const br = barrels[id];
      if (!br) return;
      br.state = 0;
      br.hp = 35;
    },
    spawn_remote_grenade: (gx, gy, gz, gvx, gvy, gvz) => {
      activeGrenades.push({
        id: nextGrenadeId++,
        x: gx,
        y: Math.max(0.08, gy),
        z: gz,
        vx: gvx,
        vy: gvy,
        vz: gvz,
        rx: 0,
        ry: 0,
        rz: 0,
        avx: 8.5,
        avy: 3.5,
        avz: -6.0,
        fuse: GRENADE_FUSE_SEC,
        maxFuse: GRENADE_FUSE_SEC,
        bounces: 0,
      });
    },
    aim_dir_x: () => aimDir().x,
    aim_dir_y: () => aimDir().y,
    aim_dir_z: () => aimDir().z,
    raycast_world_only_distance: () => {
      const d = aimDir();
      return nearestWorldHit(px, eyeY(), pz, d.x, d.y, d.z).t;
    },
    last_hit_dest_id: () => -1,
    last_thrown_x: () => activeGrenades[activeGrenades.length - 1]?.x ?? px,
    last_thrown_y: () => activeGrenades[activeGrenades.length - 1]?.y ?? eyeY(),
    last_thrown_z: () => activeGrenades[activeGrenades.length - 1]?.z ?? pz,
    last_thrown_vx: () => activeGrenades[activeGrenades.length - 1]?.vx ?? 0,
    last_thrown_vy: () => activeGrenades[activeGrenades.length - 1]?.vy ?? 0,
    last_thrown_vz: () => activeGrenades[activeGrenades.length - 1]?.vz ?? 0,
    reset: () => {
      acc = 0; ticks = 0n; yaw = 0; pitch = 0; px = 0; py = 0; pz = 64; vx = 0; vy = 0; vz = 0;
      lastSafeX = 0; lastSafeY = 0; lastSafeZ = 64; stuckTimer = 0; grounded = true;
      coyoteTimer = 0; jumpBufferTimer = 0; prevJumpPressed = false;
      staminaCtrl.reset(); exhaustedTriggered = false; spotStingTriggered = false; nearestAlertDist = 999;
      maxSuspicion = 0; stealthStateCode = 0; takedownTargetKind = -1;
      specialCues.length = 0; curCue = null;
      activeGrenades.length = 0; pendingBarrelChains.length = 0; grenadeBounceFlag = false;
      throwCooldown = 0; tinnitusLevel = 0; explosions.length = 0; curExp = null;
      playerHp = 100; syringes = difficultyMode === 'nightmare' ? 2 : 3; grenades = difficultyMode === 'nightmare' ? 2 : 4; plateTimer = 0; plateDone = false;
      upgradeMods = computeUpgradeModifiers({ carbine: 0, sidearm: 0, shotgun: 0, conditioning: 0 });
      reloadTimer = 0; fireCooldown = 0; missionTime = 0; missionCleared = false; missionActive = true;
      shotsFired = 0; shotsHit = 0; headshots = 0; kills = 0; eventCount = 0;
      const resScale = difficultyMode === 'nightmare' ? 0.75 : 1.0;
      ammo[0] = WEAPON_CFG[0].magSize; reserve[0] = Math.round(WEAPON_CFG[0].startReserve * resScale);
      ammo[1] = WEAPON_CFG[1].magSize; reserve[1] = Math.round(WEAPON_CFG[1].startReserve * resScale);
      ammo[2] = WEAPON_CFG[2].magSize; reserve[2] = Math.round(WEAPON_CFG[2].startReserve * resScale);
      ammo[3] = WEAPON_CFG[3].magSize; reserve[3] = Math.round(WEAPON_CFG[3].startReserve * resScale);
      magnumUnlocked = false;
      incendiaryShells = 0;
      incendiaryMode = true;
      lastShotIncendiary = false;
      sidearmOnlyMode = false;
      glassCannonMode = false;
      stealthDarknessMult = 1.0;
      quickTurnRemaining = 0;
      finisherTargetId = -1;
      finisherTargetKind = -1;
      dynamicSpreadRad = (getWeaponProfile(weaponKind).stillSpreadDeg * Math.PI) / 180;
      for (const c of colliders) c.enabled = true;
      navCollidersDirty = true;
      for (const br of barrels) { br.state = 0; br.hp = 35; }
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        bots[i] = makeBot(b.id, b.kind, b.homeX, b.homeY, b.homeZ, 0, b.dormantReserve);
      }
    },
    set_input: (fwd, strafe, sprint, crouch, jump, ads, lean, dyaw, dpitch) => {
      const sm = 1 - adsBlend * 0.42;
      yaw += dyaw * sm;
      pitch = Math.max(-1.45, Math.min(1.45, pitch + dpitch * sm));
      dzYaw = Math.max(-0.08, Math.min(0.08, dzYaw + dyaw * sm * 0.35));
      dzPitch = Math.max(-0.06, Math.min(0.06, dzPitch + dpitch * sm * 0.35));
      inpFwd = fwd; inpStrafe = strafe; inpSprint = sprint; inpCrouch = crouch;
      inpJump = jump; inpAds = ads; inpLean = lean;
    },
    step: (frameDt) => {
      acc += Math.max(0, Math.min(0.125, frameDt));
      let n = 0;
      while (acc >= FIXED_DT) {
        stepSimTick();
        acc -= FIXED_DT;
        n++;
      }
      return n;
    },
    throw_grenade: () => {
      if (grenades <= 0 || playerHp <= 0 || throwCooldown > 0) return false;
      grenades--;
      throwCooldown = 0.62;
      const d = aimDir();
      const g = createThrownGrenade(
        nextGrenadeId++,
        px,
        eyeY(),
        pz,
        d.x,
        d.y,
        d.z,
        vx,
        vz,
        colliders,
        GRENADE_FUSE_SEC
      );
      activeGrenades.push(g);
      return true;
    },
    raycast_aim_distance: () => {
      const d = aimDir();
      const oy = eyeY();
      let best = nearestWorldHit(px, oy, pz, d.x, d.y, d.z).t;
      for (const b of bots) {
        const h = raycastBot(b, px, oy, pz, d.x, d.y, d.z);
        if (h && h.t < best) best = h.t;
      }
      return best;
    },
    fire: () => {
      if (fireCooldown > 0 || reloadTimer > 0 || playerHp <= 0) return 3;
      const cfg = getWeaponProfile(weaponKind);
      if (ammo[weaponKind] <= 0) {
        fireCooldown = 0.25;
        pushEvent(SimEvKind.DryFire, weaponKind, px, eyeY(), pz, 0, 0, 0, 1, 0);
        if (reserve[weaponKind] > 0) {
          const rSec = weaponKind === 1 ? cfg.reloadSec * upgradeMods.sidearmReloadMult : cfg.reloadSec;
          reloadDur = rSec;
          reloadTimer = rSec;
          autoReloadFlag = true;
          pushEvent(SimEvKind.Reload, weaponKind, px, eyeY(), pz, 0, 0, 0, 1, 0);
        }
        return 3;
      }
      const firedIncendiary = weaponKind === 2 && incendiaryMode && incendiaryShells > 0;
      lastShotIncendiary = firedIncendiary;
      if (firedIncendiary) {
        incendiaryShells = Math.max(0, incendiaryShells - 1);
      }
      ammo[weaponKind]--;
      shotsFired++;
      fireCooldown = 60 / cfg.rpm;
      muzzleFlash = firedIncendiary ? cfg.muzzleFlashScale * 1.45 : cfg.muzzleFlashScale;
      expFlash = Math.max(
        expFlash,
        firedIncendiary ? 1.15 : weaponKind === 2 ? 0.92 : weaponKind === 3 ? 0.85 : weaponKind === 1 ? 0.34 : 0.48
      );
      const recScale = weaponKind === 0 ? upgradeMods.carbineRecoilMult : 1.0;
      camShake = Math.min(1.4, camShake + cfg.shakeImpulse * recScale);
      recKick = Math.min(0.16, recKick + cfg.recoilKick * recScale);
      recRoll = (shotsFired % 2 === 0 ? 1 : -1) * (weaponKind === 2 || weaponKind === 3 ? 0.048 : weaponKind === 1 ? 0.016 : 0.022) * recScale;
      pitch = Math.min(1.45, pitch + cfg.recoilPitchRad * recScale);

      const oy = eyeY();
      const d = aimDir();
      pushEvent(SimEvKind.Shot, weaponKind, px, oy, pz, d.x, d.y, d.z, cfg.muzzleFlashScale, firedIncendiary ? 1 : 0);
      engine.alert_enemies_in_radius(px, oy, pz, cfg.alertRadius);

      // True dynamic aim accuracy: standing still = laser focus; moving/running = cone bloom;
      // Model 12 12G fires a devastating 10-pellet buckshot spread matching the live circular ring!
      const effectiveSpread = weaponKind === 2 ? dynamicSpreadRad * upgradeMods.shotgunSpreadMult : dynamicSpreadRad;
      const rays =
        cfg.pelletCount > 1
          ? buildBuckshotSpreadRays(d.x, d.y, d.z, shotsFired, adsBlend, cfg.pelletCount, effectiveSpread)
          : [applyAimDispersion(d.x, d.y, d.z, effectiveSpread, shotsFired)];

      // Accumulate multi-pellet hits per bot so all pellets combine cleanly
      const botAccum = new Map<
        SimBot,
        { rawDmg: number; legDmg: number; bestZone: number; bestT: number; hx: number; hy: number; hz: number; rdx: number; rdy: number; rdz: number }
      >();

      let firstWorldHit: { t: number; hx: number; hy: number; hz: number; nx: number; ny: number; nz: number } | null = null;
      const detonateBarrel = (br: SimBarrel) => {
        if (br.state === 2) return;
        br.state = 2;
        triggerExplosion(br.x, br.y + 0.6, br.z, 7.0, 275, br.id);
      };

      for (const r of rays) {
        const wHit = nearestWorldHit(px, oy, pz, r.dx, r.dy, r.dz);
        if (!firstWorldHit) {
          firstWorldHit = {
            t: wHit.t,
            hx: px + r.dx * wHit.t,
            hy: oy + r.dy * wHit.t,
            hz: pz + r.dz * wHit.t,
            nx: wHit.nx,
            ny: wHit.ny,
            nz: wHit.nz,
          };
        }

        // Check explosive barrels along ray
        let bestBarrel: { br: SimBarrel; t: number } | null = null;
        for (const br of barrels) {
          if (br.state !== 0) continue;
          const bt = rayAabb(px, oy, pz, r.dx, r.dy, r.dz, {
            minX: br.x - 0.42,
            minY: br.y,
            minZ: br.z - 0.42,
            maxX: br.x + 0.42,
            maxY: br.y + 1.12,
            maxZ: br.z + 0.42,
          });
          if (bt !== null && bt < wHit.t && (!bestBarrel || bt < bestBarrel.t)) {
            bestBarrel = { br, t: bt };
          }
        }

        let bestBot: { bot: SimBot; zone: number; t: number } | null = null;
        for (const b of bots) {
          const h = raycastBot(b, px, oy, pz, r.dx, r.dy, r.dz);
          if (h && h.t < wHit.t && (!bestBot || h.t < bestBot.t)) {
            bestBot = { bot: b, zone: h.zone, t: h.t };
          }
        }

        if (bestBarrel && (!bestBot || bestBarrel.t < bestBot.t)) {
          bestBarrel.br.hp -= cfg.baseDamage;
          if (bestBarrel.br.hp <= 0) detonateBarrel(bestBarrel.br);
          continue;
        }

        if (bestBot) {
          const { bot, zone, t } = bestBot;
          // Weapon-unique damage profiles & realistic CQB shotgun falloff
          const falloff = weaponKind === 2 ? Math.max(0.30, Math.min(1.0, 1.0 - Math.max(0, t - 9.5) / 20)) : 1.0;
          const headMult = weaponKind === 1 ? cfg.headMult + upgradeMods.sidearmHeadMultBonus : cfg.headMult;
          const mult = zone === 2 ? headMult : zone === 3 ? cfg.legMult : 1.0;
          const dmgUpgrade =
            (weaponKind === 0
              ? upgradeMods.carbineDamageMult
              : weaponKind === 2
                ? upgradeMods.shotgunDamageMult
                : 1.0) * (glassCannonMode ? 2.0 : 1.0);
          const pelletDmg = cfg.baseDamage * dmgUpgrade * mult * falloff;
          const existing = botAccum.get(bot);
          const hx = px + r.dx * t;
          const hy = oy + r.dy * t;
          const hz = pz + r.dz * t;
          if (!existing) {
            botAccum.set(bot, {
              rawDmg: pelletDmg,
              legDmg: zone === 3 ? pelletDmg : 0,
              bestZone: zone,
              bestT: t,
              hx,
              hy,
              hz,
              rdx: r.dx,
              rdy: r.dy,
              rdz: r.dz,
            });
          } else {
            existing.rawDmg += pelletDmg;
            if (zone === 3) existing.legDmg += pelletDmg;
            if (zone === 2 || (zone === 1 && existing.bestZone === 3)) existing.bestZone = zone;
            if (t < existing.bestT) {
              existing.bestT = t;
              existing.hx = hx;
              existing.hy = hy;
              existing.hz = hz;
            }
          }
        }
      }

      if (botAccum.size > 0) {
        shotsHit++;
        let primaryHit: { bot: SimBot; info: { rawDmg: number; legDmg: number; bestZone: number; bestT: number; hx: number; hy: number; hz: number; rdx: number; rdy: number; rdz: number }; crippled: boolean } | null = null;

        for (const [bot, info] of botAccum.entries()) {
          // Electro-stunned targets take 2.0x critical damage; wall-stunned Brutes/Boss take 1.5x!
          const stunnedBonus =
            bot.specialPhase === EnemySpecialPhase.ElectroStunned
              ? ARC_TRAP_CRIT_MULT
              : bot.specialPhase === EnemySpecialPhase.BruteStunned
                ? BRUTE_STUN_DMG_MULT
                : 1.0;
          // Enforce Hard Rule #1: no 1-hit kills on healthy full-HP infected
          const cappedDmg = computeShotgunDamage(info.rawDmg * stunnedBonus, bot.hp, bot.maxHp);
          bot.hp = Math.max(0, bot.hp - cappedDmg);
          bot.alerted = true;
          bot.suspicion = 1;
          bot.flinch = 1.0;
          bot.lastZone = info.bestZone;
          // Headshots or Magnum heavy hits open a 3.2s stagger finisher window!
          if (info.bestZone === 2 || (weaponKind === 3 && cappedDmg >= 65)) {
            bot.staggerTimer = Math.max(bot.staggerTimer, 3.2);
          }
          // Dragon's Breath 12G sets struck infected ablaze for 6.5s!
          if (firedIncendiary && bot.hp > 0) {
            bot.burnTimer = Math.max(bot.burnTimer, 6.5);
            bot.staggerTimer = Math.max(bot.staggerTimer, 2.5);
          }

          // Headshot or heavy blast interrupts Howler Bio-Shriek windup!
          if (
            bot.specialPhase === EnemySpecialPhase.HowlerShriekWindup &&
            (info.bestZone === 2 || cappedDmg >= 38)
          ) {
            bot.specialPhase = EnemySpecialPhase.None;
            bot.specialTimer = 0;
            bot.specialCooldown = 6.5;
            pushCue(5, bot.x, bot.y + 1.5, bot.z);
          }

          // Distinct stopping power & swept safe knockback (never pushes zombies into/through walls or props)
          if (cfg.knockbackMax > 0.05 && info.bestT < (weaponKind === 2 ? 14 : 18)) {
            const arch = getEnemyArchetype(bot.kind);
            const falloffKb = weaponKind === 2 ? Math.max(0.25, 1.0 - info.bestT / 15.0) : 0.7;
            const kb = falloffKb * cfg.knockbackMax * arch.knockbackResist;
            const pushed = safeKnockbackBot(bot.x, bot.z, info.rdx, info.rdz, kb, arch.radius, colliders);
            bot.x = pushed.x;
            bot.z = pushed.z;
          }

          let justCrippled = false;
          if (!bot.crippled && (info.legDmg > 0 || (weaponKind === 2 && info.bestT < 7.5 && info.rawDmg >= 50))) {
            bot.legHp -= Math.max(info.legDmg, weaponKind === 2 ? info.rawDmg * 0.55 : 0);
            if (bot.legHp <= 0) {
              bot.crippled = true;
              justCrippled = true;
              pushEvent(SimEvKind.BotCrippled, bot.id, bot.x, bot.y + 0.5, bot.z, info.rdx, info.rdy, info.rdz, 1.0, 3);
            }
          }

          pushEvent(
            SimEvKind.BotHit,
            bot.id,
            info.hx,
            info.hy,
            info.hz,
            info.rdx,
            info.rdy,
            info.rdz,
            Math.min(1.8, cappedDmg / 32),
            info.bestZone
          );

          if (bot.hp <= 0) {
            bot.state = 4;
            kills++;
            if (info.bestZone === 2) headshots++;
            pushEvent(SimEvKind.BotKilled, bot.id, bot.x, bot.y + 1.0, bot.z, info.rdx, info.rdy, info.rdz, 1.0, info.bestZone);
          }

          if (!primaryHit || info.bestT < primaryHit.info.bestT) {
            primaryHit = { bot, info, crippled: justCrippled };
          }
        }

        if (primaryHit) {
          const { bot, info, crippled } = primaryHit;
          lastHitX = info.hx;
          lastHitY = info.hy;
          lastHitZ = info.hz;
          lastHitNx = -info.rdx;
          lastHitNy = -info.rdy;
          lastHitNz = -info.rdz;
          lastHitWorld = false;
          lastHitZone = info.bestZone;
          lastHitCrippled = crippled;
          lastHitKilled = bot.hp <= 0;
        }
        return 1;
      }

      if (firstWorldHit) {
        lastHitX = firstWorldHit.hx;
        lastHitY = firstWorldHit.hy;
        lastHitZ = firstWorldHit.hz;
        lastHitNx = firstWorldHit.nx;
        lastHitNy = firstWorldHit.ny;
        lastHitNz = firstWorldHit.nz;
      }
      lastHitWorld = true;
      lastHitZone = 0;
      lastHitKilled = false;
      lastHitCrippled = false;
      return 0;
    },
    reload: () => {
      const cfg = getWeaponProfile(weaponKind);
      if (reloadTimer > 0 || ammo[weaponKind] >= cfg.magSize || reserve[weaponKind] <= 0) return false;
      const rSec = weaponKind === 1 ? cfg.reloadSec * upgradeMods.sidearmReloadMult : cfg.reloadSec;
      reloadDur = rSec;
      reloadTimer = rSec;
      pushEvent(SimEvKind.Reload, weaponKind, px, eyeY(), pz, 0, 0, 0, 1, 0);
      return true;
    },
    take_auto_reload: () => { const f = autoReloadFlag; autoReloadFlag = false; return f; },
    take_footstep: () => false,
    take_bot_fired: (i) => {
      const b = bots[i];
      if (!b || !b.attackFired) return false;
      b.attackFired = false;
      return true;
    },
    take_grenade_bounce: () => {
      const f = grenadeBounceFlag;
      grenadeBounceFlag = false;
      return f;
    },
    pop_explosion: () => { curExp = explosions.shift() ?? null; return curExp !== null; },
    last_exp_x: () => curExp?.x ?? 0,
    last_exp_y: () => curExp?.y ?? 0,
    last_exp_z: () => curExp?.z ?? 0,
    last_exp_radius: () => curExp?.r ?? 0,
    last_exp_is_micro: () => curExp?.micro ?? false,
    pop_breach: () => false,
    last_breach_id: () => 0, last_breach_kind: () => 0,
    last_breach_x: () => 0, last_breach_y: () => 0, last_breach_z: () => 0,
    last_breach_sx: () => 0, last_breach_sy: () => 0, last_breach_sz: () => 0,
    last_breach_ix: () => 0, last_breach_iy: () => 0, last_breach_iz: () => 0,
    destructible_count: () => 0,
    destructible_stage: () => 0,
    destructible_hp_ratio: () => 1,
    breaches_count: () => 0,
    tick_count: () => ticks,
    cam_x: () => px, cam_y: () => eyeY(), cam_z: () => pz,
    cam_yaw: () => yaw, cam_pitch: () => pitch,
    walk_phase: () => walkPhase, breath_phase: () => breathPhase,
    player_speed: () => Math.hypot(vx, vz),
    ads_blend: () => adsBlend, tac_sprint_blend: () => tacSprintBlend,
    lean_amount: () => leanAmt, landing_impulse: () => landImpulse,
    weapon_deadzone_yaw: () => dzYaw, weapon_deadzone_pitch: () => dzPitch,
    weapon_recoil_kickback: () => recKick, weapon_recoil_roll: () => recRoll,
    reload_progress: () => (reloadTimer > 0 ? 1 - reloadTimer / reloadDur : 0),
    ammo: () => ammo[weaponKind], reserve_ammo: () => reserve[weaponKind],
    grenade_count: () => grenades, is_reloading: () => reloadTimer > 0,
    muzzle_flash: () => muzzleFlash, exposure_spike: () => expFlash,
    camera_shake: () => camShake, tinnitus: () => tinnitusLevel,
    player_hp: () => playerHp, damage_flash: () => damageFlash,
    player_max_hp: () => upgradeMods.maxPlayerHp,
    set_upgrade_tiers: (carbine, sidearm, shotgun, conditioning) => {
      const prevMax = upgradeMods.maxPlayerHp;
      upgradeMods = computeUpgradeModifiers({ carbine, sidearm, shotgun, conditioning });
      if (upgradeMods.maxPlayerHp > prevMax && playerHp > 0) {
        playerHp = Math.min(upgradeMods.maxPlayerHp, playerHp + (upgradeMods.maxPlayerHp - prevMax));
      }
    },
    mission_time: () => missionTime, mission_cleared: () => missionCleared,
    shots_fired: () => shotsFired, shots_hit: () => shotsHit,
    headshots: () => headshots, kills: () => kills,
    last_hit_x: () => lastHitX, last_hit_y: () => lastHitY, last_hit_z: () => lastHitZ,
    last_hit_nx: () => lastHitNx, last_hit_ny: () => lastHitNy, last_hit_nz: () => lastHitNz,
    last_hit_is_world: () => lastHitWorld, last_hit_zone: () => lastHitZone,
    last_hit_killed: () => lastHitKilled, last_hit_crippled: () => lastHitCrippled,
    prop_count: () => 0,
    prop_x: () => 0, prop_y: () => 0, prop_z: () => 0,
    prop_rx: () => 0, prop_ry: () => 0, prop_rz: () => 0,
    barrel_count: () => barrels.length,
    barrel_x: (i) => barrels[i]?.x ?? 0,
    barrel_y: (i) => barrels[i]?.y ?? 0,
    barrel_z: (i) => barrels[i]?.z ?? 0,
    barrel_rx: () => 0, barrel_ry: () => 0, barrel_rz: () => 0,
    barrel_state: (i) => barrels[i]?.state ?? 0,
    active_grenade_count: () => activeGrenades.length,
    grenade_x: (i) => activeGrenades[i]?.x ?? 0,
    grenade_y: (i) => activeGrenades[i]?.y ?? 0,
    grenade_z: (i) => activeGrenades[i]?.z ?? 0,
    grenade_rx: (i) => activeGrenades[i]?.rx ?? 0,
    grenade_ry: (i) => activeGrenades[i]?.ry ?? 0,
    grenade_rz: (i) => activeGrenades[i]?.rz ?? 0,
    grenade_fuse_ratio: (i) => {
      const g = activeGrenades[i];
      return g ? Math.max(0, Math.min(1, g.fuse / g.maxFuse)) : 0;
    },
    bot_count: () => bots.length,
    active_bot_count: () => bots.filter((b) => b.state !== 4).length,
    bot_x: (i) => bots[i]?.x ?? 0,
    bot_y: (i) => bots[i]?.y ?? 0,
    bot_z: (i) => bots[i]?.z ?? 0,
    bot_yaw: (i) => bots[i]?.yaw ?? 0,
    bot_state: (i) => bots[i]?.state ?? 4,
    bot_hp: (i) => bots[i]?.hp ?? 0,
    bot_move_speed: (i) => bots[i]?.speed ?? 0,
    bot_flinch: (i) => bots[i]?.flinch ?? 0,
    bot_death_progress: (i) => bots[i]?.deathProg ?? 0,
    bot_kind: (i) => bots[i]?.kind ?? 0,
    bot_max_hp: (i) => bots[i]?.maxHp ?? 135,
    bot_crippled: (i) => bots[i]?.crippled ?? false,
    bot_last_hit_zone: (i) => bots[i]?.lastZone ?? 0,
    bot_attack_windup: (i) => bots[i]?.windup ?? 0,
    bot_special_phase: (i) => bots[i]?.specialPhase ?? 0,
    bot_suspicion: (i) => bots[i]?.suspicion ?? 0,
    set_flashlight_on: (on) => { flashlightOn = on; },
    stealth_suspicion: () => maxSuspicion,
    stealth_state: () => stealthStateCode,
    stealth_takedown_target_kind: () => takedownTargetKind,
    try_stealth_takedown: () => {
      if (meleeCd > 0 || playerHp <= 0) return 0;
      const snaps: StealthBotSnapshot[] = [];
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        if (b.state !== 4 && !b.alerted) {
          snaps.push({
            id: b.id,
            kind: b.kind,
            x: b.x,
            z: b.z,
            yaw: b.yaw,
            alive: true,
            alerted: false,
            suspicion: b.suspicion,
          });
        }
      }
      const cand = findStealthTakedownTarget(
        {
          x: px,
          z: pz,
          yaw,
          speed: Math.hypot(vx, vz),
          crouchBlend,
          sprintBlend: tacSprintBlend,
          flashlightOn,
        },
        snaps,
        (bx, bz) => isSegmentClear(px, pz, bx, bz, colliders, 0.16)
      );
      if (!cand) return 0;
      const b = bots[cand.botId];
      if (!b || b.state === 4) return 0;

      meleeTimer = 0.48;
      meleeCd = 0.72;
      camShake = Math.min(1.2, camShake + 0.24);
      fovImpulse = Math.min(5.0, fovImpulse + 3.2);
      const d = aimDir();
      lastHitX = b.x;
      lastHitY = b.y + 1.48;
      lastHitZ = b.z;
      lastHitZone = 2;
      lastHitCrippled = false;

      // Ultra-quiet whisper radius (2.8m) so nearby corridors remain completely unaware
      for (const ob of bots) {
        if (ob.id !== b.id && ob.state !== 4 && !ob.alerted) {
          if ((ob.x - b.x) ** 2 + (ob.z - b.z) ** 2 <= 2.8 * 2.8) {
            ob.suspicion = Math.max(ob.suspicion, 0.7);
          }
        }
      }

      if (cand.isOneShot) {
        b.hp = 0;
        b.state = 4;
        b.flinch = 1.0;
        b.lastZone = 2;
        kills++;
        headshots++;
        lastHitKilled = true;
        takedownTargetKind = -1;
        pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.45, b.z, d.x, d.y, d.z, 1.25, 2);
        return 1;
      }

      // Brute rear ambush: massive 140 damage + 1.85s heavy stagger window!
      b.hp = Math.max(1, b.hp - cand.damage);
      b.alerted = true;
      b.suspicion = 1;
      b.flinch = 1.0;
      b.specialPhase = EnemySpecialPhase.BruteStunned;
      b.specialTimer = 1.85;
      lastHitKilled = false;
      takedownTargetKind = -1;
      pushEvent(SimEvKind.BotHit, b.id, b.x, b.y + 1.45, b.z, d.x, d.y, d.z, 1.5, 2);
      return 2;
    },
    pop_special_cue: () => {
      curCue = specialCues.shift() ?? null;
      return curCue ? curCue.code : 0;
    },
    last_cue_x: () => curCue?.x ?? px,
    last_cue_y: () => curCue?.y ?? eyeY(),
    last_cue_z: () => curCue?.z ?? pz,
    events_ptr: () => 0,
    events_len: () => eventCount,
    event_stride: () => EVENT_STRIDE,
    clear_events: () => { eventCount = 0; },
    emit_world_event: (kind, id, x, y, z, dx, dy, dz, mag, zone) => {
      pushEvent(kind as SimEvKind, id, x, y, z, dx, dy, dz, mag, zone);
    },
    apply_arc_shock: (ax, az, radius) => {
      let hitCount = 0;
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        if (b.state === 4) continue;
        const dist = Math.hypot(b.x - ax, b.z - az);
        if (dist > radius) continue;
        if (dist > 2.4 && !hasBlastLineOfSight(ax, 1.45, az, b.x, b.y + 1.15, b.z, colliders)) continue;
        const isHeavy = b.kind === EnemyKind.Brute || b.kind === EnemyKind.Boss;
        const { damage, stunSec } = computeArcShockImpact(dist, isHeavy, b.hp, b.maxHp);
        if (damage <= 0) continue;
        b.hp = Math.max(0, b.hp - damage);
        b.alerted = true;
        b.suspicion = 1;
        b.flinch = 1.0;
        b.windup = 0;
        b.specialPhase = EnemySpecialPhase.ElectroStunned;
        b.specialTimer = stunSec;
        b.lastZone = 1;
        hitCount++;
        const invD = dist > 1e-4 ? 1 / dist : 1;
        const dx = (b.x - ax) * invD;
        const dz = (b.z - az) * invD;
        pushEvent(SimEvKind.BotHit, b.id, b.x, b.y + 1.25, b.z, dx, 0.35, dz, Math.min(2.0, damage / 42), 1);
        if (b.hp <= 0) {
          b.state = 4;
          kills++;
          pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.15, b.z, dx, 0.35, dz, 1.5, 1);
        }
      }
      // Subtle shockwave tremor for player if close to arc relay
      const pDist = Math.hypot(px - ax, pz - az);
      if (pDist < 12.0) {
        const prox = 1 - pDist / 12.0;
        camShake = Math.min(1.4, camShake + 0.28 * prox);
        expFlash = Math.max(expFlash, 0.36 * prox);
      }
      return hitCount;
    },
    boss_index: () => bots.findIndex((b) => b.kind === EnemyKind.Boss),
    boss_hp: () => {
      const b = bots.find((x) => x.kind === EnemyKind.Boss);
      return b ? b.hp : 0;
    },
    boss_max_hp: () => {
      const b = bots.find((x) => x.kind === EnemyKind.Boss);
      return b ? b.maxHp : BOSS_MAX_HP;
    },
    boss_engaged: () => {
      const b = bots.find((x) => x.kind === EnemyKind.Boss);
      if (!b || b.state === 4) return false;
      const dist = Math.hypot(px - b.x, pz - b.z);
      return b.alerted || dist < 17.5 || pz < -33.5;
    },
    boss_enraged: () => {
      const b = bots.find((x) => x.kind === EnemyKind.Boss);
      return Boolean(b && b.state !== 4 && b.bossEnraged);
    },
    boss_stunned: () => {
      const b = bots.find((x) => x.kind === EnemyKind.Boss);
      return Boolean(b && b.state !== 4 && b.specialPhase === EnemySpecialPhase.ElectroStunned);
    },
    set_magnum_unlocked: (unlocked) => {
      magnumUnlocked = Boolean(unlocked);
    },
    is_magnum_unlocked: () => magnumUnlocked,
    add_incendiary_shells: (amount) => {
      incendiaryShells = Math.max(0, Math.min(32, incendiaryShells + (amount | 0)));
      if (incendiaryShells > 0) incendiaryMode = true;
    },
    incendiary_shells: () => incendiaryShells,
    set_incendiary_mode: (enabled) => {
      incendiaryMode = Boolean(enabled);
    },
    is_incendiary_active: () => incendiaryMode && incendiaryShells > 0,
    last_shot_incendiary: () => lastShotIncendiary,
    ignite_bots_in_radius: (ix, iz, radius, durationSec = 6.0) => {
      let count = 0;
      const r2 = radius * radius;
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        if (b.state === 4) continue;
        const dx = b.x - ix;
        const dz = b.z - iz;
        if (dx * dx + dz * dz <= r2) {
          b.burnTimer = Math.max(b.burnTimer, durationSec);
          b.alerted = true;
          b.suspicion = 1;
          count++;
        }
      }
      return count;
    },
    bot_burning: (i) => Boolean(bots[i] && bots[i].burnTimer > 0),
    bot_staggered: (i) =>
      Boolean(
        bots[i] &&
          bots[i].state !== 4 &&
          (bots[i].crippled ||
            bots[i].staggerTimer > 0 ||
            bots[i].specialPhase === EnemySpecialPhase.ElectroStunned ||
            bots[i].specialPhase === EnemySpecialPhase.BruteStunned)
      ),
    finisher_target_kind: () => finisherTargetKind,
    try_combat_finisher: () => {
      if (meleeCd > 0 || playerHp <= 0 || finisherTargetId < 0) return 0;
      const b = bots[finisherTargetId];
      if (!b || b.state === 4) return 0;
      if (Math.hypot(b.x - px, b.z - pz) > 2.65) return 0;

      meleeTimer = 0.45;
      meleeCd = 0.68;
      camShake = Math.min(1.4, camShake + 0.34);
      fovImpulse = Math.min(6.0, fovImpulse + 3.8);
      const d = aimDir();
      lastHitX = b.x;
      lastHitY = b.y + (b.crippled ? 0.65 : 1.42);
      lastHitZ = b.z;
      lastHitZone = 2;
      lastHitCrippled = false;

      if (b.kind === EnemyKind.Boss) {
        b.hp = Math.max(0, b.hp - 260);
        b.flinch = 1.0;
        b.staggerTimer = 0;
        lastHitKilled = b.hp <= 0;
        if (b.hp <= 0) {
          b.state = 4;
          kills++;
          headshots++;
          pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.5, b.z, d.x, d.y, d.z, 1.6, 2);
          finisherTargetId = -1;
          finisherTargetKind = -1;
          return 1;
        }
        pushEvent(SimEvKind.BotHit, b.id, b.x, b.y + 1.5, b.z, d.x, d.y, d.z, 1.8, 2);
        finisherTargetId = -1;
        finisherTargetKind = -1;
        return 2;
      }

      b.hp = 0;
      b.state = 4;
      b.flinch = 1.0;
      b.lastZone = 2;
      kills++;
      headshots++;
      lastHitKilled = true;
      finisherTargetId = -1;
      finisherTargetKind = -1;
      pushEvent(SimEvKind.BotKilled, b.id, b.x, b.y + 1.2, b.z, d.x, d.y, d.z, 1.45, 2);
      return 1;
    },
    trigger_quick_turn: () => {
      if (quickTurnRemaining <= 0.05) {
        quickTurnRemaining = Math.PI;
      }
    },
    set_stealth_darkness_mult: (mult) => {
      stealthDarknessMult = Math.max(0.35, Math.min(1.0, mult));
    },
    set_sidearm_only_mode: (enabled) => {
      sidearmOnlyMode = Boolean(enabled);
      if (sidearmOnlyMode && weaponKind !== 1 && weaponKind !== 3) {
        weaponKind = 1;
        drawProgress = 0;
      }
    },
    set_glass_cannon_mode: (enabled) => {
      glassCannonMode = Boolean(enabled);
    },
    clear_active_bots_to_dormant: () => {
      for (const b of bots) {
        b.state = 4;
        b.hp = 0;
        b.y = -40;
        b.deathProg = 1;
        b.dormantReserve = true;
        b.alerted = false;
        b.burnTimer = 0;
        b.staggerTimer = 0;
        b.crippled = false;
      }
    },
  };

  return { engine, memory };
}
