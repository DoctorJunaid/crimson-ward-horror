import type { PickupKind } from '../game/livingWorld.ts';

export type GameMode = 'solo_warmup' | '1v1_countdown' | '1v1_tdm' | 'match_over';
export type TeamId = 'alpha' | 'bravo';

export interface PlayerStatsRow {
  id: number;
  team: TeamId;
  callsign: string;
  kills: number;
  deaths: number;
  headshots: number;
  breaches: number;
  hp: number;
  armor?: number;
  alive: boolean;
}

export interface WelcomeMsg {
  type: 'welcome';
  playerId: number;
  team: TeamId;
  callsign: string;
  mode: GameMode;
  playerCount: number;
  targetScore: number;
  lanUrls: string[];
  breachedIds: number[];
  pickupStates?: boolean[];
  roster: PlayerStatsRow[];
}

export interface ModeChangeMsg {
  type: 'mode_change';
  mode: GameMode;
  reason?: string;
  team?: TeamId;
  spawn?: [number, number, number, number];
  targetScore?: number;
  playerCount?: number;
  scores?: { alpha: number; bravo: number };
  lanUrls?: string[];
  pickupStates?: boolean[];
  rival?: {
    id: number;
    team: TeamId;
    callsign: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    hp: number;
    armor?: number;
    alive: boolean;
  };
  roster: PlayerStatsRow[];
}

export interface RivalPoseMsg {
  type: 'rival_pose';
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: boolean;
  speed: number;
  lean?: number;
  weaponKind?: number;
}

export interface RivalFireMsg {
  type: 'rival_fire';
  ox: number;
  oy: number;
  oz: number;
  hx: number;
  hy: number;
  hz: number;
  px: number;
  pz: number;
}

export interface HitConfirmMsg {
  headshot: boolean;
  damage: number;
  armorHit: boolean;
  armorBroken: boolean;
  victimHp: number;
  victimArmor: number;
  hitX: number;
  hitY: number;
  hitZ: number;
}

export interface DamageMsg {
  hp: number;
  armor: number;
  damage: number;
  armorHit: boolean;
  armorBroken: boolean;
  headshot: boolean;
  attackerX: number;
  attackerZ: number;
  knockX: number;
  knockZ: number;
}

export interface PickupTakenMsg {
  id: number;
  kind: PickupKind;
  playerId: number;
  hp: number;
  armor: number;
  plates: number;
  refillAmmo: boolean;
  extraBombs: number;
}

export interface KillMsg {
  type: 'kill';
  killerId: number;
  killerTeam: TeamId;
  killerName: string;
  victimId: number;
  victimTeam: TeamId;
  victimName: string;
  weapon: string;
  headshot: boolean;
  callout?: string;
  scores: { alpha: number; bravo: number };
  respawnMs: number;
  roster: PlayerStatsRow[];
}

export interface RespawnMsg {
  type: 'respawn';
  playerId: number;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  armor?: number;
  plates?: number;
  shieldMs: number;
}

export interface MatchOverMsg {
  type: 'match_over';
  winnerTeam: TeamId;
  winnerName: string;
  scores: { alpha: number; bravo: number };
  roster: PlayerStatsRow[];
}

export interface LanCallbacks {
  onStatusChange(connected: boolean, rttMs: number): void;
  onWelcome(msg: WelcomeMsg): void;
  onRoster(playerCount: number, roster: PlayerStatsRow[]): void;
  onModeChange(msg: ModeChangeMsg): void;
  onCountdown(seconds: number): void;
  onRivalPose(msg: RivalPoseMsg): void;
  onRivalFire(msg: RivalFireMsg): void;
  onRivalGrenade(x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  onExplosion(x: number, y: number, z: number, radius: number, isMicro: boolean): void;
  onHitConfirm(msg: HitConfirmMsg): void;
  onHitShielded(): void;
  onDamage(msg: DamageMsg): void;
  onVitalsSync(hp: number, armor: number, plates: number): void;
  onPickupTaken(msg: PickupTakenMsg): void;
  onPickupRespawn(id: number): void;
  onKill(msg: KillMsg): void;
  onRespawn(msg: RespawnMsg): void;
  onRemoteBreach(id: number, ix: number, iy: number, iz: number): void;
  onRemoteBarrelDetonate(id: number): void;
  onRemoteBarrelRespawn(id: number): void;
  onMatchOver(msg: MatchOverMsg): void;
  onLobbyFull(message: string): void;
  onBlackout?(active: boolean): void;
}

export class LanClient {
  private ws: WebSocket | null = null;
  private connected = false;
  private rttMs = 0;
  private lastPoseSentAt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private destroyed = false;

  playerId = 0;

  constructor(private readonly callbacks: LanCallbacks) {
    this.connect();
    this.pingTimer = window.setInterval(() => {
      if (this.connected) {
        this.send({ type: 'ping', t: performance.now(), rtt: this.rttMs });
      }
    }, 2000);
  }

  private connect(): void {
    if (this.destroyed) return;
    const overrideWs = new URLSearchParams(window.location.search).get('ws')?.trim();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url =
      overrideWs && (overrideWs.startsWith('ws://') || overrideWs.startsWith('wss://'))
        ? overrideWs
        : `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.connected = true;
      this.callbacks.onStatusChange(true, this.rttMs);
    });

    ws.addEventListener('message', (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = msg.type as string;
      switch (type) {
        case 'pong': {
          this.rttMs = Math.max(0, Math.round(performance.now() - Number(msg.t || 0)));
          this.callbacks.onStatusChange(true, this.rttMs);
          break;
        }
        case 'welcome': {
          const w = msg as unknown as WelcomeMsg;
          this.playerId = w.playerId;
          this.callbacks.onWelcome(w);
          break;
        }
        case 'roster': {
          this.callbacks.onRoster(
            Number(msg.playerCount || 1),
            (msg.roster as PlayerStatsRow[]) || []
          );
          break;
        }
        case 'mode_change':
          this.callbacks.onModeChange(msg as unknown as ModeChangeMsg);
          break;
        case 'countdown':
          this.callbacks.onCountdown(Number(msg.seconds || 0));
          break;
        case 'rival_pose':
          this.callbacks.onRivalPose(msg as unknown as RivalPoseMsg);
          break;
        case 'rival_fire':
          this.callbacks.onRivalFire(msg as unknown as RivalFireMsg);
          break;
        case 'rival_grenade':
          this.callbacks.onRivalGrenade(
            Number(msg.x),
            Number(msg.y),
            Number(msg.z),
            Number(msg.vx),
            Number(msg.vy),
            Number(msg.vz)
          );
          break;
        case 'explosion':
          this.callbacks.onExplosion(
            Number(msg.x),
            Number(msg.y),
            Number(msg.z),
            Number(msg.radius),
            Boolean(msg.isMicro)
          );
          break;
        case 'hit_confirm':
          this.callbacks.onHitConfirm({
            headshot: Boolean(msg.headshot),
            damage: Number(msg.damage || 0),
            armorHit: Boolean(msg.armorHit),
            armorBroken: Boolean(msg.armorBroken),
            victimHp: Number(msg.victimHp || 0),
            victimArmor: Number(msg.victimArmor || 0),
            hitX: Number(msg.hitX || 0),
            hitY: Number(msg.hitY || 0),
            hitZ: Number(msg.hitZ || 0),
          });
          break;
        case 'hit_shielded':
          this.callbacks.onHitShielded();
          break;
        case 'damage':
          this.callbacks.onDamage({
            hp: Number(msg.hp || 0),
            armor: Number(msg.armor || 0),
            damage: Number(msg.damage || 0),
            armorHit: Boolean(msg.armorHit),
            armorBroken: Boolean(msg.armorBroken),
            headshot: Boolean(msg.headshot),
            attackerX: Number(msg.attackerX || 0),
            attackerZ: Number(msg.attackerZ || 0),
            knockX: Number(msg.knockX || 0),
            knockZ: Number(msg.knockZ || 0),
          });
          break;
        case 'vitals_sync':
          this.callbacks.onVitalsSync(
            Number(msg.hp || 0),
            Number(msg.armor || 0),
            Number(msg.plates || 0)
          );
          break;
        case 'pickup_taken':
          this.callbacks.onPickupTaken({
            id: Number(msg.id),
            kind: (msg.kind as PickupKind) || 'armor',
            playerId: Number(msg.playerId),
            hp: Number(msg.hp || 0),
            armor: Number(msg.armor || 0),
            plates: Number(msg.plates || 0),
            refillAmmo: Boolean(msg.refillAmmo),
            extraBombs: Number(msg.extraBombs || 0),
          });
          break;
        case 'pickup_respawn':
          this.callbacks.onPickupRespawn(Number(msg.id));
          break;
        case 'kill':
          this.callbacks.onKill(msg as unknown as KillMsg);
          break;
        case 'respawn':
          this.callbacks.onRespawn(msg as unknown as RespawnMsg);
          break;
        case 'breach':
          this.callbacks.onRemoteBreach(
            Number(msg.id),
            Number(msg.ix || 0),
            Number(msg.iy || 0),
            Number(msg.iz || 0)
          );
          break;
        case 'barrel_detonate':
          this.callbacks.onRemoteBarrelDetonate(Number(msg.id));
          break;
        case 'barrel_respawn':
          this.callbacks.onRemoteBarrelRespawn(Number(msg.id));
          break;
        case 'match_over':
          this.callbacks.onMatchOver(msg as unknown as MatchOverMsg);
          break;
        case 'blackout':
          this.callbacks.onBlackout?.(Boolean(msg.active));
          break;
        case 'lobby_full':
          this.callbacks.onLobbyFull(String(msg.message || 'Lobby full'));
          break;
      }
    });

    ws.addEventListener('close', () => {
      this.connected = false;
      this.callbacks.onStatusChange(false, this.rttMs);
      if (!this.destroyed && this.reconnectTimer === null) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, 1500);
      }
    });
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  getRtt(): number {
    return this.rttMs;
  }

  sendSetName(name: string): void {
    this.send({ type: 'set_name', name });
  }

  sendPose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    crouch: boolean,
    speed: number,
    lean = 0,
    weaponKind = 0
  ): void {
    const now = performance.now();
    if (now - this.lastPoseSentAt < 28) return;
    this.lastPoseSentAt = now;
    this.send({ type: 'pose', x, y, z, yaw, pitch, crouch, speed, lean, weaponKind });
  }

  sendPlateComplete(): void {
    this.send({ type: 'plate_complete' });
  }

  sendFire(
    ox: number,
    oy: number,
    oz: number,
    hx: number,
    hy: number,
    hz: number
  ): void {
    this.send({ type: 'fire', ox, oy, oz, hx, hy, hz });
  }

  sendGrenadeThrow(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    this.send({ type: 'grenade_throw', x, y, z, vx, vy, vz });
  }

  sendExplosion(x: number, y: number, z: number, radius: number, isMicro: boolean): void {
    this.send({ type: 'explosion', x, y, z, radius, isMicro });
  }

  sendHitClaim(
    zone: 'head' | 'body',
    weapon = 'MK18 5.56',
    hitX = 0,
    hitY = 1.2,
    hitZ = 0,
    weaponKind = 0
  ): void {
    this.send({ type: 'hit_claim', zone, weapon, hitX, hitY, hitZ, weaponKind });
  }

  sendMatchGoal(targetScore: 40 | 100): void {
    this.send({ type: 'set_mode_goal', targetScore });
  }

  sendBreach(id: number, ix: number, iy: number, iz: number): void {
    this.send({ type: 'breach', id, ix, iy, iz });
  }

  sendBarrelDetonate(id: number): void {
    this.send({ type: 'barrel_detonate', id });
  }

  sendRematch(): void {
    this.send({ type: 'rematch' });
  }

  dispose(): void {
    this.destroyed = true;
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }
}
