import { createJsSimFallback } from './simFallback.ts';

export type WasmStatus = 'ready' | 'pending-wasm-build' | 'error';

export interface SimEngineHandle {
  clear_colliders(): void;
  add_collider(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number
  ): number;
  set_collider_enabled(index: number, enabled: boolean): void;
  clear_destructibles(): void;
  add_destructible(
    kind: number,
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    maxHp: number,
    blocksMovement: boolean
  ): void;
  clear_bots(): void;
  add_bot(x: number, y: number, z: number, peekX: number, peekZ: number, yaw: number): void;
  add_enemy(kind: number, x: number, y: number, z: number, yaw: number): void;
  add_dormant_enemy?(kind: number, x: number, y: number, z: number, yaw: number): void;
  deploy_ambush_bot?(kind: number, x: number, y: number, z: number, yaw: number): boolean;
  alert_enemies_in_radius(x: number, y: number, z: number, radius: number): void;
  clear_barrels(): void;
  add_barrel(x: number, y: number, z: number): void;
  clear_props(): void;
  add_prop(x: number, y: number, z: number, hx: number, hy: number, hz: number, mass: number): void;
  start_mission(): void;
  toggle_he_rounds(): boolean;
  he_rounds_enabled(): boolean;
  set_hell_mode(enabled: boolean): void;
  toggle_hell_mode(): boolean;
  hell_mode(): boolean;
  set_pvp_mode(enabled: boolean): void;
  pvp_mode(): boolean;
  set_player_pose(x: number, y: number, z: number, yaw: number): void;
  unstuck_player?(): string;
  set_player_hp(hp: number): void;
  refill_loadout(): void;
  player_armor(): number;
  set_player_armor(armor: number): void;
  armor_plates(): number;
  set_armor_plates(plates: number): void;
  start_armor_plate(): boolean;
  is_plating(): boolean;
  plate_progress(): number;
  take_plate_completed(): boolean;
  apply_aim_punch(
    pitchKick: number,
    yawKick: number,
    kx: number,
    ky: number,
    kz: number,
    armored: boolean
  ): void;
  add_fov_impulse(deg: number): void;
  fov_impulse(): number;
  aim_punch_pitch(): number;
  aim_punch_yaw(): number;
  slide_blend(): number;
  take_slide_triggered(): boolean;
  vault_blend(): number;
  take_vault_triggered(): boolean;
  set_weapon_kind(kind: number): boolean;
  weapon_kind(): number;
  weapon_draw_progress(): number;
  trigger_melee(): number;
  melee_progress(): number;
  suppression(): number;
  add_suppression(amount: number): void;
  hurt_roll(): number;
  wall_obstruction(): number;
  stride_pitch_nod(): number;
  set_dynamic_spread?(rad: number): void;
  get_dynamic_spread?(): number;
  is_grounded?(): boolean;
  crouch_blend?(): number;
  stamina?(): number;
  is_exhausted?(): boolean;
  take_exhausted_trigger?(): boolean;
  set_difficulty?(mode: 'survival' | 'nightmare'): void;
  set_upgrade_tiers?(carbine: number, sidearm: number, shotgun: number, conditioning: number): void;
  player_max_hp?(): number;
  nearest_alert_bot_dist?(): number;
  take_spot_sting?(): boolean;
  has_los(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  fill_frame_snapshot(out: Float32Array): void;
  add_ammo_and_bombs(extraReserve: number, extraBombs: number): void;
  add_weapon_ammo(kind: number, amount: number): void;
  force_breach_destructible(id: number, ix: number, iy: number, iz: number): boolean;
  restore_all_destructibles(): void;
  force_detonate_barrel(id: number): void;
  respawn_barrel(id: number): void;
  spawn_remote_grenade(x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  aim_dir_x(): number;
  aim_dir_y(): number;
  aim_dir_z(): number;
  raycast_world_only_distance(): number;
  last_hit_dest_id(): number;
  last_thrown_x(): number;
  last_thrown_y(): number;
  last_thrown_z(): number;
  last_thrown_vx(): number;
  last_thrown_vy(): number;
  last_thrown_vz(): number;
  reset(): void;
  set_input(
    forward: number,
    strafe: number,
    sprint: boolean,
    crouch: boolean,
    jump: boolean,
    ads: boolean,
    lean: number,
    dyaw: number,
    dpitch: number
  ): void;
  step(frameDt: number): number;
  throw_grenade(): boolean;
  raycast_aim_distance(): number;
  fire(): number;
  reload(): boolean;
  take_auto_reload(): boolean;
  take_footstep(): boolean;
  take_bot_fired(index: number): boolean;
  take_grenade_bounce(): boolean;
  pop_explosion(): boolean;
  last_exp_x(): number;
  last_exp_y(): number;
  last_exp_z(): number;
  last_exp_radius(): number;
  last_exp_is_micro(): boolean;
  pop_breach(): boolean;
  last_breach_id(): number;
  last_breach_kind(): number;
  last_breach_x(): number;
  last_breach_y(): number;
  last_breach_z(): number;
  last_breach_sx(): number;
  last_breach_sy(): number;
  last_breach_sz(): number;
  last_breach_ix(): number;
  last_breach_iy(): number;
  last_breach_iz(): number;
  destructible_count(): number;
  destructible_stage(index: number): number;
  destructible_hp_ratio(index: number): number;
  breaches_count(): number;
  tick_count(): bigint;
  cam_x(): number;
  cam_y(): number;
  cam_z(): number;
  cam_yaw(): number;
  cam_pitch(): number;
  walk_phase(): number;
  breath_phase(): number;
  player_speed(): number;
  ads_blend(): number;
  tac_sprint_blend(): number;
  lean_amount(): number;
  landing_impulse(): number;
  weapon_deadzone_yaw(): number;
  weapon_deadzone_pitch(): number;
  weapon_recoil_kickback(): number;
  weapon_recoil_roll(): number;
  reload_progress(): number;
  ammo(): number;
  reserve_ammo(): number;
  grenade_count(): number;
  is_reloading(): boolean;
  muzzle_flash(): number;
  exposure_spike(): number;
  camera_shake(): number;
  tinnitus(): number;
  player_hp(): number;
  damage_flash(): number;
  mission_time(): number;
  mission_cleared(): boolean;
  shots_fired(): number;
  shots_hit(): number;
  headshots(): number;
  kills(): number;
  last_hit_x(): number;
  last_hit_y(): number;
  last_hit_z(): number;
  last_hit_nx(): number;
  last_hit_ny(): number;
  last_hit_nz(): number;
  last_hit_is_world(): boolean;
  last_hit_zone(): number;
  last_hit_killed(): boolean;
  last_hit_crippled(): boolean;
  prop_count(): number;
  prop_x(index: number): number;
  prop_y(index: number): number;
  prop_z(index: number): number;
  prop_rx(index: number): number;
  prop_ry(index: number): number;
  prop_rz(index: number): number;
  barrel_count(): number;
  barrel_x(index: number): number;
  barrel_y(index: number): number;
  barrel_z(index: number): number;
  barrel_rx(index: number): number;
  barrel_ry(index: number): number;
  barrel_rz(index: number): number;
  barrel_state(index: number): number;
  active_grenade_count(): number;
  grenade_x(index: number): number;
  grenade_y(index: number): number;
  grenade_z(index: number): number;
  grenade_rx(index: number): number;
  grenade_ry(index: number): number;
  grenade_rz(index: number): number;
  grenade_fuse_ratio?(index: number): number;
  bot_count(): number;
  active_bot_count(): number;
  bot_x(index: number): number;
  bot_y(index: number): number;
  bot_z(index: number): number;
  bot_yaw(index: number): number;
  bot_state(index: number): number;
  bot_hp(index: number): number;
  bot_move_speed(index: number): number;
  bot_flinch(index: number): number;
  bot_death_progress(index: number): number;
  bot_kind(index: number): number;
  bot_max_hp(index: number): number;
  bot_crippled(index: number): boolean;
  bot_last_hit_zone(index: number): number;
  bot_attack_windup(index: number): number;
  bot_special_phase?(index: number): number;
  bot_suspicion?(index: number): number;
  set_flashlight_on?(on: boolean): void;
  stealth_suspicion?(): number;
  stealth_state?(): number;
  stealth_takedown_target_kind?(): number;
  try_stealth_takedown?(): number;
  pop_special_cue?(): number;
  last_cue_x?(): number;
  last_cue_y?(): number;
  last_cue_z?(): number;
  apply_arc_shock?(x: number, z: number, radius: number): number;
  boss_index?(): number;
  boss_hp?(): number;
  boss_max_hp?(): number;
  boss_engaged?(): boolean;
  boss_enraged?(): boolean;
  boss_stunned?(): boolean;
  set_magnum_unlocked?(unlocked: boolean): void;
  is_magnum_unlocked?(): boolean;
  add_incendiary_shells?(amount: number): void;
  incendiary_shells?(): number;
  set_incendiary_mode?(enabled: boolean): void;
  is_incendiary_active?(): boolean;
  last_shot_incendiary?(): boolean;
  ignite_bots_in_radius?(x: number, z: number, radius: number, durationSec?: number): number;
  bot_burning?(index: number): boolean;
  bot_staggered?(index: number): boolean;
  finisher_target_kind?(): number;
  try_combat_finisher?(): number;
  trigger_quick_turn?(): void;
  set_stealth_darkness_mult?(mult: number): void;
  set_sidearm_only_mode?(enabled: boolean): void;
  set_glass_cannon_mode?(enabled: boolean): void;
  clear_active_bots_to_dormant?(): void;
  events_ptr(): number;
  events_len(): number;
  event_stride(): number;
  clear_events(): void;
  emit_world_event(
    kind: number,
    id: number,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    mag: number,
    zone: number
  ): void;
}

export const enum SimEvKind {
  PlayerHurt = 1,
  BotHit = 2,
  BotKilled = 3,
  BotCrippled = 4,
  BotAttackStart = 5,
  BotAttackHit = 6,
  Footstep = 7,
  Land = 8,
  Vault = 9,
  Shot = 10,
  Reload = 11,
  DryFire = 12,
  Explosion = 13,
  PickUp = 14,
  DoorOpen = 15,
  Breaker = 16,
}

export interface SimEvent {
  kind: SimEvKind;
  id: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  mag: number;
  zone: number;
}

interface WasmPackageModule {
  default: () => Promise<{ memory?: WebAssembly.Memory } | unknown>;
  SimEngine: new () => SimEngineHandle;
}

export interface WasmBridgeResult {
  status: WasmStatus;
  engine: SimEngineHandle | null;
  memory: WebAssembly.Memory | null;
}

const wasmModules = import.meta.glob<WasmPackageModule>('../wasm/pkg/bodycam_sim.js');

export async function initWasmSimulation(): Promise<WasmBridgeResult> {
  const loader = wasmModules['../wasm/pkg/bodycam_sim.js'];
  if (!loader) {
    const fb = createJsSimFallback();
    return { status: 'ready', engine: fb.engine, memory: fb.memory };
  }

  try {
    const mod = await loader();
    const exportsObj = (await mod.default()) as { memory?: WebAssembly.Memory } | undefined;
    const memory = exportsObj?.memory instanceof WebAssembly.Memory ? exportsObj.memory : null;
    const engine = new mod.SimEngine();
    return { status: 'ready', engine, memory };
  } catch (err) {
    console.error('Failed to initialize WASM simulation, falling back to TS sim:', err);
    const fb = createJsSimFallback();
    return { status: 'ready', engine: fb.engine, memory: fb.memory };
  }
}

export function drainSimEvents(
  engine: SimEngineHandle,
  memory: WebAssembly.Memory | null,
  out: SimEvent[]
): SimEvent[] {
  out.length = 0;
  if (!memory) return out;
  const count = engine.events_len();
  if (count <= 0) return out;
  const stride = engine.event_stride();
  const ptr = engine.events_ptr();
  const view = new Float32Array(memory.buffer, ptr, count * stride);
  for (let i = 0; i < count; i++) {
    const base = i * stride;
    out.push({
      kind: view[base] as SimEvKind,
      id: view[base + 1],
      x: view[base + 2],
      y: view[base + 3],
      z: view[base + 4],
      dx: view[base + 5],
      dy: view[base + 6],
      dz: view[base + 7],
      mag: view[base + 8],
      zone: view[base + 9],
    });
  }
  engine.clear_events();
  return out;
}
