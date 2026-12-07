import os from 'node:os';
import { WsLiteServer } from './wsLite.mjs';

export const DEFAULT_TARGET_SCORE = 40;
export const PVP_MAX_HP = 150;
export const PVP_MAX_ARMOR = 150;
export const STARTING_PLATES = 2;
export const PLATE_AMOUNT = 50;
export const RESPAWN_DELAY_MS = 3500;
export const SPAWN_SHIELD_MS = 1500;
export const BARREL_RESPAWN_MS = 28000;

/** 8 Tactical far-spawn anchors for 48m x 36m 3-lane compound [x, y, z, yaw]. */
export const TDM_SPAWN_ANCHORS = [
  [0.0, 0.0, 15.2, 0.0],
  [-16.0, 0.0, 14.5, 0.0],
  [16.0, 0.0, 14.5, 0.0],
  [0.0, 0.0, -15.2, Math.PI],
  [-16.0, 0.0, -14.5, Math.PI],
  [16.0, 0.0, -14.5, Math.PI],
  [-20.5, 0.0, 0.0, -Math.PI * 0.5],
  [20.5, 0.0, 0.0, Math.PI * 0.5],
];

/** 7 Symmetrical respawning tactical supply pickups across Killhouse & lanes. */
export const PICKUP_SPAWNS = [
  { id: 0, kind: 'armor', x: 0.0, z: 0.0, respawnMs: 20000 },
  { id: 1, kind: 'medkit', x: -16.5, z: 0.0, respawnMs: 18000 },
  { id: 2, kind: 'medkit', x: 16.5, z: 0.0, respawnMs: 18000 },
  { id: 3, kind: 'ammo', x: 0.0, z: 7.5, respawnMs: 22000 },
  { id: 4, kind: 'ammo', x: 0.0, z: -7.5, respawnMs: 22000 },
  { id: 5, kind: 'armor', x: -12.5, z: 7.5, respawnMs: 22000 },
  { id: 6, kind: 'armor', x: 12.5, z: -7.5, respawnMs: 22000 },
];

export function getLanUrls(port) {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  if (urls.length === 0) {
    urls.push(`http://localhost:${port}`);
  }
  return urls;
}

function pickFarthestSpawn(rivalX, rivalZ, preferredTeam) {
  let best = TDM_SPAWN_ANCHORS[preferredTeam === 'alpha' ? 0 : 3];
  let bestDistSq = -1;
  for (const sp of TDM_SPAWN_ANCHORS) {
    const dx = sp[0] - rivalX;
    const dz = sp[2] - rivalZ;
    const d2 = dx * dx + dz * dz;
    if (d2 > bestDistSq) {
      bestDistSq = d2;
      best = sp;
    }
  }
  return best;
}

function sanitizeName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 14);
  return cleaned.length >= 2 ? cleaned : fallback;
}

function distanceFalloff(dist, weaponKind = 0) {
  if (weaponKind === 2) {
    // M870 Breacher: brutal under 9m, steep pellet falloff beyond 16m
    if (dist <= 9.0) return 1.0;
    if (dist <= 18.0) return 1.0 - ((dist - 9.0) / 9.0) * 0.62;
    return 0.25;
  }
  if (weaponKind === 1) {
    // MP7 PDW: high ROF close, moderate drop past 14m
    if (dist <= 12.0) return 1.0;
    if (dist <= 26.0) return 1.0 - ((dist - 12.0) / 14.0) * 0.34;
    return 0.58;
  }
  if (dist <= 14.0) return 1.0;
  if (dist <= 28.0) return 1.0 - ((dist - 14.0) / 14.0) * 0.22;
  return 0.72;
}

export function interpolateRewoundPose(hist, targetTimeMs, fallback) {
  if (!hist || hist.length === 0) {
    return fallback;
  }
  if (targetTimeMs <= hist[0].t) {
    return hist[0];
  }
  const last = hist[hist.length - 1];
  if (targetTimeMs >= last.t) {
    return last;
  }
  for (let i = 0; i < hist.length - 1; i++) {
    const a = hist[i];
    const b = hist[i + 1];
    if (a.t <= targetTimeMs && targetTimeMs <= b.t) {
      const u = (targetTimeMs - a.t) / Math.max(1, b.t - a.t);
      return {
        t: targetTimeMs,
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        z: a.z + (b.z - a.z) * u,
        crouch: u >= 0.5 ? b.crouch : a.crouch,
      };
    }
  }
  return last;
}

export function validateHitEnvelope(rw, hx, hy, hz) {
  const horizDist = Math.hypot(hx - rw.x, hz - rw.z);
  const minY = rw.y - 0.35;
  const maxY = rw.y + (rw.crouch ? 1.75 : 2.15);
  return horizDist <= 2.2 && hy >= minY && hy <= maxY;
}

function getRewoundPose(player, targetTimeMs) {
  const fallbackY =
    player.y > 0.8
      ? Math.max(0, player.y - (player.crouch ? 1.05 : 1.66))
      : player.y;
  return interpolateRewoundPose(player.poseHistory, targetTimeMs, {
    x: player.x,
    y: fallbackY,
    z: player.z,
    crouch: player.crouch,
  });
}

export function attachLanGameServer(httpServer, port = 5173) {
  const wss = new WsLiteServer();
  wss.attach(httpServer, '/ws');

  let nextId = 1;
  /** @type {Map<import('./wsLite.mjs').WsClient, any>} */
  const players = new Map();
  let mode = 'solo_warmup';
  let targetScore = DEFAULT_TARGET_SCORE;
  let blackoutTriggered = false;
  const scores = { alpha: 0, bravo: 0 };
  let firstBloodClaimed = false;
  const breachedIds = new Set();
  const detonatedBarrels = new Set();
  const pickupActive = PICKUP_SPAWNS.map(() => true);
  const timers = new Set();

  const lanUrls = getLanUrls(port);

  function addTimer(fn, ms) {
    const handle = setTimeout(() => {
      timers.delete(handle);
      fn();
    }, ms);
    timers.add(handle);
    return handle;
  }

  function clearAllTimers() {
    for (const h of timers) clearTimeout(h);
    timers.clear();
  }

  function getActivePlayers() {
    return Array.from(players.values());
  }

  function findRival(player) {
    for (const other of players.values()) {
      if (other.id !== player.id) return other;
    }
    return null;
  }

  function broadcast(payload, excludeId = -1) {
    for (const p of players.values()) {
      if (p.id !== excludeId) {
        p.client.sendJson(payload);
      }
    }
  }

  function rosterSnapshot() {
    return getActivePlayers().map((p) => ({
      id: p.id,
      team: p.team,
      callsign: p.callsign,
      kills: p.kills,
      deaths: p.deaths,
      headshots: p.headshots,
      breaches: p.breaches,
      hp: Math.round(p.hp),
      armor: Math.round(p.armor),
      alive: p.alive,
    }));
  }

  function startMatchCountdown() {
    clearAllTimers();
    const active = getActivePlayers();
    if (active.length < 2) return;

    mode = '1v1_countdown';
    scores.alpha = 0;
    scores.bravo = 0;
    firstBloodClaimed = false;
    blackoutTriggered = false;
    breachedIds.clear();
    detonatedBarrels.clear();
    for (let i = 0; i < pickupActive.length; i++) pickupActive[i] = true;

    const p0 = active[0];
    const p1 = active[1];
    p0.team = 'alpha';
    p1.team = 'bravo';

    const alphaSpawn = TDM_SPAWN_ANCHORS[0];
    const bravoSpawn = TDM_SPAWN_ANCHORS[3];
    const setups = [
      [p0, alphaSpawn],
      [p1, bravoSpawn],
    ];

    for (const [p, sp] of setups) {
      p.x = sp[0];
      p.y = sp[1];
      p.z = sp[2];
      p.yaw = sp[3];
      p.pitch = 0;
      p.hp = PVP_MAX_HP;
      p.armor = PVP_MAX_ARMOR;
      p.plates = STARTING_PLATES;
      p.alive = true;
      p.kills = 0;
      p.deaths = 0;
      p.headshots = 0;
      p.breaches = 0;
      p.shots = 0;
      p.hits = 0;
      p.streak = 0;
      p.lastHitClaimMs = 0;
      p.spawnShieldUntil = Date.now() + 4500;
      p.lastDamagedAt = Date.now();
    }

    for (const [p, sp] of setups) {
      const rival = p.id === p0.id ? p1 : p0;
      p.client.sendJson({
        type: 'mode_change',
        mode,
        team: p.team,
        spawn: sp,
        targetScore,
        scores,
        pickupStates: [...pickupActive],
        rival: {
          id: rival.id,
          team: rival.team,
          callsign: rival.callsign,
          x: rival.x,
          y: rival.y,
          z: rival.z,
          yaw: rival.yaw,
          hp: rival.hp,
          armor: rival.armor,
          alive: rival.alive,
        },
        roster: rosterSnapshot(),
      });
    }

    const emitCount = (n) => {
      if (players.size < 2) return;
      if (n > 0) {
        broadcast({ type: 'countdown', seconds: n });
        addTimer(() => emitCount(n - 1), 1000);
      } else {
        mode = '1v1_tdm';
        const now = Date.now();
        for (const p of players.values()) {
          p.spawnShieldUntil = now + SPAWN_SHIELD_MS;
        }
        broadcast({ type: 'countdown', seconds: 0 });
        broadcast({
          type: 'mode_change',
          mode: '1v1_tdm',
          targetScore,
          scores,
          pickupStates: [...pickupActive],
          roster: rosterSnapshot(),
        });
      }
    };
    emitCount(3);
  }

  function revertToSoloWarmup(reason = 'rival_left') {
    clearAllTimers();
    mode = 'solo_warmup';
    scores.alpha = 0;
    scores.bravo = 0;
    firstBloodClaimed = false;
    breachedIds.clear();
    detonatedBarrels.clear();
    for (let i = 0; i < pickupActive.length; i++) pickupActive[i] = true;

    const remaining = getActivePlayers();
    if (remaining.length === 1) {
      const p = remaining[0];
      p.team = 'alpha';
      p.alive = true;
      p.hp = PVP_MAX_HP;
      p.armor = PVP_MAX_ARMOR;
      p.plates = STARTING_PLATES;
      p.client.sendJson({
        type: 'mode_change',
        mode: 'solo_warmup',
        reason,
        playerCount: 1,
        team: 'alpha',
        lanUrls,
        pickupStates: [...pickupActive],
        roster: rosterSnapshot(),
      });
    }
  }

  function checkPlayerPickups(player) {
    if (mode !== '1v1_tdm' || !player.alive) return;
    for (let i = 0; i < PICKUP_SPAWNS.length; i++) {
      if (!pickupActive[i]) continue;
      const pk = PICKUP_SPAWNS[i];
      const dx = player.x - pk.x;
      const dz = player.z - pk.z;
      if (dx * dx + dz * dz > 1.45 * 1.45) continue;

      let consumed = false;
      let refillAmmo = false;
      let extraBombs = 0;

      if (pk.kind === 'armor' && (player.armor < PVP_MAX_ARMOR || player.plates < 3)) {
        player.armor = Math.min(PVP_MAX_ARMOR, player.armor + 100);
        player.plates = Math.min(3, player.plates + 1);
        consumed = true;
      } else if (pk.kind === 'medkit' && player.hp < PVP_MAX_HP) {
        player.hp = Math.min(PVP_MAX_HP, player.hp + 95);
        consumed = true;
      } else if (pk.kind === 'ammo') {
        refillAmmo = true;
        extraBombs = 2;
        consumed = true;
      }

      if (!consumed) continue;
      pickupActive[i] = false;
      broadcast({
        type: 'pickup_taken',
        id: pk.id,
        kind: pk.kind,
        playerId: player.id,
        hp: Math.round(player.hp),
        armor: Math.round(player.armor),
        plates: player.plates,
        refillAmmo,
        extraBombs,
      });

      addTimer(() => {
        if (mode !== '1v1_tdm') return;
        pickupActive[i] = true;
        broadcast({ type: 'pickup_respawn', id: pk.id });
      }, pk.respawnMs);
    }
  }

  // 5Hz authoritative PvP passive HP regen tick (starts after 4.2s out of combat)
  const regenInterval = setInterval(() => {
    if (mode !== '1v1_tdm') return;
    const now = Date.now();
    for (const p of players.values()) {
      if (p.alive && p.hp > 0 && p.hp < PVP_MAX_HP && now - p.lastDamagedAt >= 4200) {
        p.hp = Math.min(PVP_MAX_HP, p.hp + 4.4);
        p.client.sendJson({
          type: 'vitals_sync',
          hp: Math.round(p.hp),
          armor: Math.round(p.armor),
          plates: p.plates,
        });
      }
    }
  }, 200);
  if (typeof regenInterval.unref === 'function') {
    regenInterval.unref();
  }

  wss.on('connection', (client) => {
    if (players.size >= 2) {
      client.sendJson({
        type: 'lobby_full',
        message: '1v1 match already has 2 players connected on this LAN.',
      });
      client.close(4000, 'Match full');
      return;
    }

    const id = nextId++;
    const hasAlpha = getActivePlayers().some((p) => p.team === 'alpha');
    const team = hasAlpha ? 'bravo' : 'alpha';
    const spawn = team === 'alpha' ? TDM_SPAWN_ANCHORS[0] : TDM_SPAWN_ANCHORS[3];

    const player = {
      id,
      client,
      team,
      callsign: `OP-0${id}`,
      x: spawn[0],
      y: spawn[1],
      z: spawn[2],
      yaw: spawn[3],
      pitch: 0,
      lean: 0,
      weaponKind: 0,
      crouch: false,
      speed: 0,
      rttMs: 40,
      poseHistory: [],
      hp: PVP_MAX_HP,
      armor: PVP_MAX_ARMOR,
      plates: STARTING_PLATES,
      alive: true,
      spawnShieldUntil: Date.now(),
      lastDamagedAt: Date.now(),
      kills: 0,
      deaths: 0,
      headshots: 0,
      breaches: 0,
      shots: 0,
      hits: 0,
      streak: 0,
      lastHitClaimMs: 0,
    };
    players.set(client, player);

    client.sendJson({
      type: 'welcome',
      playerId: id,
      team,
      callsign: player.callsign,
      mode,
      playerCount: players.size,
      targetScore,
      lanUrls,
      breachedIds: Array.from(breachedIds),
      pickupStates: [...pickupActive],
      roster: rosterSnapshot(),
    });

    if (players.size === 2) {
      startMatchCountdown();
    } else {
      broadcast({ type: 'roster', playerCount: players.size, roster: rosterSnapshot() });
    }

    client.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'ping': {
          if (typeof msg.rtt === 'number' && msg.rtt >= 0 && msg.rtt < 1000) {
            player.rttMs = msg.rtt;
          }
          client.sendJson({ type: 'pong', t: msg.t });
          break;
        }
        case 'set_mode_goal': {
          const g = Number(msg.targetScore);
          if ((g === 40 || g === 100) && mode === 'solo_warmup') {
            targetScore = g;
            broadcast({ type: 'welcome', playerId: player.id, team: player.team, callsign: player.callsign, mode, playerCount: players.size, targetScore, lanUrls, breachedIds: Array.from(breachedIds), pickupStates: [...pickupActive], roster: rosterSnapshot() });
          }
          break;
        }
        case 'set_name': {
          player.callsign = sanitizeName(msg.name, player.callsign);
          broadcast({ type: 'roster', playerCount: players.size, roster: rosterSnapshot() });
          break;
        }
        case 'pose': {
          if (typeof msg.x === 'number') player.x = msg.x;
          if (typeof msg.y === 'number') player.y = msg.y;
          if (typeof msg.z === 'number') player.z = msg.z;
          if (typeof msg.yaw === 'number') player.yaw = msg.yaw;
          if (typeof msg.pitch === 'number') player.pitch = msg.pitch;
          if (typeof msg.lean === 'number') player.lean = Math.max(-1, Math.min(1, msg.lean));
          if (typeof msg.weaponKind === 'number') player.weaponKind = msg.weaponKind | 0;
          player.crouch = Boolean(msg.crouch);
          player.speed = typeof msg.speed === 'number' ? msg.speed : 0;

          const nowPose = Date.now();
          player.poseHistory.push({
            t: nowPose,
            x: player.x,
            y: Math.max(0, player.y - (player.crouch ? 1.05 : 1.66)),
            z: player.z,
            crouch: player.crouch,
          });
          while (player.poseHistory.length > 36 || (player.poseHistory.length > 2 && nowPose - player.poseHistory[0].t > 550)) {
            player.poseHistory.shift();
          }

          checkPlayerPickups(player);

          const rival = findRival(player);
          if (rival) {
            rival.client.sendJson({
              type: 'rival_pose',
              x: player.x,
              y: player.y,
              z: player.z,
              yaw: player.yaw,
              pitch: player.pitch,
              crouch: player.crouch,
              speed: player.speed,
              lean: player.lean,
              weaponKind: player.weaponKind,
            });
          }
          break;
        }
        case 'plate_complete': {
          if (mode !== '1v1_tdm' || !player.alive) return;
          if (player.plates > 0 && player.armor < PVP_MAX_ARMOR) {
            player.plates -= 1;
            player.armor = Math.min(PVP_MAX_ARMOR, player.armor + PLATE_AMOUNT);
            player.client.sendJson({
              type: 'vitals_sync',
              hp: Math.round(player.hp),
              armor: Math.round(player.armor),
              plates: player.plates,
            });
          }
          break;
        }
        case 'fire': {
          player.shots += 1;
          const rival = findRival(player);
          if (rival) {
            rival.client.sendJson({
              type: 'rival_fire',
              ox: msg.ox,
              oy: msg.oy,
              oz: msg.oz,
              hx: msg.hx,
              hy: msg.hy,
              hz: msg.hz,
              px: player.x,
              pz: player.z,
            });
          }
          break;
        }
        case 'grenade_throw': {
          const rival = findRival(player);
          if (rival) {
            rival.client.sendJson({
              type: 'rival_grenade',
              x: msg.x,
              y: msg.y,
              z: msg.z,
              vx: msg.vx,
              vy: msg.vy,
              vz: msg.vz,
            });
          }
          break;
        }
        case 'explosion': {
          const rival = findRival(player);
          if (rival) {
            rival.client.sendJson({
              type: 'explosion',
              x: msg.x,
              y: msg.y,
              z: msg.z,
              radius: msg.radius,
              isMicro: Boolean(msg.isMicro),
            });
            if (mode === '1v1_tdm' && rival.alive && Date.now() >= rival.spawnShieldUntil) {
              const ex = Number(msg.x) || 0;
              const ey = Number(msg.y) || 0;
              const ez = Number(msg.z) || 0;
              const rad = Math.min(9.0, Number(msg.radius) || 6.0);
              const dist = Math.hypot(rival.x - ex, rival.y + 0.9 - ey, rival.z - ez);
              if (dist < rad) {
                const falloff = 1 - dist / rad;
                const dmg = (msg.isMicro ? 26 : 130) * falloff;
                const nx = dist > 0.1 ? (rival.x - ex) / dist : 0;
                const nz = dist > 0.1 ? (rival.z - ez) / dist : 0;
                applyPvpDamage(
                  player,
                  rival,
                  dmg,
                  false,
                  'EXPLOSIVE',
                  rival.x,
                  rival.y + 1.1,
                  rival.z,
                  nx * 6.5 * falloff,
                  nz * 6.5 * falloff
                );
              }
            }
          }
          break;
        }
        case 'hit_claim': {
          if (mode !== '1v1_tdm' || !player.alive) return;
          const rival = findRival(player);
          if (!rival || !rival.alive) return;
          if (Date.now() < rival.spawnShieldUntil) {
            player.client.sendJson({ type: 'hit_shielded' });
            return;
          }

          const wKind = typeof msg.weaponKind === 'number' ? msg.weaponKind | 0 : player.weaponKind;
          const minIntervalMs = wKind === 1 ? 52 : wKind === 2 ? 420 : 72;
          const nowHit = Date.now();
          if (nowHit - player.lastHitClaimMs < minIntervalMs) {
            return;
          }

          // Server-side lag-compensated pose rewind (up to 250ms back)
          const rewindMs = Math.min(250, Math.round((player.rttMs || 40) * 0.5) + 85);
          const rw = getRewoundPose(rival, nowHit - rewindMs);

          const hx = typeof msg.hitX === 'number' ? msg.hitX : rw.x;
          const hy = typeof msg.hitY === 'number' ? msg.hitY : rw.y + (msg.zone === 'head' ? 1.6 : 1.1);
          const hz = typeof msg.hitZ === 'number' ? msg.hitZ : rw.z;
          if (rival.poseHistory.length > 0 && !validateHitEnvelope(rw, hx, hy, hz)) {
            return; // Reject stale/out-of-bounds hit claim beyond rewind envelope
          }

          player.lastHitClaimMs = nowHit;
          const headshot = msg.zone === 'head';
          const dist = Math.hypot(player.x - rw.x, player.z - rw.z);
          const rawBase =
            wKind === 1
              ? headshot
                ? 52
                : 22
              : wKind === 2
                ? headshot
                  ? 105
                  : 58
                : headshot
                  ? 76
                  : 28;
          const baseDmg = rawBase * distanceFalloff(dist, wKind);
          player.hits += 1;

          const dirLen = Math.max(0.1, dist);
          const kx = ((rival.x - player.x) / dirLen) * (headshot ? 1.8 : 1.1);
          const kz = ((rival.z - player.z) / dirLen) * (headshot ? 1.8 : 1.1);

          applyPvpDamage(
            player,
            rival,
            baseDmg,
            headshot,
            msg.weapon || 'MK18 5.56',
            hx,
            hy,
            hz,
            kx,
            kz
          );
          break;
        }
        case 'breach': {
          const bid = Number(msg.id);
          if (!Number.isInteger(bid) || bid < 0) return;
          if (!breachedIds.has(bid)) {
            breachedIds.add(bid);
            player.breaches += 1;
            const rival = findRival(player);
            if (rival) {
              rival.client.sendJson({
                type: 'breach',
                id: bid,
                ix: Number(msg.ix) || 0,
                iy: Number(msg.iy) || 0,
                iz: Number(msg.iz) || 0,
              });
            }
          }
          break;
        }
        case 'barrel_detonate': {
          const barId = Number(msg.id);
          if (!Number.isInteger(barId) || barId < 0 || detonatedBarrels.has(barId)) return;
          detonatedBarrels.add(barId);
          const rival = findRival(player);
          if (rival) {
            rival.client.sendJson({ type: 'barrel_detonate', id: barId });
          }
          if (mode === '1v1_tdm') {
            addTimer(() => {
              if (mode !== '1v1_tdm') return;
              detonatedBarrels.delete(barId);
              broadcast({ type: 'barrel_respawn', id: barId });
            }, BARREL_RESPAWN_MS);
          }
          break;
        }
        case 'rematch': {
          if (mode === 'match_over' && players.size === 2) {
            startMatchCountdown();
          }
          break;
        }
      }
    });

    function applyPvpDamage(
      attacker,
      victim,
      amount,
      headshot,
      weapon,
      hitX,
      hitY,
      hitZ,
      knockX = 0,
      knockZ = 0
    ) {
      if (!victim.alive || mode !== '1v1_tdm') return;
      const now = Date.now();
      const prevArmor = victim.armor;
      const armorHit = prevArmor > 0;

      let hpDmg = amount;
      if (armorHit) {
        const armorShare = headshot ? 0.40 : weapon === 'EXPLOSIVE' ? 0.55 : 0.68;
        const desiredArmor = amount * armorShare;
        const absorbed = Math.min(victim.armor, desiredArmor);
        victim.armor = Math.max(0, victim.armor - absorbed);
        hpDmg = amount - absorbed;
      }

      const armorBroken = prevArmor > 0 && victim.armor <= 0;
      victim.hp = Math.max(0, victim.hp - hpDmg);
      victim.lastDamagedAt = now;

      const roundedTotal = Math.max(1, Math.round(amount));
      attacker.client.sendJson({
        type: 'hit_confirm',
        headshot,
        damage: roundedTotal,
        armorHit,
        armorBroken,
        victimHp: Math.round(victim.hp),
        victimArmor: Math.round(victim.armor),
        hitX,
        hitY,
        hitZ,
      });
      victim.client.sendJson({
        type: 'damage',
        hp: Math.round(victim.hp),
        armor: Math.round(victim.armor),
        damage: roundedTotal,
        armorHit,
        armorBroken,
        headshot,
        attackerX: attacker.x,
        attackerZ: attacker.z,
        knockX,
        knockZ,
      });

      if (victim.hp <= 0) {
        victim.alive = false;
        victim.deaths += 1;
        victim.streak = 0;
        attacker.kills += 1;
        attacker.streak += 1;
        if (headshot) attacker.headshots += 1;
        scores[attacker.team] += 1;

        let callout = '';
        if (!firstBloodClaimed) {
          firstBloodClaimed = true;
          callout = 'FIRST BLOOD';
        } else if (scores[attacker.team] === targetScore - 1) {
          callout = 'MATCH POINT';
        } else if (attacker.streak >= 8) {
          callout = `UNSTOPPABLE x${attacker.streak}`;
        } else if (attacker.streak >= 5) {
          callout = `DOMINATING x${attacker.streak}`;
        } else if (attacker.streak >= 3) {
          callout = `KILLING SPREE x${attacker.streak}`;
        } else if (headshot) {
          callout = 'HEADSHOT ELIMINATION';
        }

        broadcast({
          type: 'kill',
          killerId: attacker.id,
          killerTeam: attacker.team,
          killerName: attacker.callsign,
          victimId: victim.id,
          victimTeam: victim.team,
          victimName: victim.callsign,
          weapon,
          headshot,
          callout,
          scores: { ...scores },
          respawnMs: RESPAWN_DELAY_MS,
          roster: rosterSnapshot(),
        });

        // Mid-match POWER BLACKOUT event at 50% targetScore
        const halfMark = Math.max(5, Math.floor(targetScore / 2));
        if (!blackoutTriggered && scores[attacker.team] >= halfMark && scores[attacker.team] < targetScore) {
          blackoutTriggered = true;
          broadcast({ type: 'blackout', active: true });
          addTimer(() => {
            if (mode === '1v1_tdm') {
              broadcast({ type: 'blackout', active: false });
            }
          }, 22000);
        }

        if (scores[attacker.team] >= targetScore) {
          mode = 'match_over';
          clearAllTimers();
          broadcast({
            type: 'match_over',
            winnerTeam: attacker.team,
            winnerName: attacker.callsign,
            scores: { ...scores },
            roster: rosterSnapshot(),
          });
          return;
        }

        addTimer(() => {
          if (mode !== '1v1_tdm' || !players.has(victim.client)) return;
          const enemy = findRival(victim);
          const sp = enemy
            ? pickFarthestSpawn(enemy.x, enemy.z, victim.team)
            : TDM_SPAWN_ANCHORS[victim.team === 'alpha' ? 0 : 3];
          victim.x = sp[0];
          victim.y = sp[1];
          victim.z = sp[2];
          victim.yaw = sp[3];
          victim.hp = PVP_MAX_HP;
          victim.armor = PVP_MAX_ARMOR;
          victim.plates = STARTING_PLATES;
          victim.alive = true;
          victim.lastHitClaimMs = 0;
          victim.spawnShieldUntil = Date.now() + SPAWN_SHIELD_MS;
          victim.lastDamagedAt = Date.now();

          broadcast({
            type: 'respawn',
            playerId: victim.id,
            team: victim.team,
            x: sp[0],
            y: sp[1],
            z: sp[2],
            yaw: sp[3],
            hp: PVP_MAX_HP,
            armor: PVP_MAX_ARMOR,
            plates: STARTING_PLATES,
            shieldMs: SPAWN_SHIELD_MS,
          });
        }, RESPAWN_DELAY_MS);
      }
    }

    client.on('close', () => {
      players.delete(client);
      if (players.size < 2 && mode !== 'solo_warmup') {
        revertToSoloWarmup('rival_left');
      } else {
        broadcast({ type: 'roster', playerCount: players.size, roster: rosterSnapshot() });
      }
    });
  });

  return { wss, lanUrls };
}
