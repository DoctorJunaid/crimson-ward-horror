pub mod bot;
pub mod destructible;
pub mod explosives;
pub mod math;
pub mod movement;
pub mod physics;
pub mod weapon;

use bot::{Bot, BotState, EnemyKind, HitZone};
use destructible::{BreachEvent, Destructible, DestructibleKind};
use explosives::{
    ExplosionEvent, ExplosiveBarrel, FragGrenade, BARREL_EXPLOSION_RADIUS,
    GRENADE_EXPLOSION_RADIUS,
};
use math::{Aabb, Vec3, ARENA_HALF_X, ARENA_HALF_Z};
use movement::{MoveInput, PlayerMovement, FIXED_DT};
use physics::PhysicsProp;
use std::collections::VecDeque;
use wasm_bindgen::prelude::*;
use weapon::{WeaponKind, WeaponState};

pub const MAX_PLAYER_HP: f32 = 100.0;
pub const MAX_HELL_HP: f32 = 500.0;
pub const PVP_MAX_HP: f32 = 150.0;
pub const MAX_ARMOR: f32 = 0.0;
pub const PLATE_DURATION: f32 = 1.05;
pub const PLATE_AMOUNT: f32 = 45.0;
pub const STARTING_PLATES: u8 = 2;
pub const REGEN_DELAY: f32 = 5.5;
pub const REGEN_RATE: f32 = 4.0;
pub const HELL_REGEN_DELAY: f32 = 1.2;
pub const HELL_REGEN_RATE: f32 = 65.0;
pub const STARTING_GRENADES: u8 = 2;
pub const HELL_GRENADES: u8 = 30;
pub const PVP_GRENADES: u8 = 4;
pub const HE_MICRO_RADIUS: f32 = 2.65;
pub const HELL_HE_RADIUS: f32 = 3.35;
pub const HELL_GRENADE_RADIUS: f32 = 8.2;
pub const CLUSTER_RADIUS: f32 = 4.8;

pub const EVENT_STRIDE: usize = 10;
const MAX_EVENT_FLOATS: usize = 256 * EVENT_STRIDE;

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum EvKind {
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

#[wasm_bindgen]
pub struct SimEngine {
    accumulator: f32,
    tick_count: u64,
    yaw: f32,
    pitch: f32,
    input: MoveInput,
    player: PlayerMovement,
    weapon: WeaponState,
    colliders: Vec<Aabb>,
    colliders_enabled: Vec<bool>,
    destructibles: Vec<Destructible>,
    effective_colliders: Vec<Aabb>,
    colliders_dirty: bool,
    bots: Vec<Bot>,
    barrels: Vec<ExplosiveBarrel>,
    props: Vec<PhysicsProp>,
    grenades: Vec<FragGrenade>,
    pending_explosions: VecDeque<ExplosionEvent>,
    current_explosion: Option<ExplosionEvent>,
    pending_breaches: VecDeque<BreachEvent>,
    current_breach: Option<BreachEvent>,
    breaches_count: u32,
    grenade_count: u8,
    he_rounds_enabled: bool,
    hell_mode: bool,
    pvp_mode: bool,
    player_hp: f32,
    player_armor: f32,
    armor_plates: u8,
    plate_timer: f32,
    plate_completed_flag: bool,
    aim_punch_pitch: f32,
    aim_punch_yaw: f32,
    fov_impulse: f32,
    suppression: f32,
    hurt_roll: f32,
    wall_obstruction: f32,
    melee_timer: f32,
    melee_cooldown: f32,
    time_since_damaged: f32,
    damage_flash: f32,
    camera_shake: f32,
    explosion_flash: f32,
    tinnitus: f32,
    mission_time: f32,
    mission_active: bool,
    mission_cleared: bool,
    shots_fired: u32,
    shots_hit: u32,
    headshots: u32,
    kills: u32,
    last_hit_x: f32,
    last_hit_y: f32,
    last_hit_z: f32,
    last_hit_nx: f32,
    last_hit_ny: f32,
    last_hit_nz: f32,
    last_hit_is_world: bool,
    last_hit_dest_id: i32,
    last_hit_zone: u8,
    last_hit_killed: bool,
    last_hit_crippled: bool,
    event_buf: Vec<f32>,
}

#[wasm_bindgen]
impl SimEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        let mut engine = Self {
            accumulator: 0.0,
            tick_count: 0,
            yaw: 0.0,
            pitch: 0.0,
            input: MoveInput::default(),
            player: PlayerMovement::default(),
            weapon: WeaponState::default(),
            colliders: Vec::new(),
            colliders_enabled: Vec::new(),
            destructibles: Vec::new(),
            effective_colliders: Vec::new(),
            colliders_dirty: true,
            bots: Vec::new(),
            barrels: Vec::new(),
            props: Vec::new(),
            grenades: Vec::new(),
            pending_explosions: VecDeque::new(),
            current_explosion: None,
            pending_breaches: VecDeque::new(),
            current_breach: None,
            breaches_count: 0,
            grenade_count: STARTING_GRENADES,
            he_rounds_enabled: false,
            hell_mode: false,
            pvp_mode: false,
            player_hp: MAX_PLAYER_HP,
            player_armor: MAX_ARMOR,
            armor_plates: STARTING_PLATES,
            plate_timer: 0.0,
            plate_completed_flag: false,
            event_buf: Vec::with_capacity(64 * EVENT_STRIDE),
            aim_punch_pitch: 0.0,
            aim_punch_yaw: 0.0,
            fov_impulse: 0.0,
            suppression: 0.0,
            hurt_roll: 0.0,
            wall_obstruction: 0.0,
            melee_timer: 0.0,
            melee_cooldown: 0.0,
            time_since_damaged: REGEN_DELAY,
            damage_flash: 0.0,
            camera_shake: 0.0,
            explosion_flash: 0.0,
            tinnitus: 0.0,
            mission_time: 0.0,
            mission_active: false,
            mission_cleared: false,
            shots_fired: 0,
            shots_hit: 0,
            headshots: 0,
            kills: 0,
            last_hit_x: 0.0,
            last_hit_y: 0.0,
            last_hit_z: 0.0,
            last_hit_nx: 0.0,
            last_hit_ny: 1.0,
            last_hit_nz: 0.0,
            last_hit_is_world: false,
            last_hit_dest_id: -1,
            last_hit_zone: 0,
            last_hit_killed: false,
            last_hit_crippled: false,
        };
        engine.spawn_default_bots();
        engine
    }

    fn spawn_default_bots(&mut self) {
        self.bots = vec![
            Bot::new(0, Vec3::new(-3.2, 0.0, -3.6), Vec3::new(0.85, 0.0, 0.0), 0.0),
            Bot::new(1, Vec3::new(3.4, 0.0, -4.4), Vec3::new(-0.9, 0.0, 0.0), 0.0),
            Bot::new(2, Vec3::new(0.4, 0.0, -6.2), Vec3::new(0.75, 0.0, 0.3), 0.0),
        ];
    }

    fn sync_effective_colliders(&mut self) {
        if !self.colliders_dirty {
            return;
        }
        self.effective_colliders.clear();
        for (i, col) in self.colliders.iter().enumerate() {
            if *self.colliders_enabled.get(i).unwrap_or(&true) {
                self.effective_colliders.push(*col);
            }
        }
        for d in &self.destructibles {
            if d.intact && d.blocks_movement {
                self.effective_colliders.push(d.aabb());
            }
        }
        self.colliders_dirty = false;
    }

    pub fn clear_colliders(&mut self) {
        self.colliders.clear();
        self.colliders_enabled.clear();
        self.colliders_dirty = true;
    }

    pub fn add_collider(
        &mut self,
        min_x: f32,
        min_y: f32,
        min_z: f32,
        max_x: f32,
        max_y: f32,
        max_z: f32,
    ) -> usize {
        self.colliders.push(Aabb::new(
            Vec3::new(min_x, min_y, min_z),
            Vec3::new(max_x, max_y, max_z),
        ));
        self.colliders_enabled.push(true);
        self.colliders_dirty = true;
        self.colliders.len() - 1
    }

    pub fn set_collider_enabled(&mut self, index: usize, enabled: bool) {
        if let Some(slot) = self.colliders_enabled.get_mut(index) {
            *slot = enabled;
            self.colliders_dirty = true;
        }
    }

    pub fn clear_destructibles(&mut self) {
        self.destructibles.clear();
        self.pending_breaches.clear();
        self.current_breach = None;
        self.breaches_count = 0;
        self.colliders_dirty = true;
    }

    #[allow(clippy::too_many_arguments)]
    pub fn add_destructible(
        &mut self,
        kind: u8,
        min_x: f32,
        min_y: f32,
        min_z: f32,
        max_x: f32,
        max_y: f32,
        max_z: f32,
        max_hp: f32,
        blocks_movement: bool,
    ) {
        let id = self.destructibles.len() as u32;
        self.destructibles.push(Destructible::new(
            id,
            DestructibleKind::from_u8(kind),
            Vec3::new(min_x, min_y, min_z),
            Vec3::new(max_x, max_y, max_z),
            max_hp,
            blocks_movement,
        ));
        self.colliders_dirty = true;
    }

    pub fn clear_bots(&mut self) {
        self.bots.clear();
    }

    pub fn add_bot(&mut self, x: f32, y: f32, z: f32, peek_x: f32, peek_z: f32, yaw: f32) {
        let id = self.bots.len() as u32;
        self.bots.push(Bot::new(
            id,
            Vec3::new(x, y, z),
            Vec3::new(peek_x, 0.0, peek_z),
            yaw,
        ));
    }

    pub fn add_enemy(&mut self, kind: u8, x: f32, y: f32, z: f32, yaw: f32) {
        let id = self.bots.len() as u32;
        self.bots.push(Bot::new_kind(
            id,
            EnemyKind::from_u8(kind),
            Vec3::new(x, y, z),
            yaw,
        ));
    }

    pub fn alert_enemies_in_radius(&mut self, x: f32, y: f32, z: f32, radius: f32) {
        self.alert_bots_near(Vec3::new(x, y, z), radius);
    }

    pub fn clear_barrels(&mut self) {
        self.barrels.clear();
    }

    pub fn add_barrel(&mut self, x: f32, y: f32, z: f32) {
        let id = self.barrels.len() as u32;
        self.barrels.push(ExplosiveBarrel::new(id, Vec3::new(x, y, z)));
    }

    pub fn clear_props(&mut self) {
        self.props.clear();
    }

    pub fn add_prop(&mut self, x: f32, y: f32, z: f32, hx: f32, hy: f32, hz: f32, mass: f32) {
        let id = self.props.len() as u32;
        self.props.push(PhysicsProp::new(
            id,
            Vec3::new(x, y, z),
            Vec3::new(hx, hy, hz),
            mass,
        ));
    }

    pub fn start_mission(&mut self) {
        self.mission_active = true;
    }

    pub fn toggle_he_rounds(&mut self) -> bool {
        self.he_rounds_enabled = !self.he_rounds_enabled;
        self.he_rounds_enabled
    }

    pub fn he_rounds_enabled(&self) -> bool {
        self.he_rounds_enabled
    }

    pub fn set_hell_mode(&mut self, enabled: bool) {
        if self.pvp_mode {
            return;
        }
        self.hell_mode = enabled;
        self.weapon.apply_mode(enabled, false);
        if enabled {
            self.he_rounds_enabled = true;
            if self.player_hp > 0.0 {
                self.player_hp = self.player_hp.max(MAX_HELL_HP);
            }
            self.grenade_count = self.grenade_count.max(HELL_GRENADES);
        } else {
            self.player_hp = self.player_hp.min(MAX_PLAYER_HP);
            self.grenade_count = self.grenade_count.min(STARTING_GRENADES);
        }
    }

    pub fn toggle_hell_mode(&mut self) -> bool {
        if self.pvp_mode {
            return false;
        }
        let next = !self.hell_mode;
        self.set_hell_mode(next);
        next
    }

    pub fn hell_mode(&self) -> bool {
        self.hell_mode
    }

    pub fn set_pvp_mode(&mut self, enabled: bool) {
        self.pvp_mode = enabled;
        self.mission_active = true;
        self.mission_cleared = false;
        if enabled {
            self.hell_mode = false;
            self.he_rounds_enabled = false;
            self.player_hp = PVP_MAX_HP;
            self.player_armor = MAX_ARMOR;
            self.armor_plates = STARTING_PLATES;
            self.plate_timer = 0.0;
            self.plate_completed_flag = false;
            self.grenade_count = PVP_GRENADES;
            self.weapon.apply_mode(false, true);
            self.grenades.clear();
            self.pending_explosions.clear();
        } else {
            self.he_rounds_enabled = true;
            self.player_hp = MAX_PLAYER_HP;
            self.player_armor = MAX_ARMOR;
            self.armor_plates = STARTING_PLATES;
            self.plate_timer = 0.0;
            self.plate_completed_flag = false;
            self.grenade_count = STARTING_GRENADES;
            self.weapon.apply_mode(false, false);
        }
    }

    pub fn pvp_mode(&self) -> bool {
        self.pvp_mode
    }

    pub fn set_player_pose(&mut self, x: f32, y: f32, z: f32, yaw: f32) {
        self.player.teleport(Vec3::new(x, y, z));
        self.yaw = yaw;
        self.pitch = 0.0;
        self.weapon.recoil_pitch = 0.0;
        self.weapon.recoil_yaw = 0.0;
        self.weapon.recoil_roll = 0.0;
        self.weapon.recoil_kickback = 0.0;
        self.weapon.deadzone_yaw = 0.0;
        self.weapon.deadzone_pitch = 0.0;
    }

    pub fn set_player_hp(&mut self, hp: f32) {
        let clamped = hp.max(0.0);
        if clamped < self.player_hp - 0.1 {
            self.damage_flash = 0.85;
            self.camera_shake = (self.camera_shake + 0.24).min(1.2);
            self.time_since_damaged = 0.0;
        }
        self.player_hp = clamped;
    }

    pub fn refill_loadout(&mut self) {
        self.weapon.apply_mode(self.hell_mode, self.pvp_mode);
        self.player_armor = MAX_ARMOR;
        self.armor_plates = STARTING_PLATES;
        self.plate_timer = 0.0;
        self.plate_completed_flag = false;
        self.aim_punch_pitch = 0.0;
        self.aim_punch_yaw = 0.0;
        self.grenade_count = if self.pvp_mode {
            PVP_GRENADES
        } else if self.hell_mode {
            HELL_GRENADES
        } else {
            STARTING_GRENADES
        };
    }

    pub fn player_armor(&self) -> f32 {
        self.player_armor
    }

    pub fn set_player_armor(&mut self, armor: f32) {
        self.player_armor = armor.clamp(0.0, MAX_ARMOR);
    }

    pub fn armor_plates(&self) -> u8 {
        self.armor_plates
    }

    pub fn set_armor_plates(&mut self, plates: u8) {
        self.armor_plates = plates.min(6);
    }

    /// Triggers Medical Syringe injection (`[V]`): heals `+45 HP` up to `MAX_PLAYER_HP` on completion.
    pub fn start_armor_plate(&mut self) -> bool {
        if self.plate_timer > 0.0
            || self.armor_plates == 0
            || self.player_hp <= 0.0
            || self.player_hp >= MAX_PLAYER_HP - 0.5
        {
            return false;
        }
        self.plate_timer = PLATE_DURATION;
        true
    }

    pub fn is_plating(&self) -> bool {
        self.plate_timer > 0.0
    }

    pub fn plate_progress(&self) -> f32 {
        if self.plate_timer <= 0.0 {
            0.0
        } else {
            1.0 - (self.plate_timer / PLATE_DURATION).clamp(0.0, 1.0)
        }
    }

    pub fn take_plate_completed(&mut self) -> bool {
        let done = self.plate_completed_flag;
        self.plate_completed_flag = false;
        done
    }

    pub fn apply_aim_punch(
        &mut self,
        pitch_kick: f32,
        yaw_kick: f32,
        kx: f32,
        ky: f32,
        kz: f32,
        armored: bool,
    ) {
        let vest_mult = if armored { 0.45 } else { 1.0 };
        self.aim_punch_pitch = (self.aim_punch_pitch + pitch_kick * vest_mult).clamp(-0.22, 0.22);
        self.aim_punch_yaw = (self.aim_punch_yaw + yaw_kick * vest_mult).clamp(-0.22, 0.22);
        let sign = if yaw_kick >= 0.0 { 1.0 } else { -1.0 };
        self.hurt_roll = (self.hurt_roll + sign * 0.095 * vest_mult).clamp(-0.18, 0.18);
        self.suppression = (self.suppression + 0.35 * vest_mult).min(1.0);
        self.player.apply_hit_resistance(
            kx * vest_mult,
            ky * vest_mult,
            kz * vest_mult,
            if armored { 0.12 } else { 0.24 },
        );
    }

    pub fn add_fov_impulse(&mut self, deg: f32) {
        self.fov_impulse = (self.fov_impulse + deg).clamp(-5.0, 10.0);
    }

    pub fn fov_impulse(&self) -> f32 {
        self.fov_impulse
    }

    pub fn aim_punch_pitch(&self) -> f32 {
        self.aim_punch_pitch
    }

    pub fn aim_punch_yaw(&self) -> f32 {
        self.aim_punch_yaw
    }

    pub fn slide_blend(&self) -> f32 {
        self.player.slide_blend()
    }

    pub fn take_slide_triggered(&mut self) -> bool {
        let t = self.player.slide_triggered;
        self.player.slide_triggered = false;
        t
    }

    pub fn add_ammo_and_bombs(&mut self, extra_reserve: u16, extra_bombs: u8) {
        self.weapon.add_ammo(self.weapon.kind, extra_reserve);
        let max_g = if self.pvp_mode { 6 } else { 12 };
        self.grenade_count = self.grenade_count.saturating_add(extra_bombs).min(max_g);
    }

    pub fn add_weapon_ammo(&mut self, kind: u8, amount: u16) {
        self.weapon.add_ammo(WeaponKind::from_u8(kind), amount);
    }

    pub fn force_breach_destructible(&mut self, id: usize, ix: f32, iy: f32, iz: f32) -> bool {
        let dir = Vec3::new(ix, iy, iz);
        if let Some(d) = self.destructibles.get_mut(id) {
            if let Some(ev) = d.apply_damage(d.max_hp + 100.0, dir) {
                self.record_breach(ev);
                self.sync_effective_colliders();
                return true;
            }
        }
        false
    }

    pub fn restore_all_destructibles(&mut self) {
        for d in &mut self.destructibles {
            d.reset();
        }
        self.pending_breaches.clear();
        self.current_breach = None;
        self.breaches_count = 0;
        self.colliders_dirty = true;
        self.sync_effective_colliders();
    }

    pub fn force_detonate_barrel(&mut self, id: usize) {
        if let Some(b) = self.barrels.get_mut(id) {
            b.trigger_chain(0.01);
        }
    }

    pub fn respawn_barrel(&mut self, id: usize) {
        if let Some(b) = self.barrels.get_mut(id) {
            let home = b.home_pos;
            *b = ExplosiveBarrel::new(b.id, home);
        }
    }

    pub fn spawn_remote_grenade(&mut self, x: f32, y: f32, z: f32, vx: f32, vy: f32, vz: f32) {
        self.grenades.push(FragGrenade::spawn_remote(
            Vec3::new(x, y, z),
            Vec3::new(vx, vy, vz),
        ));
    }

    pub fn reset(&mut self) {
        self.accumulator = 0.0;
        self.tick_count = 0;
        self.yaw = 0.0;
        self.pitch = 0.0;
        self.input = MoveInput::default();
        self.player.reset();
        self.weapon.reset(self.hell_mode, self.pvp_mode);
        self.grenades.clear();
        self.pending_explosions.clear();
        self.current_explosion = None;
        self.pending_breaches.clear();
        self.current_breach = None;
        self.breaches_count = 0;
        self.grenade_count = if self.pvp_mode {
            PVP_GRENADES
        } else if self.hell_mode {
            HELL_GRENADES
        } else {
            STARTING_GRENADES
        };
        self.player_hp = if self.pvp_mode {
            PVP_MAX_HP
        } else if self.hell_mode {
            MAX_HELL_HP
        } else {
            MAX_PLAYER_HP
        };
        self.player_armor = MAX_ARMOR;
        self.armor_plates = STARTING_PLATES;
        self.plate_timer = 0.0;
        self.plate_completed_flag = false;
        self.aim_punch_pitch = 0.0;
        self.aim_punch_yaw = 0.0;
        self.fov_impulse = 0.0;
        self.suppression = 0.0;
        self.hurt_roll = 0.0;
        self.melee_timer = 0.0;
        self.melee_cooldown = 0.0;
        self.time_since_damaged = if self.hell_mode {
            HELL_REGEN_DELAY
        } else {
            REGEN_DELAY
        };
        self.damage_flash = 0.0;
        self.camera_shake = 0.0;
        self.explosion_flash = 0.0;
        self.tinnitus = 0.0;
        self.mission_time = 0.0;
        self.mission_active = true;
        self.mission_cleared = false;
        self.shots_fired = 0;
        self.shots_hit = 0;
        self.headshots = 0;
        self.kills = 0;
        self.last_hit_dest_id = -1;
        self.last_hit_zone = 0;
        self.last_hit_killed = false;
        self.last_hit_crippled = false;

        for slot in &mut self.colliders_enabled {
            *slot = true;
        }
        for d in &mut self.destructibles {
            d.reset();
        }
        self.colliders_dirty = true;
        self.sync_effective_colliders();

        for bot in &mut self.bots {
            let id = bot.id;
            let kind = bot.kind;
            let home = bot.home_position;
            let peek = bot.peek_offset;
            let mut reset_bot = Bot::new_kind(id, kind, home, 0.0);
            reset_bot.peek_offset = peek;
            *bot = reset_bot;
        }

        for barrel in &mut self.barrels {
            let id = barrel.id;
            let home = barrel.home_pos;
            *barrel = ExplosiveBarrel::new(id, home);
        }

        for prop in &mut self.props {
            let id = prop.id;
            let home = prop.home_pos;
            let he = prop.half_extents;
            let mass = prop.mass;
            *prop = PhysicsProp::new(id, home, he, mass);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_input(
        &mut self,
        forward: f32,
        strafe: f32,
        sprint: bool,
        crouch: bool,
        jump: bool,
        ads: bool,
        lean: f32,
        dyaw: f32,
        dpitch: f32,
    ) {
        let sens_mult = 1.0 - self.player.ads_blend * 0.42;
        let scaled_dyaw = dyaw * sens_mult;
        let scaled_dpitch = dpitch * sens_mult;

        self.yaw += scaled_dyaw;
        self.pitch = (self.pitch + scaled_dpitch).clamp(-1.45, 1.45);
        self.weapon
            .add_aim_delta(scaled_dyaw, scaled_dpitch, self.player.ads_blend);
        self.input = MoveInput {
            forward: forward.clamp(-1.0, 1.0),
            strafe: strafe.clamp(-1.0, 1.0),
            sprint,
            crouch,
            jump,
            ads,
            lean: lean.clamp(-1.0, 1.0),
            yaw: self.yaw,
        };
    }

    fn record_breach(&mut self, ev: BreachEvent) {
        self.pending_breaches.push_back(ev);
        self.breaches_count += 1;
        self.colliders_dirty = true;
    }

    fn push_event(
        &mut self,
        kind: EvKind,
        id: i32,
        x: f32,
        y: f32,
        z: f32,
        dx: f32,
        dy: f32,
        dz: f32,
        mag: f32,
        zone: u8,
    ) {
        self.push_event_raw(kind as u8, id, x, y, z, dx, dy, dz, mag, zone);
    }

    fn push_event_raw(
        &mut self,
        kind: u8,
        id: i32,
        x: f32,
        y: f32,
        z: f32,
        dx: f32,
        dy: f32,
        dz: f32,
        mag: f32,
        zone: u8,
    ) {
        if self.event_buf.len() >= MAX_EVENT_FLOATS {
            return;
        }
        self.event_buf.push(kind as f32);
        self.event_buf.push(id as f32);
        self.event_buf.push(x);
        self.event_buf.push(y);
        self.event_buf.push(z);
        self.event_buf.push(dx);
        self.event_buf.push(dy);
        self.event_buf.push(dz);
        self.event_buf.push(mag);
        self.event_buf.push(zone as f32);
    }

    pub fn events_ptr(&self) -> *const f32 {
        self.event_buf.as_ptr()
    }

    pub fn events_len(&self) -> usize {
        self.event_buf.len() / EVENT_STRIDE
    }

    pub fn event_stride(&self) -> usize {
        EVENT_STRIDE
    }

    pub fn clear_events(&mut self) {
        self.event_buf.clear();
    }

    pub fn emit_world_event(
        &mut self,
        kind: u8,
        id: i32,
        x: f32,
        y: f32,
        z: f32,
        dx: f32,
        dy: f32,
        dz: f32,
        mag: f32,
        zone: u8,
    ) {
        self.push_event_raw(kind, id, x, y, z, dx, dy, dz, mag, zone);
    }

    fn detonate_at(&mut self, center: Vec3, radius: f32, is_micro: bool, spawn_clusters: bool) {
        self.push_event(
            EvKind::Explosion,
            if is_micro { 1 } else { 0 },
            center.x,
            center.y,
            center.z,
            0.0,
            1.0,
            0.0,
            radius,
            0,
        );
        self.pending_explosions.push_back(ExplosionEvent {
            x: center.x,
            y: center.y,
            z: center.z,
            radius,
            is_micro,
        });

        let dest_rad = radius * 1.15;
        let max_dest_dmg = if is_micro {
            if self.hell_mode {
                165.0
            } else {
                85.0
            }
        } else if self.hell_mode {
            560.0
        } else {
            320.0
        };
        let mut new_breaches: Vec<BreachEvent> = Vec::new();
        for d in &mut self.destructibles {
            if let Some(ev) = d.apply_explosion(center, dest_rad, max_dest_dmg) {
                new_breaches.push(ev);
            }
        }
        for ev in new_breaches {
            self.record_breach(ev);
        }

        let max_hp = if self.hell_mode {
            MAX_HELL_HP
        } else {
            MAX_PLAYER_HP
        };
        for bot in &mut self.bots {
            if bot.apply_explosion(center, radius) {
                self.kills += 1;
                if self.hell_mode && self.player_hp > 0.0 {
                    self.player_hp = (self.player_hp + 35.0).min(max_hp);
                }
            }
        }

        // Blast impulse on all dynamic rigid-body physics props
        let prop_strength = if is_micro { 7.5 } else { 15.0 };
        for prop in &mut self.props {
            prop.apply_explosion_impulse(center, radius, prop_strength);
        }

        // Chain-ignite nearby barrels
        for barrel in &mut self.barrels {
            let b_center = Vec3::new(barrel.pos.x, barrel.pos.y + 0.45, barrel.pos.z);
            let dist = b_center.sub(center).length();
            let trigger_rad = if is_micro {
                radius * 0.9
            } else {
                radius * 0.92
            };
            if dist < trigger_rad {
                barrel.trigger_chain(if is_micro { 0.05 } else { 0.16 + dist * 0.03 });
            }
        }

        // Hell-mode Cluster Breach Bombs: scatter secondary bomblets outward
        if spawn_clusters && self.hell_mode && !is_micro {
            let spawn_origin = Vec3::new(center.x, (center.y + 0.35).max(0.45), center.z);
            self.grenades.push(FragGrenade::spawn_cluster_child(
                spawn_origin,
                Vec3::new(4.8, 6.2, 4.2),
            ));
            self.grenades.push(FragGrenade::spawn_cluster_child(
                spawn_origin,
                Vec3::new(-4.8, 6.2, -4.2),
            ));
        }

        let p_eye = self.player.eye_position();
        let dist_player = p_eye.sub(center).length().max(0.5);
        if dist_player < 20.0 {
            let prox = (1.0 - dist_player / 20.0).powi(2);
            let scale = if is_micro { 0.25 } else { 1.0 };
            self.camera_shake = (self.camera_shake + prox * 1.15 * scale).min(1.4);
            self.explosion_flash = (self.explosion_flash + prox * 0.95 * scale).min(1.2);
            self.fov_impulse = (self.fov_impulse + prox * 5.8 * scale).clamp(-5.0, 10.0);
            if !is_micro && dist_player < 7.0 {
                let ring_scale = if self.hell_mode { 0.35 } else { 1.0 };
                self.tinnitus = (self.tinnitus + (1.0 - dist_player / 7.0) * ring_scale).min(1.0);
                let away = Vec3::new(p_eye.x - center.x, 0.0, p_eye.z - center.z).normalize();
                let push = (1.0 - dist_player / 7.0) * 5.5;
                self.player.apply_hit_resistance(away.x * push, 1.4 * (1.0 - dist_player / 7.0), away.z * push, 0.15);
            }
        }

        // Hell Mode (or authoritative PvP server) prevents client self-damage overwrite
        if !self.hell_mode && !self.pvp_mode {
            let self_rad = if is_micro { 1.35 } else { radius * 0.72 };
            if dist_player < self_rad {
                let max_self = if is_micro { 12.0 } else { 42.0 };
                let self_dmg = max_self * (1.0 - dist_player / self_rad);
                self.player_hp = (self.player_hp - self_dmg).max(0.0);
                self.time_since_damaged = 0.0;
                self.damage_flash = if is_micro { 0.35 } else { 1.0 };
            }
        }
        self.alert_bots_near(center, 32.0);
    }

    fn alert_bots_near(&mut self, origin: Vec3, radius: f32) {
        let rad_sq = radius * radius;
        for bot in &mut self.bots {
            if bot.state == BotState::Dead {
                continue;
            }
            let dx = bot.position.x - origin.x;
            let dy = (bot.position.y + 1.0) - origin.y;
            let dz = bot.position.z - origin.z;
            if dx * dx + dy * dy + dz * dz <= rad_sq {
                bot.alerted = true;
            }
        }
    }

    pub fn step(&mut self, frame_dt: f32) -> u32 {
        let clamped_dt = frame_dt.clamp(0.0, 0.1);
        self.accumulator += clamped_dt;

        let mut steps = 0_u32;
        while self.accumulator >= FIXED_DT {
            self.sync_effective_colliders();

            if self.mission_active && !self.mission_cleared && self.player_hp > 0.0 {
                let hell_mult = if self.hell_mode && !self.pvp_mode { 1.20 } else { 1.0 };
                let speed_mult = hell_mult * self.weapon.move_speed_mult();
                self.player
                    .step(self.input, &self.effective_colliders, FIXED_DT, speed_mult);
                let p_pos = self.player.position;
                let horiz_spd =
                    (self.player.velocity.x * self.player.velocity.x + self.player.velocity.z * self.player.velocity.z)
                        .sqrt();
                if self.player.footstep_triggered {
                    self.push_event(
                        EvKind::Footstep,
                        if self.input.crouch { 1 } else { 0 },
                        p_pos.x,
                        p_pos.y,
                        p_pos.z,
                        0.0,
                        1.0,
                        0.0,
                        (horiz_spd / 5.45).clamp(0.15, 1.0),
                        0,
                    );
                }
                if self.player.landed_mag > 0.0 {
                    self.push_event(
                        EvKind::Land,
                        0,
                        p_pos.x,
                        p_pos.y,
                        p_pos.z,
                        0.0,
                        -1.0,
                        0.0,
                        self.player.landed_mag,
                        0,
                    );
                }
                if self.player.vault_triggered {
                    self.push_event(
                        EvKind::Vault,
                        0,
                        p_pos.x,
                        p_pos.y,
                        p_pos.z,
                        0.0,
                        1.0,
                        0.0,
                        1.0,
                        0,
                    );
                }
                self.mission_time += FIXED_DT;

                if !self.pvp_mode {
                    let regen_delay = if self.hell_mode {
                        HELL_REGEN_DELAY
                    } else {
                        REGEN_DELAY
                    };
                    let regen_rate = if self.hell_mode {
                        HELL_REGEN_RATE
                    } else {
                        REGEN_RATE
                    };
                    let max_hp = if self.hell_mode {
                        MAX_HELL_HP
                    } else {
                        MAX_PLAYER_HP
                    };

                    self.time_since_damaged += FIXED_DT;
                    let regen_cap = if self.hell_mode { max_hp } else { 42.0 };
                    if self.time_since_damaged >= regen_delay && self.player_hp < regen_cap {
                        self.player_hp = (self.player_hp + regen_rate * FIXED_DT).min(regen_cap);
                    }
                }
            }
            self.weapon
                .step(FIXED_DT, self.hell_mode, self.pvp_mode, self.player.tac_sprint_blend > 0.45);
            if self.weapon.auto_reload_triggered {
                let p_pos = self.player.eye_position();
                self.push_event(
                    EvKind::Reload,
                    self.weapon.kind.idx() as i32,
                    p_pos.x,
                    p_pos.y,
                    p_pos.z,
                    0.0,
                    0.0,
                    0.0,
                    1.0,
                    0,
                );
            }
            let (origin, dir) = self.current_aim_ray();
            let (front_dist, _, _) = self.nearest_world_hit(origin, dir);
            let obs_target = ((0.78 - front_dist) / 0.35).clamp(0.0, 1.0);
            self.wall_obstruction += (obs_target - self.wall_obstruction) * (16.0 * FIXED_DT).min(1.0);
            self.damage_flash *= (-9.0 * FIXED_DT).exp();
            self.camera_shake *= (-7.5 * FIXED_DT).exp();
            self.explosion_flash *= (-10.0 * FIXED_DT).exp();
            self.tinnitus *= (-0.65 * FIXED_DT).exp();
            self.aim_punch_pitch *= (-11.0 * FIXED_DT).exp();
            self.aim_punch_yaw *= (-11.0 * FIXED_DT).exp();
            self.fov_impulse *= (-9.5 * FIXED_DT).exp();
            self.suppression *= (-2.8 * FIXED_DT).exp();
            self.hurt_roll *= (-8.5 * FIXED_DT).exp();
            if self.melee_timer > 0.0 {
                self.melee_timer = (self.melee_timer - FIXED_DT).max(0.0);
            }
            if self.melee_cooldown > 0.0 {
                self.melee_cooldown = (self.melee_cooldown - FIXED_DT).max(0.0);
            }

            if self.plate_timer > 0.0 {
                self.plate_timer = (self.plate_timer - FIXED_DT).max(0.0);
                if self.plate_timer == 0.0 {
                    self.plate_completed_flag = true;
                    if !self.pvp_mode && self.armor_plates > 0 {
                        self.armor_plates -= 1;
                        self.player_hp = (self.player_hp + PLATE_AMOUNT).min(MAX_PLAYER_HP);
                    }
                }
            }

            // Step dynamic rigid-body physics props
            for prop in &mut self.props {
                prop.step(&self.effective_colliders, FIXED_DT);
            }

            // Step explosive barrels & active grenades
            let mut blasts: Vec<(Vec3, f32, bool, bool)> = Vec::new();
            for barrel in &mut self.barrels {
                if let Some(center) = barrel.step(FIXED_DT) {
                    blasts.push((center, BARREL_EXPLOSION_RADIUS, false, false));
                }
            }

            for g in &mut self.grenades {
                if let Some(center) = g.step(&self.effective_colliders, FIXED_DT) {
                    let (rad, clusters) = if g.is_cluster_child {
                        (CLUSTER_RADIUS, false)
                    } else if self.hell_mode && !self.pvp_mode && !g.is_remote {
                        (HELL_GRENADE_RADIUS, true)
                    } else {
                        (GRENADE_EXPLOSION_RADIUS, false)
                    };
                    blasts.push((center, rad, false, clusters));
                }
            }
            self.grenades.retain(|g| g.active);

            for (center, radius, is_micro, clusters) in blasts {
                self.detonate_at(center, radius, is_micro, clusters);
            }
            // Immediately refresh colliders if an explosion breached a wall
            self.sync_effective_colliders();

            if self.mission_active && !self.pvp_mode && self.player_hp > 0.0 {
                let player_pos = self.player.position;
                let player_eye = self.player.eye_position();
                let mut total_dmg = 0.0;
                let mut strongest_attacker: Option<(i32, Vec3, f32)> = None;
                let mut bot_events: Vec<(EvKind, i32, Vec3, Vec3, f32)> = Vec::new();
                for bot in &mut self.bots {
                    let step_out =
                        bot.step(player_pos, player_eye, &self.effective_colliders, FIXED_DT);
                    if step_out.attack_started || step_out.attacked {
                        let to_p = player_pos.sub(bot.position);
                        let d_xz = (to_p.x * to_p.x + to_p.z * to_p.z).sqrt();
                        let dir = if d_xz > 1e-4 {
                            Vec3::new(to_p.x / d_xz, 0.0, to_p.z / d_xz)
                        } else {
                            Vec3::new(-self.yaw.sin(), 0.0, -self.yaw.cos())
                        };
                        if step_out.attack_started {
                            bot_events.push((
                                EvKind::BotAttackStart,
                                bot.id as i32,
                                Vec3::new(bot.position.x, bot.position.y + 1.4, bot.position.z),
                                dir,
                                1.0,
                            ));
                        }
                        if step_out.attacked {
                            bot_events.push((
                                EvKind::BotAttackHit,
                                bot.id as i32,
                                Vec3::new(bot.position.x, bot.position.y + 1.4, bot.position.z),
                                dir,
                                step_out.dealt,
                            ));
                        }
                    }
                    if step_out.dealt > 0.0 {
                        total_dmg += step_out.dealt;
                        if strongest_attacker.map_or(true, |(_, _, d)| step_out.dealt > d) {
                            strongest_attacker =
                                Some((bot.id as i32, bot.position, step_out.dealt));
                        }
                    }
                }
                for (kind, id, pos, dir, mag) in bot_events {
                    self.push_event(kind, id, pos.x, pos.y, pos.z, dir.x, dir.y, dir.z, mag, 0);
                }
                if total_dmg > 0.0 {
                    let dmg_scale = if self.hell_mode { 0.25 } else { 1.0 };
                    let scaled = total_dmg * dmg_scale;
                    let armored = self.player_armor > 0.0;
                    if armored {
                        let absorb = (scaled * 0.65).min(self.player_armor);
                        self.player_armor -= absorb;
                        let bleed = scaled - absorb;
                        self.player_hp = (self.player_hp - bleed).max(0.0);
                    } else {
                        self.player_hp = (self.player_hp - scaled).max(0.0);
                    }
                    self.time_since_damaged = 0.0;
                    self.damage_flash = if self.hell_mode { 0.45 } else { 1.0 };
                    self.camera_shake = (self.camera_shake + 0.34 * dmg_scale).min(1.4);
                    self.suppression = (self.suppression + 0.48 * dmg_scale).min(1.0);

                    let (attacker_id, attacker_pos, _) =
                        strongest_attacker.unwrap_or((-1, player_pos, scaled));
                    let away_raw = Vec3::new(
                        player_pos.x - attacker_pos.x,
                        0.0,
                        player_pos.z - attacker_pos.z,
                    );
                    let away_len = (away_raw.x * away_raw.x + away_raw.z * away_raw.z).sqrt();
                    let away = if away_len > 1e-4 {
                        Vec3::new(away_raw.x / away_len, 0.0, away_raw.z / away_len)
                    } else {
                        Vec3::new(self.yaw.sin(), 0.0, self.yaw.cos())
                    };
                    let right_dir = Vec3::new(self.yaw.cos(), 0.0, -self.yaw.sin());
                    let side_dot = away.x * right_dir.x + away.z * right_dir.z;
                    let mag = (scaled / 28.0).clamp(0.3, 1.5);
                    self.hurt_roll = (-side_dot * 0.14 * mag).clamp(-0.18, 0.18);
                    let kb_speed = (0.9 + mag * 0.45).clamp(0.85, 1.5);
                    self.apply_aim_punch(
                        0.048 * mag,
                        -side_dot * 0.032 * mag,
                        away.x * kb_speed,
                        0.0,
                        away.z * kb_speed,
                        armored,
                    );
                    self.push_event(
                        EvKind::PlayerHurt,
                        attacker_id,
                        attacker_pos.x,
                        attacker_pos.y + 1.3,
                        attacker_pos.z,
                        away.x,
                        0.0,
                        away.z,
                        mag,
                        0,
                    );
                }
                if !self.bots.is_empty() && self.bots.iter().all(|b| b.state == BotState::Dead) {
                    self.mission_cleared = true;
                }
            }

            self.accumulator -= FIXED_DT;
            self.tick_count += 1;
            steps += 1;
        }
        steps
    }

    pub fn throw_grenade(&mut self) -> bool {
        if self.grenade_count == 0 || self.player_hp <= 0.0 || self.mission_cleared {
            return false;
        }
        self.grenade_count -= 1;
        let origin = self.player.eye_position();
        let cos_p = self.pitch.cos();
        let dir = Vec3::new(
            -self.yaw.sin() * cos_p,
            self.pitch.sin(),
            -self.yaw.cos() * cos_p,
        )
        .normalize();
        self.grenades
            .push(FragGrenade::spawn(origin, dir, self.player.velocity));
        true
    }

    fn current_aim_ray(&self) -> (Vec3, Vec3) {
        let origin = self.player.eye_position();
        let aim_yaw = self.yaw + self.weapon.deadzone_yaw + self.weapon.recoil_yaw;
        let aim_pitch =
            (self.pitch + self.weapon.deadzone_pitch + self.weapon.recoil_pitch).clamp(-1.5, 1.5);

        let cos_p = aim_pitch.cos();
        let dir = Vec3::new(
            -aim_yaw.sin() * cos_p,
            aim_pitch.sin(),
            -aim_yaw.cos() * cos_p,
        )
        .normalize();
        (origin, dir)
    }

    fn aabb_hit_normal(pt: Vec3, min: Vec3, max: Vec3) -> Vec3 {
        let dx0 = (pt.x - min.x).abs();
        let dx1 = (max.x - pt.x).abs();
        let dy0 = (pt.y - min.y).abs();
        let dy1 = (max.y - pt.y).abs();
        let dz0 = (pt.z - min.z).abs();
        let dz1 = (max.z - pt.z).abs();
        let m = dx0.min(dx1).min(dy0).min(dy1).min(dz0).min(dz1);
        if (m - dx0).abs() < 1e-3 {
            Vec3::new(-1.0, 0.0, 0.0)
        } else if (m - dx1).abs() < 1e-3 {
            Vec3::new(1.0, 0.0, 0.0)
        } else if (m - dy1).abs() < 1e-3 {
            Vec3::new(0.0, 1.0, 0.0)
        } else if (m - dy0).abs() < 1e-3 {
            Vec3::new(0.0, -1.0, 0.0)
        } else if (m - dz0).abs() < 1e-3 {
            Vec3::new(0.0, 0.0, -1.0)
        } else {
            Vec3::new(0.0, 0.0, 1.0)
        }
    }

    fn nearest_world_hit(&self, origin: Vec3, dir: Vec3) -> (f32, Vec3, Option<usize>) {
        let mut best_t = 90.0_f32;
        let mut best_n = Vec3::new(0.0, 1.0, 0.0);
        let mut hit_dest: Option<usize> = None;

        if dir.y < -1e-5 {
            let t_floor = -origin.y / dir.y;
            if t_floor > 0.05 && t_floor < best_t {
                best_t = t_floor;
                best_n = Vec3::new(0.0, 1.0, 0.0);
                hit_dest = None;
            }
        }

        if dir.x.abs() > 1e-5 {
            let wall_x = if dir.x > 0.0 {
                ARENA_HALF_X
            } else {
                -ARENA_HALF_X
            };
            let t_wx = (wall_x - origin.x) / dir.x;
            if t_wx > 0.05 && t_wx < best_t {
                best_t = t_wx;
                best_n = Vec3::new(if dir.x > 0.0 { -1.0 } else { 1.0 }, 0.0, 0.0);
                hit_dest = None;
            }
        }
        if dir.z.abs() > 1e-5 {
            let wall_z = if dir.z > 0.0 {
                ARENA_HALF_Z
            } else {
                -ARENA_HALF_Z
            };
            let t_wz = (wall_z - origin.z) / dir.z;
            if t_wz > 0.05 && t_wz < best_t {
                best_t = t_wz;
                best_n = Vec3::new(0.0, 0.0, if dir.z > 0.0 { -1.0 } else { 1.0 });
                hit_dest = None;
            }
        }

        for col in &self.colliders {
            if let Some(t) = col.ray_intersect(origin, dir) {
                if t > 0.05 && t < best_t {
                    best_t = t;
                    let pt = origin.add(dir.scale(t));
                    best_n = Self::aabb_hit_normal(pt, col.min, col.max);
                    hit_dest = None;
                }
            }
        }

        for (idx, d) in self.destructibles.iter().enumerate() {
            if let Some(t) = d.raycast(origin, dir) {
                if t > 0.05 && t < best_t {
                    best_t = t;
                    let pt = origin.add(dir.scale(t));
                    best_n = Self::aabb_hit_normal(pt, d.min, d.max);
                    hit_dest = Some(idx);
                }
            }
        }

        (best_t, best_n, hit_dest)
    }

    pub fn aim_dir_x(&self) -> f32 {
        self.current_aim_ray().1.x
    }

    pub fn aim_dir_y(&self) -> f32 {
        self.current_aim_ray().1.y
    }

    pub fn aim_dir_z(&self) -> f32 {
        self.current_aim_ray().1.z
    }

    pub fn raycast_world_only_distance(&self) -> f32 {
        let (origin, dir) = self.current_aim_ray();
        self.nearest_world_hit(origin, dir).0
    }

    pub fn last_hit_dest_id(&self) -> i32 {
        self.last_hit_dest_id
    }

    pub fn raycast_aim_distance(&self) -> f32 {
        let (origin, dir) = self.current_aim_ray();
        let (mut best, _, _) = self.nearest_world_hit(origin, dir);
        if !self.pvp_mode {
            for bot in &self.bots {
                if let Some((_, t)) = bot.raycast_hit(origin, dir) {
                    if t > 0.05 && t < best {
                        best = t;
                    }
                }
            }
        }
        for barrel in &self.barrels {
            if let Some(t) = barrel.raycast(origin, dir) {
                if t > 0.05 && t < best {
                    best = t;
                }
            }
        }
        for prop in &self.props {
            if let Some(t) = prop.raycast(origin, dir) {
                if t > 0.05 && t < best {
                    best = t;
                }
            }
        }
        best
    }

    /// Fires the weapon.
    /// Returns: 0 = miss/wall, 1 = body hit, 2 = head hit, 3 = dry fire,
    /// 4 = barrel hit, 5 = prop hit, 6 = destructible damaged, 7 = destructible shattered.
    pub fn fire(&mut self) -> u8 {
        if self.player_hp <= 0.0 || self.mission_cleared {
            return 0;
        }
        if !self.weapon.is_reloading() && self.weapon.fire_cooldown <= 0.0 && self.weapon.ammo == 0
        {
            self.weapon.fire_cooldown = 0.15;
            let p_pos = self.player.eye_position();
            self.push_event(
                EvKind::DryFire,
                self.weapon.kind.idx() as i32,
                p_pos.x,
                p_pos.y,
                p_pos.z,
                0.0,
                0.0,
                0.0,
                1.0,
                0,
            );
            return 3;
        }

        self.sync_effective_colliders();
        let (origin, dir) = self.current_aim_ray();
        if !self.weapon.try_fire(self.player.ads_blend, self.hell_mode, self.pvp_mode) {
            return 0;
        }
        self.push_event(
            EvKind::Shot,
            self.weapon.kind.idx() as i32,
            origin.x,
            origin.y,
            origin.z,
            dir.x,
            dir.y,
            dir.z,
            if self.weapon.kind == WeaponKind::M870 { 1.3 } else { 1.0 },
            0,
        );
        let alert_radius = match self.weapon.kind {
            WeaponKind::Mp7 => 9.0,
            WeaponKind::M870 => 26.0,
            WeaponKind::Mk18 => 22.0,
        };
        self.alert_bots_near(origin, alert_radius);
        self.plate_timer = 0.0;
        self.fov_impulse = (self.fov_impulse - 1.35).clamp(-5.0, 10.0);

        self.shots_fired += 1;
        self.last_hit_dest_id = -1;
        self.last_hit_zone = 0;
        self.last_hit_killed = false;
        self.last_hit_crippled = false;

        let pellets = self.weapon.pellets();
        let spread_scale = 1.0 - self.player.ads_blend * 0.28;
        let sin_y = self.yaw.sin();
        let cos_y = self.yaw.cos();
        let right_basis = Vec3::new(cos_y, 0.0, -sin_y);
        let up_basis = Vec3::new(0.0, 1.0, 0.0);
        const PELLET_OFFSETS: [(f32, f32); 7] = [
            (0.0, 0.0),
            (0.024, 0.004),
            (-0.024, -0.004),
            (0.004, 0.020),
            (-0.004, -0.020),
            (0.018, -0.015),
            (-0.018, 0.015),
        ];

        let mut best_return_code: u8 = 0;
        let breach_mult = self.weapon.breach_mult();

        for p_idx in 0..pellets {
            let (ox, oy) = PELLET_OFFSETS[p_idx % PELLET_OFFSETS.len()];
            let p_dir = if p_idx == 0 {
                dir
            } else {
                dir.add(right_basis.scale(ox * spread_scale))
                    .add(up_basis.scale(oy * spread_scale))
                    .normalize()
            };

            let (wall_t, wall_n, dest_idx) = self.nearest_world_hit(origin, p_dir);

            let mut best_barrel: Option<(usize, f32)> = None;
            for (idx, barrel) in self.barrels.iter().enumerate() {
                if let Some(t) = barrel.raycast(origin, p_dir) {
                    if t < wall_t && best_barrel.map_or(true, |(_, bt)| t < bt) {
                        best_barrel = Some((idx, t));
                    }
                }
            }

            let mut best_prop: Option<(usize, f32)> = None;
            for (idx, prop) in self.props.iter().enumerate() {
                if let Some(t) = prop.raycast(origin, p_dir) {
                    if t < wall_t && best_prop.map_or(true, |(_, pt)| t < pt) {
                        best_prop = Some((idx, t));
                    }
                }
            }

            let mut best_bot: Option<(usize, HitZone, f32)> = None;
            if !self.pvp_mode {
                for (idx, bot) in self.bots.iter().enumerate() {
                    if let Some((zone, t)) = bot.raycast_hit(origin, p_dir) {
                        if t < wall_t && best_bot.map_or(true, |(_, _, bt)| t < bt) {
                            best_bot = Some((idx, zone, t));
                        }
                    }
                }
            }

            let barrel_t = best_barrel.map_or(f32::INFINITY, |(_, t)| t);
            let prop_t = best_prop.map_or(f32::INFINITY, |(_, t)| t);
            let bot_t = best_bot.map_or(f32::INFINITY, |(_, _, t)| t);

            let mut return_code: u8 = 0;
            let hit_pt: Vec3;

            if barrel_t <= prop_t && barrel_t <= bot_t && barrel_t < wall_t {
                let (b_idx, t) = best_barrel.unwrap();
                hit_pt = origin.add(p_dir.scale(t));
                if p_idx == 0 {
                    self.last_hit_is_world = false;
                }
                self.shots_hit += 1;
                self.barrels[b_idx].apply_damage(if pellets > 1 { 16.0 } else { 25.0 });
                return_code = 4;
            } else if bot_t <= prop_t && bot_t < wall_t {
                let (idx, zone, t) = best_bot.unwrap();
                hit_pt = origin.add(p_dir.scale(t));
                if p_idx == 0 {
                    self.last_hit_is_world = false;
                }
                self.shots_hit += 1;
                if zone == HitZone::Head {
                    self.headshots += 1;
                }
                let was_alive = self.bots[idx].state != BotState::Dead;
                let was_crippled = self.bots[idx].crippled;
                let base_dmg = self.weapon.base_damage();
                let stagger = self.weapon.stagger_impulse();
                self.bots[idx].apply_damage_scaled(zone, base_dmg, p_dir, stagger);
                let bot_id = self.bots[idx].id as i32;
                self.push_event(
                    EvKind::BotHit,
                    bot_id,
                    hit_pt.x,
                    hit_pt.y,
                    hit_pt.z,
                    p_dir.x,
                    p_dir.y,
                    p_dir.z,
                    base_dmg,
                    zone as u8,
                );
                if was_alive && self.bots[idx].state == BotState::Dead {
                    self.kills += 1;
                    self.last_hit_killed = true;
                    self.push_event(
                        EvKind::BotKilled,
                        bot_id,
                        hit_pt.x,
                        hit_pt.y,
                        hit_pt.z,
                        p_dir.x,
                        p_dir.y,
                        p_dir.z,
                        base_dmg,
                        zone as u8,
                    );
                    if self.hell_mode && self.player_hp > 0.0 {
                        self.player_hp = (self.player_hp + 35.0).min(MAX_HELL_HP);
                    }
                }
                if !was_crippled && self.bots[idx].crippled {
                    self.last_hit_crippled = true;
                    self.push_event(
                        EvKind::BotCrippled,
                        bot_id,
                        hit_pt.x,
                        hit_pt.y,
                        hit_pt.z,
                        p_dir.x,
                        p_dir.y,
                        p_dir.z,
                        base_dmg,
                        zone as u8,
                    );
                }
                if (zone as u8) > 0 {
                    self.last_hit_zone = zone as u8;
                }
                return_code = match zone {
                    HitZone::Head => 2,
                    HitZone::Legs => 8,
                    HitZone::Body => 1,
                    HitZone::None => 0,
                };
            } else if prop_t < wall_t {
                let (p_idx_hit, t) = best_prop.unwrap();
                hit_pt = origin.add(p_dir.scale(t));
                if p_idx == 0 {
                    self.last_hit_is_world = false;
                }
                self.props[p_idx_hit].apply_bullet_impulse(p_dir, hit_pt);
                return_code = 5;
            } else if let Some(d_idx) = dest_idx {
                hit_pt = origin.add(p_dir.scale(wall_t));
                if p_idx == 0 {
                    self.last_hit_nx = wall_n.x;
                    self.last_hit_ny = wall_n.y;
                    self.last_hit_nz = wall_n.z;
                    self.last_hit_is_world = true;
                    self.last_hit_dest_id = d_idx as i32;
                }
                let base_dmg = if self.hell_mode && !self.pvp_mode {
                    115.0
                } else if self.he_rounds_enabled {
                    52.0
                } else {
                    26.0
                };
                let pellet_dmg = if pellets > 1 {
                    (base_dmg * breach_mult) / 4.2
                } else {
                    base_dmg * breach_mult
                };
                if let Some(ev) = self.destructibles[d_idx].apply_damage(pellet_dmg, p_dir) {
                    self.record_breach(ev);
                    return_code = 7;
                } else {
                    return_code = 6;
                }
            } else {
                hit_pt = origin.add(p_dir.scale(wall_t));
                if p_idx == 0 {
                    self.last_hit_nx = wall_n.x;
                    self.last_hit_ny = wall_n.y;
                    self.last_hit_nz = wall_n.z;
                    self.last_hit_is_world = wall_t < 89.5;
                }
            }

            if p_idx == 0 {
                self.last_hit_x = hit_pt.x;
                self.last_hit_y = hit_pt.y;
                self.last_hit_z = hit_pt.z;
            }
            if return_code > best_return_code {
                best_return_code = return_code;
            }
        }

        // HE Explosive Rounds trigger tight concussive blast at primary impact point
        if self.he_rounds_enabled && !self.pvp_mode && (best_return_code != 0 || self.last_hit_is_world)
        {
            let micro_rad = if self.hell_mode {
                HELL_HE_RADIUS
            } else {
                HE_MICRO_RADIUS
            };
            let hit_pt = Vec3::new(self.last_hit_x, self.last_hit_y, self.last_hit_z);
            self.detonate_at(hit_pt, micro_rad, true, false);
        }
        self.sync_effective_colliders();

        best_return_code
    }

    pub fn set_weapon_kind(&mut self, kind: u8) -> bool {
        self.weapon.set_kind(WeaponKind::from_u8(kind))
    }

    pub fn weapon_kind(&self) -> u8 {
        self.weapon.kind as u8
    }

    pub fn weapon_draw_progress(&self) -> f32 {
        self.weapon.draw_progress()
    }

    /// Close-quarters rifle butt / knife strike (2.3m reach).
    /// Returns: 0 = swing/miss, 1 = bot struck, 2 = destructible breached/damaged, 3 = on cooldown.
    pub fn trigger_melee(&mut self) -> u8 {
        if self.player_hp <= 0.0 || self.mission_cleared || self.melee_cooldown > 0.0 {
            return 3;
        }
        self.melee_timer = 0.34;
        self.melee_cooldown = 0.52;
        self.fov_impulse = (self.fov_impulse + 2.4).clamp(-5.0, 10.0);

        let (origin, dir) = self.current_aim_ray();
        let (world_t, _, dest_idx) = self.nearest_world_hit(origin, dir);

        if !self.pvp_mode {
            for idx in 0..self.bots.len() {
                if let Some((zone, t)) = self.bots[idx].raycast_hit(origin, dir) {
                    if t <= 2.35 && t <= world_t {
                        let was_alive = self.bots[idx].state != BotState::Dead;
                        let was_crippled = self.bots[idx].crippled;
                        self.bots[idx].apply_damage_scaled(zone, 24.0, dir, 5.8);
                        self.last_hit_zone = zone as u8;
                        self.last_hit_killed = was_alive && self.bots[idx].state == BotState::Dead;
                        self.last_hit_crippled = !was_crippled && self.bots[idx].crippled;
                        if self.last_hit_killed {
                            self.kills += 1;
                        }
                        self.last_hit_x = origin.x + dir.x * t;
                        self.last_hit_y = origin.y + dir.y * t;
                        self.last_hit_z = origin.z + dir.z * t;
                        return 1;
                    }
                }
            }
        }

        if let Some(d_idx) = dest_idx {
            if world_t <= 2.45 {
                let hit_pt = origin.add(dir.scale(world_t));
                self.last_hit_x = hit_pt.x;
                self.last_hit_y = hit_pt.y;
                self.last_hit_z = hit_pt.z;
                if let Some(ev) = self.destructibles[d_idx].apply_damage(85.0, dir) {
                    self.record_breach(ev);
                    self.sync_effective_colliders();
                }
                return 2;
            }
        }
        0
    }

    pub fn melee_progress(&self) -> f32 {
        if self.melee_timer <= 0.0 {
            0.0
        } else {
            1.0 - (self.melee_timer / 0.34).clamp(0.0, 1.0)
        }
    }

    pub fn vault_blend(&self) -> f32 {
        self.player.vault_blend()
    }

    pub fn take_vault_triggered(&mut self) -> bool {
        let t = self.player.vault_triggered;
        self.player.vault_triggered = false;
        t
    }

    pub fn add_suppression(&mut self, amount: f32) {
        self.suppression = (self.suppression + amount).clamp(0.0, 1.0);
    }

    pub fn suppression(&self) -> f32 {
        self.suppression
    }

    pub fn hurt_roll(&self) -> f32 {
        self.hurt_roll
    }

    pub fn reload(&mut self) -> bool {
        let started = self.weapon.start_reload(self.hell_mode, self.pvp_mode);
        if started {
            let p_pos = self.player.eye_position();
            self.push_event(
                EvKind::Reload,
                self.weapon.kind.idx() as i32,
                p_pos.x,
                p_pos.y,
                p_pos.z,
                0.0,
                0.0,
                0.0,
                1.0,
                0,
            );
        }
        started
    }

    pub fn take_auto_reload(&mut self) -> bool {
        let triggered = self.weapon.auto_reload_triggered;
        self.weapon.auto_reload_triggered = false;
        triggered
    }

    pub fn take_footstep(&mut self) -> bool {
        let triggered = self.player.footstep_triggered;
        self.player.footstep_triggered = false;
        triggered
    }

    pub fn take_bot_fired(&mut self, index: usize) -> bool {
        if let Some(bot) = self.bots.get_mut(index) {
            let fired = bot.fired_flag;
            bot.fired_flag = false;
            return fired;
        }
        false
    }

    pub fn take_grenade_bounce(&mut self) -> bool {
        let mut any = false;
        for g in &mut self.grenades {
            if g.bounced_flag {
                g.bounced_flag = false;
                any = true;
            }
        }
        any
    }

    pub fn pop_explosion(&mut self) -> bool {
        self.current_explosion = self.pending_explosions.pop_front();
        self.current_explosion.is_some()
    }

    pub fn last_exp_x(&self) -> f32 {
        self.current_explosion.map_or(0.0, |e| e.x)
    }

    pub fn last_exp_y(&self) -> f32 {
        self.current_explosion.map_or(0.0, |e| e.y)
    }

    pub fn last_exp_z(&self) -> f32 {
        self.current_explosion.map_or(0.0, |e| e.z)
    }

    pub fn last_exp_radius(&self) -> f32 {
        self.current_explosion.map_or(6.0, |e| e.radius)
    }

    pub fn last_exp_is_micro(&self) -> bool {
        self.current_explosion.map_or(false, |e| e.is_micro)
    }

    pub fn pop_breach(&mut self) -> bool {
        self.current_breach = self.pending_breaches.pop_front();
        self.current_breach.is_some()
    }

    pub fn last_breach_id(&self) -> u32 {
        self.current_breach.map_or(0, |b| b.id)
    }

    pub fn last_breach_kind(&self) -> u8 {
        self.current_breach.map_or(0, |b| b.kind)
    }

    pub fn last_breach_x(&self) -> f32 {
        self.current_breach.map_or(0.0, |b| b.x)
    }

    pub fn last_breach_y(&self) -> f32 {
        self.current_breach.map_or(0.0, |b| b.y)
    }

    pub fn last_breach_z(&self) -> f32 {
        self.current_breach.map_or(0.0, |b| b.z)
    }

    pub fn last_breach_sx(&self) -> f32 {
        self.current_breach.map_or(1.0, |b| b.sx)
    }

    pub fn last_breach_sy(&self) -> f32 {
        self.current_breach.map_or(1.0, |b| b.sy)
    }

    pub fn last_breach_sz(&self) -> f32 {
        self.current_breach.map_or(1.0, |b| b.sz)
    }

    pub fn last_breach_ix(&self) -> f32 {
        self.current_breach.map_or(0.0, |b| b.ix)
    }

    pub fn last_breach_iy(&self) -> f32 {
        self.current_breach.map_or(0.0, |b| b.iy)
    }

    pub fn last_breach_iz(&self) -> f32 {
        self.current_breach.map_or(0.0, |b| b.iz)
    }

    pub fn destructible_count(&self) -> usize {
        self.destructibles.len()
    }

    pub fn destructible_stage(&self, i: usize) -> u8 {
        self.destructibles.get(i).map_or(3, |d| d.damage_stage())
    }

    pub fn destructible_hp_ratio(&self, i: usize) -> f32 {
        self.destructibles
            .get(i)
            .map_or(0.0, |d| (d.hp / d.max_hp).clamp(0.0, 1.0))
    }

    pub fn breaches_count(&self) -> u32 {
        self.breaches_count
    }

    // Scalar snapshot getters
    pub fn tick_count(&self) -> u64 {
        self.tick_count
    }

    pub fn cam_x(&self) -> f32 {
        self.player.eye_position().x
    }

    pub fn cam_y(&self) -> f32 {
        self.player.eye_position().y
    }

    pub fn cam_z(&self) -> f32 {
        self.player.eye_position().z
    }

    pub fn cam_yaw(&self) -> f32 {
        self.yaw
    }

    pub fn cam_pitch(&self) -> f32 {
        self.pitch + self.weapon.recoil_pitch * 0.45
    }

    pub fn walk_phase(&self) -> f32 {
        self.player.walk_phase
    }

    pub fn breath_phase(&self) -> f32 {
        self.player.breath_phase
    }

    pub fn player_speed(&self) -> f32 {
        self.player.velocity.length()
    }

    pub fn ads_blend(&self) -> f32 {
        self.player.ads_blend
    }

    pub fn tac_sprint_blend(&self) -> f32 {
        self.player.tac_sprint_blend
    }

    pub fn lean_amount(&self) -> f32 {
        self.player.lean_amount
    }

    pub fn landing_impulse(&self) -> f32 {
        self.player.landing_impulse
    }

    pub fn weapon_deadzone_yaw(&self) -> f32 {
        self.weapon.deadzone_yaw
    }

    pub fn weapon_deadzone_pitch(&self) -> f32 {
        self.weapon.deadzone_pitch
    }

    pub fn weapon_recoil_kickback(&self) -> f32 {
        self.weapon.recoil_kickback
    }

    pub fn weapon_recoil_roll(&self) -> f32 {
        self.weapon.recoil_roll
    }

    pub fn reload_progress(&self) -> f32 {
        self.weapon.reload_progress(self.hell_mode, self.pvp_mode)
    }

    pub fn last_thrown_x(&self) -> f32 {
        self.grenades.last().map_or(0.0, |g| g.pos.x)
    }

    pub fn last_thrown_y(&self) -> f32 {
        self.grenades.last().map_or(0.0, |g| g.pos.y)
    }

    pub fn last_thrown_z(&self) -> f32 {
        self.grenades.last().map_or(0.0, |g| g.pos.z)
    }

    pub fn last_thrown_vx(&self) -> f32 {
        self.grenades.last().map_or(0.0, |g| g.vel.x)
    }

    pub fn last_thrown_vy(&self) -> f32 {
        self.grenades.last().map_or(0.0, |g| g.vel.y)
    }

    pub fn last_thrown_vz(&self) -> f32 {
        self.grenades.last().map_or(0.0, |g| g.vel.z)
    }

    pub fn ammo(&self) -> u16 {
        self.weapon.ammo
    }

    pub fn reserve_ammo(&self) -> u16 {
        self.weapon.reserve_ammo
    }

    pub fn grenade_count(&self) -> u8 {
        self.grenade_count
    }

    pub fn is_reloading(&self) -> bool {
        self.weapon.is_reloading()
    }

    pub fn muzzle_flash(&self) -> f32 {
        (self.weapon.muzzle_flash_timer / 0.042).clamp(0.0, 1.0)
    }

    pub fn exposure_spike(&self) -> f32 {
        (self.weapon.exposure_spike + self.explosion_flash).min(1.6)
    }

    pub fn camera_shake(&self) -> f32 {
        self.camera_shake
    }

    pub fn tinnitus(&self) -> f32 {
        self.tinnitus
    }

    pub fn player_hp(&self) -> f32 {
        self.player_hp
    }

    pub fn damage_flash(&self) -> f32 {
        self.damage_flash
    }

    pub fn mission_time(&self) -> f32 {
        self.mission_time
    }

    pub fn mission_cleared(&self) -> bool {
        self.mission_cleared
    }

    pub fn shots_fired(&self) -> u32 {
        self.shots_fired
    }

    pub fn shots_hit(&self) -> u32 {
        self.shots_hit
    }

    pub fn headshots(&self) -> u32 {
        self.headshots
    }

    pub fn kills(&self) -> u32 {
        self.kills
    }

    pub fn last_hit_x(&self) -> f32 {
        self.last_hit_x
    }

    pub fn last_hit_y(&self) -> f32 {
        self.last_hit_y
    }

    pub fn last_hit_z(&self) -> f32 {
        self.last_hit_z
    }

    pub fn last_hit_nx(&self) -> f32 {
        self.last_hit_nx
    }

    pub fn last_hit_ny(&self) -> f32 {
        self.last_hit_ny
    }

    pub fn last_hit_nz(&self) -> f32 {
        self.last_hit_nz
    }

    pub fn last_hit_is_world(&self) -> bool {
        self.last_hit_is_world
    }

    pub fn last_hit_zone(&self) -> u8 {
        self.last_hit_zone
    }

    pub fn last_hit_killed(&self) -> bool {
        self.last_hit_killed
    }

    pub fn last_hit_crippled(&self) -> bool {
        self.last_hit_crippled
    }

    pub fn wall_obstruction(&self) -> f32 {
        self.wall_obstruction
    }

    pub fn stride_pitch_nod(&self) -> f32 {
        self.player.stride_pitch_nod()
    }

    /// True if segment `A -> B` is unobstructed by static arena colliders & intact destructibles.
    pub fn has_los(&self, ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32) -> bool {
        let a = Vec3::new(ax, ay, az);
        let b = Vec3::new(bx, by, bz);
        let delta = b.sub(a);
        let dist = delta.length();
        if dist < 1e-4 {
            return true;
        }
        let dir = delta.scale(1.0 / dist);
        for col in &self.effective_colliders {
            if let Some(t) = col.ray_intersect(a, dir) {
                if t > 0.02 && t < dist - 0.05 {
                    return false;
                }
            }
        }
        true
    }

    /// Writes 40 hot-loop state scalars into a single pre-allocated Float32Array to minimize WASM/JS crossings.
    pub fn fill_frame_snapshot(&self, out: &mut [f32]) {
        if out.len() < 40 {
            return;
        }
        let eye = self.player.eye_position();
        out[0] = eye.x;
        out[1] = eye.y;
        out[2] = eye.z;
        out[3] = self.yaw;
        out[4] = self.pitch + self.weapon.recoil_pitch * 0.45;
        out[5] = self.aim_punch_pitch;
        out[6] = self.aim_punch_yaw;
        out[7] = self.player.walk_phase;
        out[8] = self.player.breath_phase;
        out[9] = self.player.velocity.length();
        out[10] = self.player.ads_blend;
        out[11] = self.player.tac_sprint_blend;
        out[12] = self.player.slide_blend();
        out[13] = self.player.vault_blend();
        out[14] = self.player.lean_amount;
        out[15] = self.player.landing_impulse;
        out[16] = self.player.stride_pitch_nod();
        out[17] = self.hurt_roll;
        out[18] = self.camera_shake;
        out[19] = self.fov_impulse;
        out[20] = self.weapon.deadzone_yaw;
        out[21] = self.weapon.deadzone_pitch;
        out[22] = self.weapon.recoil_kickback;
        out[23] = self.weapon.recoil_roll;
        out[24] = self.weapon.reload_progress(self.hell_mode, self.pvp_mode);
        out[25] = if self.weapon.is_reloading() { 1.0 } else { 0.0 };
        out[26] = self.plate_progress();
        out[27] = if self.is_plating() { 1.0 } else { 0.0 };
        out[28] = self.melee_progress();
        out[29] = self.weapon.draw_progress();
        out[30] = (self.weapon.muzzle_flash_timer / 0.042).clamp(0.0, 1.0);
        out[31] = (self.weapon.exposure_spike + self.explosion_flash).min(1.6);
        out[32] = self.damage_flash;
        out[33] = self.suppression;
        out[34] = self.wall_obstruction;
        out[35] = self.player_hp;
        out[36] = self.player_armor;
        out[37] = self.armor_plates as f32;
        out[38] = self.weapon.ammo as f32;
        out[39] = self.weapon.reserve_ammo as f32;
    }

    // Dynamic physics props
    pub fn prop_count(&self) -> usize {
        self.props.len()
    }

    pub fn prop_x(&self, i: usize) -> f32 {
        self.props.get(i).map_or(0.0, |p| p.pos.x)
    }

    pub fn prop_y(&self, i: usize) -> f32 {
        self.props.get(i).map_or(0.0, |p| p.pos.y)
    }

    pub fn prop_z(&self, i: usize) -> f32 {
        self.props.get(i).map_or(0.0, |p| p.pos.z)
    }

    pub fn prop_rx(&self, i: usize) -> f32 {
        self.props.get(i).map_or(0.0, |p| p.rot.x)
    }

    pub fn prop_ry(&self, i: usize) -> f32 {
        self.props.get(i).map_or(0.0, |p| p.rot.y)
    }

    pub fn prop_rz(&self, i: usize) -> f32 {
        self.props.get(i).map_or(0.0, |p| p.rot.z)
    }

    // Barrels
    pub fn barrel_count(&self) -> usize {
        self.barrels.len()
    }

    pub fn barrel_x(&self, i: usize) -> f32 {
        self.barrels.get(i).map_or(0.0, |b| b.pos.x)
    }

    pub fn barrel_y(&self, i: usize) -> f32 {
        self.barrels.get(i).map_or(0.0, |b| b.pos.y)
    }

    pub fn barrel_z(&self, i: usize) -> f32 {
        self.barrels.get(i).map_or(0.0, |b| b.pos.z)
    }

    pub fn barrel_rx(&self, i: usize) -> f32 {
        self.barrels.get(i).map_or(0.0, |b| b.rot.x)
    }

    pub fn barrel_ry(&self, i: usize) -> f32 {
        self.barrels.get(i).map_or(0.0, |b| b.rot.y)
    }

    pub fn barrel_rz(&self, i: usize) -> f32 {
        self.barrels.get(i).map_or(0.0, |b| b.rot.z)
    }

    pub fn barrel_state(&self, i: usize) -> u8 {
        self.barrels.get(i).map_or(2, |b| b.state as u8)
    }

    // Active grenades
    pub fn active_grenade_count(&self) -> usize {
        self.grenades.len()
    }

    pub fn grenade_x(&self, i: usize) -> f32 {
        self.grenades.get(i).map_or(0.0, |g| g.pos.x)
    }

    pub fn grenade_y(&self, i: usize) -> f32 {
        self.grenades.get(i).map_or(0.0, |g| g.pos.y)
    }

    pub fn grenade_z(&self, i: usize) -> f32 {
        self.grenades.get(i).map_or(0.0, |g| g.pos.z)
    }

    pub fn grenade_rx(&self, i: usize) -> f32 {
        self.grenades.get(i).map_or(0.0, |g| g.rot.x)
    }

    pub fn grenade_ry(&self, i: usize) -> f32 {
        self.grenades.get(i).map_or(0.0, |g| g.rot.y)
    }

    pub fn grenade_rz(&self, i: usize) -> f32 {
        self.grenades.get(i).map_or(0.0, |g| g.rot.z)
    }

    // Bots
    pub fn bot_count(&self) -> usize {
        self.bots.len()
    }

    pub fn active_bot_count(&self) -> u32 {
        self.bots
            .iter()
            .filter(|b| b.state != BotState::Dead)
            .count() as u32
    }

    pub fn bot_x(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.position.x)
    }

    pub fn bot_y(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.position.y)
    }

    pub fn bot_z(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.position.z)
    }

    pub fn bot_yaw(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.yaw)
    }

    pub fn bot_state(&self, index: usize) -> u8 {
        self.bots.get(index).map_or(4, |b| b.state as u8)
    }

    pub fn bot_hp(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.hp)
    }

    pub fn bot_move_speed(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.move_speed)
    }

    pub fn bot_flinch(&self, index: usize) -> f32 {
        self.bots
            .get(index)
            .map_or(0.0, |b| (b.flinch_timer / 0.26).clamp(0.0, 1.0))
    }

    pub fn bot_death_progress(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.death_timer)
    }

    pub fn bot_kind(&self, index: usize) -> u8 {
        self.bots.get(index).map_or(0, |b| b.kind as u8)
    }

    pub fn bot_max_hp(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(135.0, |b| b.max_hp)
    }

    pub fn bot_crippled(&self, index: usize) -> bool {
        self.bots.get(index).map_or(false, |b| b.crippled)
    }

    pub fn bot_last_hit_zone(&self, index: usize) -> u8 {
        self.bots.get(index).map_or(0, |b| b.last_hit_zone as u8)
    }

    pub fn bot_attack_windup(&self, index: usize) -> f32 {
        self.bots.get(index).map_or(0.0, |b| b.attack_windup)
    }
}

impl Default for SimEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use explosives::{BarrelState, GRENADE_FUSE_SECONDS};
    use math::PLAYER_SPAWN_Z;
    use weapon::{DEADZONE_MAX_PITCH, DEADZONE_MAX_YAW, MAG_CAPACITY, RELOAD_DURATION};

    #[test]
    fn fixed_128hz_accumulator_determinism() {
        let mut a = SimEngine::new();
        let mut b = SimEngine::new();
        a.start_mission();
        b.start_mission();

        a.set_input(1.0, 0.0, false, false, false, false, 0.0, 0.01, 0.0);
        b.set_input(1.0, 0.0, false, false, false, false, 0.0, 0.01, 0.0);

        let steps_a = a.step(0.0625) + a.step(0.0625);
        let mut steps_b = 0;
        for _ in 0..16 {
            steps_b += b.step(FIXED_DT);
        }

        assert_eq!(steps_a, 16);
        assert_eq!(steps_b, 16);
        assert_eq!(a.tick_count(), b.tick_count());
        assert!((a.cam_z() - b.cam_z()).abs() < 1e-5);
    }

    #[test]
    fn counter_strafe_brakes_faster_than_coasting() {
        let mut coast = SimEngine::new();
        let mut brake = SimEngine::new();
        coast.start_mission();
        brake.start_mission();

        coast.set_input(0.0, 1.0, false, false, false, false, 0.0, 0.0, 0.0);
        brake.set_input(0.0, 1.0, false, false, false, false, 0.0, 0.0, 0.0);
        coast.step(0.1);
        brake.step(0.1);

        coast.set_input(0.0, 0.0, false, false, false, false, 0.0, 0.0, 0.0);
        brake.set_input(0.0, -1.0, false, false, false, false, 0.0, 0.0, 0.0);
        coast.step(0.06);
        brake.step(0.06);

        assert!(brake.player.velocity.x < coast.player.velocity.x);
    }

    #[test]
    fn free_aim_deadzone_clamps_within_bounds() {
        let mut sim = SimEngine::new();
        sim.set_input(0.0, 0.0, false, false, false, false, 0.0, 2.0, -2.0);
        assert!(sim.weapon_deadzone_yaw() <= DEADZONE_MAX_YAW + 1e-6);
        assert!(sim.weapon_deadzone_pitch() >= -DEADZONE_MAX_PITCH - 1e-6);
    }

    #[test]
    fn auto_reload_triggers_on_empty_mag_and_completes_fast() {
        let mut sim = SimEngine::new();
        sim.start_mission();
        assert_eq!(sim.ammo(), MAG_CAPACITY);
        for _ in 0..MAG_CAPACITY {
            sim.fire();
            sim.step(0.07);
            sim.step(0.07);
        }
        assert_eq!(sim.ammo(), 0);
        sim.step(FIXED_DT);
        assert!(sim.is_reloading());
        assert!(sim.take_auto_reload());

        let mut elapsed = 0.0;
        while elapsed < RELOAD_DURATION + 0.1 {
            sim.step(0.05);
            elapsed += 0.05;
        }
        assert!(!sim.is_reloading());
        assert_eq!(sim.ammo(), MAG_CAPACITY);
    }

    #[test]
    fn head_and_body_raycast_hitboxes_distinguish_zones() {
        let mut bot = Bot::new(99, Vec3::new(0.0, 0.0, -5.0), Vec3::default(), 0.0);
        let origin = Vec3::new(0.0, 1.62, 0.0);

        let head_hit = bot.raycast_hit(origin, Vec3::new(0.0, 0.0, -1.0));
        assert_eq!(head_hit.map(|h| h.0), Some(HitZone::Head));

        let body_dir = Vec3::new(0.0, 1.0 - 1.62, -5.0).normalize();
        let body_hit = bot.raycast_hit(origin, body_dir);
        assert_eq!(body_hit.map(|h| h.0), Some(HitZone::Body));

        assert!(bot.apply_damage(HitZone::Body));
        assert_eq!(bot.state, BotState::Flinch);
        assert!(bot.hp > 0.0);

        // Headshot deals heavy damage (58.8) but does NOT one-shot a healthy 135 HP infected
        assert!(bot.apply_damage(HitZone::Head));
        assert!(bot.hp > 40.0);
        assert_eq!(bot.state, BotState::Flinch);

        assert!(bot.apply_damage(HitZone::Head));
        assert_eq!(bot.state, BotState::Dead);
        assert_eq!(bot.hp, 0.0);
    }

    #[test]
    fn cover_wall_blocks_gunfire_and_slides_player() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_bot(0.0, 0.0, PLAYER_SPAWN_Z - 17.2, 0.0, 0.0, 0.0);
        sim.add_collider(-2.0, 0.0, PLAYER_SPAWN_Z - 13.2, 2.0, 3.0, PLAYER_SPAWN_Z - 12.6);
        sim.start_mission();

        let hit = sim.fire();
        assert_eq!(hit, 0);
        assert_eq!(sim.active_bot_count(), 1);

        sim.set_input(1.0, 0.0, true, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..320 {
            sim.step(0.016);
        }
        assert!(sim.cam_z() >= PLAYER_SPAWN_Z - 12.25);
    }

    #[test]
    fn clearing_all_bots_triggers_mission_cleared() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_bot(0.0, 0.0, PLAYER_SPAWN_Z - 6.0, 0.0, 0.0, 0.0);
        sim.start_mission();

        assert!(!sim.mission_cleared());
        // Requires 3 headshots (no cheap 1-hit kill)
        for _ in 0..5 {
            sim.fire();
            sim.step(0.35);
        }
        sim.step(FIXED_DT);
        assert!(sim.mission_cleared());
        assert_eq!(sim.kills(), 1);
    }

    #[test]
    fn barrel_detonation_chains_and_kills_nearby_bot() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_barrels();
        sim.add_barrel(0.0, 0.0, PLAYER_SPAWN_Z - 16.2);
        sim.add_barrel(2.2, 0.0, PLAYER_SPAWN_Z - 16.2);
        sim.add_bot(1.8, 0.0, PLAYER_SPAWN_Z - 16.4, 0.0, 0.0, 0.0);
        sim.start_mission();

        let desired_pitch = ((0.48_f32 - 1.66) / 16.2).atan();
        sim.set_input(0.0, 0.0, false, false, false, true, 0.0, 0.0, desired_pitch);
        for _ in 0..10 {
            sim.step(0.02);
        }
        sim.set_input(0.0, 0.0, false, false, false, true, 0.0, 0.0, 0.0);
        assert_eq!(sim.fire(), 4);
        sim.step(0.07);
        sim.step(0.07);
        assert_eq!(sim.fire(), 4);

        for _ in 0..10 {
            sim.step(0.02);
        }
        assert!(sim.barrel_y(0) > 0.5);

        for _ in 0..30 {
            sim.step(0.02);
        }

        assert!(sim.pop_explosion());
        assert_eq!(sim.barrel_state(0), BarrelState::Detonated as u8);
        assert_eq!(sim.barrel_state(1), BarrelState::Detonated as u8);
        assert_eq!(sim.active_bot_count(), 0);
    }

    #[test]
    fn he_explosive_round_blasts_physics_prop_and_nearby_bot() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_props();
        sim.toggle_he_rounds();
        // Wall right behind prop & bot
        sim.add_collider(-2.0, 0.0, PLAYER_SPAWN_Z - 17.7, 2.0, 3.0, PLAYER_SPAWN_Z - 17.4);
        sim.add_prop(0.6, 0.2, PLAYER_SPAWN_Z - 17.0, 0.2, 0.2, 0.2, 2.0);
        sim.add_bot(0.8, 0.0, PLAYER_SPAWN_Z - 17.2, 0.0, 0.0, 0.0);
        sim.start_mission();

        sim.fire();
        assert!(sim.pop_explosion());
        assert!(sim.last_exp_is_micro());

        for _ in 0..4 {
            sim.step(0.02);
        }
        assert!(sim.prop_y(0) > 0.22);
        for _ in 0..10 {
            sim.step(0.02);
        }
        assert!(sim.prop_x(0) > 0.62);
    }

    #[test]
    fn frag_grenade_bounces_and_detonates() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.start_mission();

        assert!(sim.throw_grenade());
        assert_eq!(sim.grenade_count(), STARTING_GRENADES - 1);
        assert_eq!(sim.active_grenade_count(), 1);

        let mut elapsed = 0.0;
        let mut exploded = false;
        while elapsed < GRENADE_FUSE_SECONDS + 0.2 {
            sim.step(0.05);
            if sim.pop_explosion() {
                exploded = true;
            }
            elapsed += 0.05;
        }
        assert!(exploded);
        assert_eq!(sim.active_grenade_count(), 0);
    }

    #[test]
    fn passive_health_regen_recovers_after_delay() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.player_hp = 20.0;
        sim.time_since_damaged = 0.0;
        sim.start_mission();

        for _ in 0..350 {
            sim.step(0.02); // 7.0s total -> 1.5s past 5.5s delay
        }
        assert!(sim.player_hp() > 24.0 && sim.player_hp() <= 42.0);
    }

    #[test]
    fn qe_lean_clamps_against_adjacent_wall() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_collider(0.38, 0.0, PLAYER_SPAWN_Z - 1.5, 1.0, 3.0, PLAYER_SPAWN_Z + 1.5);
        sim.start_mission();

        sim.set_input(0.0, 0.0, false, false, false, false, 1.0, 0.0, 0.0);
        for _ in 0..50 {
            sim.step(0.016);
        }
        assert!(sim.cam_x() <= 0.145);
    }

    #[test]
    fn destructible_wall_blocks_until_breached_then_opens_path() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_destructibles();
        sim.toggle_he_rounds();
        let wz_min = PLAYER_SPAWN_Z - 3.4;
        let wz_max = PLAYER_SPAWN_Z - 3.0;
        sim.add_destructible(0, -1.0, 0.0, wz_min, 1.0, 3.2, wz_max, 120.0, true);
        sim.start_mission();

        // Walk into intact wall -> blocked behind wz_max + PLAYER_RADIUS
        sim.set_input(1.0, 0.0, true, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..100 {
            sim.step(0.016);
        }
        assert!(sim.cam_z() >= wz_max + 0.3);

        // Shoot with HE until breached
        let mut breached = false;
        for _ in 0..8 {
            let code = sim.fire();
            sim.step(0.07);
            if code == 7 || sim.pop_breach() {
                breached = true;
                break;
            }
        }
        assert!(breached);
        assert_eq!(sim.destructible_stage(0), 3);
        assert_eq!(sim.breaches_count(), 1);

        // Walk freely through freshly blown hole
        sim.set_input(1.0, 0.0, true, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..100 {
            sim.step(0.016);
        }
        assert!(sim.cam_z() < wz_min - 1.0);
    }

    #[test]
    fn grenade_and_he_breach_nearby_destructibles() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_destructibles();
        let wz_min = PLAYER_SPAWN_Z - 4.6;
        let wz_max = PLAYER_SPAWN_Z - 4.2;
        sim.add_destructible(1, -1.5, 0.0, wz_min, 1.5, 3.2, wz_max, 180.0, true);
        sim.start_mission();

        sim.set_input(0.0, 0.0, false, false, false, false, 0.0, 0.0, -0.55);
        assert!(sim.throw_grenade());
        let mut elapsed = 0.0;
        let mut breach_popped = false;
        while elapsed < GRENADE_FUSE_SECONDS + 0.3 {
            sim.step(0.05);
            if sim.pop_breach() {
                breach_popped = true;
            }
            elapsed += 0.05;
        }
        assert!(breach_popped);
        assert_eq!(sim.destructible_stage(0), 3);
    }

    #[test]
    fn hell_mode_prevents_self_blast_and_spawns_clusters() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.set_hell_mode(true);
        sim.start_mission();

        assert!(sim.hell_mode());
        assert_eq!(sim.player_hp(), MAX_HELL_HP);
        assert_eq!(sim.grenade_count(), HELL_GRENADES);

        // Throw grenade at our own feet & confirm zero self-damage + cluster bomblets spawn
        sim.set_input(0.0, 0.0, false, false, false, false, 0.0, 0.0, -1.2);
        assert!(sim.throw_grenade());

        let mut explosions = 0;
        let mut saw_clusters = false;
        let mut elapsed = 0.0;
        while elapsed < GRENADE_FUSE_SECONDS + 1.0 {
            sim.step(0.04);
            while sim.pop_explosion() {
                explosions += 1;
            }
            if sim.active_grenade_count() >= 2 {
                saw_clusters = true;
            }
            elapsed += 0.04;
        }
        assert!(saw_clusters);
        assert!(explosions >= 3);
        assert_eq!(sim.player_hp(), MAX_HELL_HP);
    }

    #[test]
    fn light_stand_destructible_never_blocks_player_movement() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_destructibles();
        let lz_min = PLAYER_SPAWN_Z - 2.6;
        let lz_max = PLAYER_SPAWN_Z - 1.5;
        sim.add_destructible(4, -0.55, 0.0, lz_min, 0.55, 2.1, lz_max, 30.0, false);
        sim.start_mission();

        sim.set_input(1.0, 0.0, true, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..80 {
            sim.step(0.016);
        }
        assert!(sim.cam_z() < lz_min - 0.4);
    }

    #[test]
    fn force_breach_and_restore_sync_destructibles() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_destructibles();
        sim.add_destructible(0, -1.0, 0.0, 10.0, 1.0, 3.2, 10.4, 150.0, true);
        sim.start_mission();

        assert!(sim.force_breach_destructible(0, 0.0, 0.0, -1.0));
        assert_eq!(sim.destructible_stage(0), 3);
        assert!(sim.pop_breach());

        sim.restore_all_destructibles();
        assert_eq!(sim.destructible_stage(0), 0);
        assert_eq!(sim.breaches_count(), 0);
    }

    #[test]
    fn pvp_mode_teleports_and_skips_bots() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_bot(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        sim.set_pvp_mode(true);
        sim.set_player_pose(0.0, 0.0, -15.2, std::f32::consts::PI);

        assert!(sim.pvp_mode());
        assert_eq!(sim.player_hp(), PVP_MAX_HP);
        assert_eq!(sim.grenade_count(), PVP_GRENADES);
        assert!((sim.cam_z() + 15.2).abs() < 1e-4);

        sim.step(0.5);
        assert!(!sim.mission_cleared());
        assert_eq!(sim.active_bot_count(), 1);
    }

    #[test]
    fn tactical_slide_triggers_from_sprint_and_lowers_eye() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.start_mission();

        // Sprint forward until speed > 4.2 m/s
        sim.set_input(1.0, 0.0, true, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..35 {
            sim.step(0.016);
        }
        assert!(sim.player_speed() > 4.2);

        // Press crouch while sprinting -> triggers slide
        sim.set_input(1.0, 0.0, true, true, false, false, 0.0, 0.0, 0.0);
        sim.step(0.05);
        assert!(sim.take_slide_triggered());
        assert!(sim.slide_blend() > 0.5);

        for _ in 0..10 {
            sim.step(0.016);
        }
        assert!(sim.cam_y() < 1.15);
    }

    #[test]
    fn aim_punch_and_armor_resistance_scale_with_vest() {
        let mut armored = SimEngine::new();
        let mut unarmored = SimEngine::new();
        armored.apply_aim_punch(0.10, 0.04, 0.0, 0.0, 2.0, true);
        unarmored.apply_aim_punch(0.10, 0.04, 0.0, 0.0, 2.0, false);
        assert!(armored.aim_punch_pitch() < unarmored.aim_punch_pitch() * 0.5);
    }

    #[test]
    fn armor_plating_completes_and_restores_vest() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.start_mission();
        sim.set_player_hp(40.0);
        assert!(sim.start_armor_plate());
        assert!(sim.is_plating());

        for _ in 0..75 {
            sim.step(0.016);
        }
        assert!(!sim.is_plating());
        assert!(sim.take_plate_completed());
        assert!((sim.player_hp() - 85.0).abs() < 1e-3);
        assert_eq!(sim.armor_plates(), STARTING_PLATES - 1);
    }

    #[test]
    fn weapon_switching_preserves_ammo_and_m870_pellets_breach() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_destructibles();
        sim.add_destructible(2, -1.0, 0.0, PLAYER_SPAWN_Z - 3.0, 1.0, 1.8, PLAYER_SPAWN_Z - 2.6, 120.0, true);
        sim.start_mission();

        assert_eq!(sim.weapon_kind(), 0);
        assert!(sim.set_weapon_kind(2)); // M870
        assert_eq!(sim.weapon_kind(), 2);
        assert_eq!(sim.ammo(), 5);

        for _ in 0..25 {
            sim.step(0.016);
        }
        let res = sim.fire();
        assert!(res == 6 || res == 7);
        assert_eq!(sim.ammo(), 4);

        assert!(sim.set_weapon_kind(1)); // MP7
        assert_eq!(sim.ammo(), 20);
        assert!(sim.set_weapon_kind(2)); // back to M870
        assert_eq!(sim.ammo(), 4);
    }

    #[test]
    fn melee_bash_damages_bot_and_cover() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.clear_destructibles();
        sim.add_destructible(2, -1.0, 0.0, PLAYER_SPAWN_Z - 1.8, 1.0, 1.9, PLAYER_SPAWN_Z - 1.4, 70.0, true);
        sim.start_mission();

        let code = sim.trigger_melee();
        assert_eq!(code, 2);
        assert_eq!(sim.destructible_stage(0), 3);
    }

    #[test]
    fn cover_vault_lifts_over_crate() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_collider(-1.2, 0.0, PLAYER_SPAWN_Z - 1.3, 1.2, 1.0, PLAYER_SPAWN_Z - 0.55);
        sim.start_mission();

        sim.set_input(1.0, 0.0, false, false, true, false, 0.0, 0.0, 0.0);
        sim.step(0.02);
        assert!(sim.take_vault_triggered());
        assert!(sim.vault_blend() > 0.0);

        for _ in 0..25 {
            sim.step(0.02);
        }
        assert!(sim.cam_y() > 2.2);
    }

    #[test]
    fn frame_snapshot_matches_scalar_getters() {
        let mut sim = SimEngine::new();
        sim.start_mission();
        sim.set_input(1.0, 0.25, false, false, false, false, 0.5, 0.02, -0.01);
        sim.step(0.05);

        let mut buf = [0.0_f32; 40];
        sim.fill_frame_snapshot(&mut buf);
        assert!((buf[0] - sim.cam_x()).abs() < 1e-6);
        assert!((buf[1] - sim.cam_y()).abs() < 1e-6);
        assert!((buf[2] - sim.cam_z()).abs() < 1e-6);
        assert!((buf[9] - sim.player_speed()).abs() < 1e-6);
        assert!((buf[35] - sim.player_hp()).abs() < 1e-6);
        assert!((buf[38] - sim.ammo() as f32).abs() < 1e-6);
    }

    #[test]
    fn step_up_low_curb_smoothly() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_collider(-1.5, 0.0, PLAYER_SPAWN_Z - 1.4, 1.5, 0.26, PLAYER_SPAWN_Z - 0.6);
        sim.start_mission();

        sim.set_input(1.0, 0.0, false, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..45 {
            sim.step(0.02);
        }
        assert!(sim.cam_y() > 1.82);
    }

    #[test]
    fn wall_obstruction_engages_near_wall() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_collider(-1.0, 0.0, PLAYER_SPAWN_Z - 0.85, 1.0, 3.0, PLAYER_SPAWN_Z - 0.55);
        sim.start_mission();

        for _ in 0..25 {
            sim.step(0.02);
        }
        assert!(sim.wall_obstruction() > 0.35);
    }

    #[test]
    fn has_los_detects_occluding_wall() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_collider(-2.0, 0.0, 0.0, 2.0, 3.0, 0.5);
        sim.sync_effective_colliders();
        assert!(!sim.has_los(0.0, 1.4, 5.0, 0.0, 1.4, -5.0));
        assert!(sim.has_los(5.0, 1.4, 5.0, 5.0, 1.4, -5.0));
    }

    #[test]
    fn suppressed_mp7_alerts_smaller_radius_than_m870() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_collider(-4.0, 0.0, PLAYER_SPAWN_Z - 6.0, 4.0, 3.5, PLAYER_SPAWN_Z - 5.0);
        sim.add_bot(0.0, 0.0, PLAYER_SPAWN_Z - 14.0, 0.0, 0.0, 0.0);
        sim.start_mission();

        sim.weapon.set_kind(WeaponKind::Mp7);
        for _ in 0..25 {
            sim.step(0.02);
        }
        sim.fire();
        assert!(!sim.bots[0].alerted);

        sim.weapon.set_kind(WeaponKind::M870);
        for _ in 0..25 {
            sim.step(0.02);
        }
        sim.fire();
        assert!(sim.bots[0].alerted);
    }

    #[test]
    fn bot_turns_smoothly_toward_threat() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_bot(5.0, 0.0, PLAYER_SPAWN_Z, 0.0, 0.0, 0.0);
        sim.start_mission();
        sim.bots[0].alerted = true;

        let target_yaw = (-5.0_f32).atan2(0.0);
        sim.step(0.05);
        let y_after = sim.bot_yaw(0);
        assert!(y_after < -0.1 && y_after > target_yaw + 0.5);
    }

    #[test]
    fn no_one_hit_kill_on_afflicted_headshot() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_enemy(0, 0.0, 0.0, PLAYER_SPAWN_Z - 6.0, 0.0);
        sim.start_mission();

        let code = sim.fire();
        assert_eq!(code, 2);
        assert!(!sim.last_hit_killed());
        assert!(sim.bot_hp(0) > 70.0 && sim.bot_hp(0) < 85.0);
        assert_eq!(sim.active_bot_count(), 1);
    }

    #[test]
    fn leg_shots_cripple_and_slow_infected() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_enemy(0, 0.0, 0.0, PLAYER_SPAWN_Z - 8.0, 0.0);
        sim.start_mission();

        let aim_leg_pitch = ((0.35_f32 - 1.66) / 8.0).atan();
        sim.set_input(0.0, 0.0, false, false, false, true, 0.0, 0.0, aim_leg_pitch);
        sim.step(0.2);
        sim.set_input(0.0, 0.0, false, false, false, true, 0.0, 0.0, 0.0);
        for _ in 0..10 {
            sim.step(0.02);
        }

        assert_eq!(sim.fire(), 8);
        assert!(!sim.bot_crippled(0));
        for _ in 0..20 {
            sim.step(0.02);
        }
        assert_eq!(sim.fire(), 8);
        assert!(sim.bot_crippled(0));

        for _ in 0..40 {
            sim.step(0.02);
        }
        // Crippled Afflicted chase speed is capped at 2.85 * 0.42 = ~1.20 m/s
        assert!(sim.bot_move_speed(0) < 1.35);
    }

    #[test]
    fn brute_requires_sustained_fire() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.add_enemy(2, 0.0, 0.0, PLAYER_SPAWN_Z - 6.0, 0.0);
        sim.start_mission();

        for _ in 0..4 {
            sim.fire();
            sim.step(0.2);
        }
        assert!(sim.bot_hp(0) > 80.0);
        assert_eq!(sim.active_bot_count(), 1);
    }

    #[test]
    fn gate_collider_unlocks_passage() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        let gate_idx = sim.add_collider(-2.0, 0.0, PLAYER_SPAWN_Z - 3.0, 2.0, 3.0, PLAYER_SPAWN_Z - 2.5);
        sim.start_mission();

        sim.set_input(1.0, 0.0, true, false, false, false, 0.0, 0.0, 0.0);
        for _ in 0..80 {
            sim.step(0.016);
        }
        assert!(sim.cam_z() >= PLAYER_SPAWN_Z - 2.6);

        sim.set_collider_enabled(gate_idx, false);
        for _ in 0..100 {
            sim.step(0.016);
        }
        assert!(sim.cam_z() < PLAYER_SPAWN_Z - 4.0);
    }

    #[test]
    fn directional_hurt_roll_and_event_queue() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        // Spawn attacker directly to the player's left (-X at PLAYER_SPAWN_Z)
        sim.add_enemy(0, -1.0, 0.0, PLAYER_SPAWN_Z, 0.0);
        sim.start_mission();
        sim.clear_events();

        let mut saw_hurt = false;
        for _ in 0..140 {
            sim.step(0.016);
            let len = sim.events_len();
            if len > 0 {
                let slice = unsafe {
                    std::slice::from_raw_parts(sim.events_ptr(), len * sim.event_stride())
                };
                for chunk in slice.chunks_exact(EVENT_STRIDE) {
                    if chunk[0] as u8 == EvKind::PlayerHurt as u8 {
                        saw_hurt = true;
                        // Attacker on left (-X) -> away direction (+X) -> negative roll (tilt right)
                        assert!(chunk[5] > 0.5, "away.x should push player right: {}", chunk[5]);
                        assert!(sim.hurt_roll() < 0.0, "hurt_roll should tilt away from left attacker: {}", sim.hurt_roll());
                    }
                }
                sim.clear_events();
            }
            if saw_hurt {
                sim.step(0.016);
                assert!(sim.cam_x() > 0.01, "knockback should shove player right: {}", sim.cam_x());
                break;
            }
        }
        assert!(saw_hurt, "expected PlayerHurt event from left attacker");
        assert_eq!(sim.events_len(), 0);
    }

    #[test]
    fn dry_fire_and_shot_events_drain() {
        let mut sim = SimEngine::new();
        sim.clear_bots();
        sim.start_mission();
        sim.clear_events();

        assert_eq!(sim.fire(), 0);
        assert!(sim.events_len() >= 1);
        let first_kind = unsafe { *sim.events_ptr() } as u8;
        assert_eq!(first_kind, EvKind::Shot as u8);
        sim.clear_events();
        assert_eq!(sim.events_len(), 0);

        // Drain magazine and trigger dry-fire
        sim.weapon.ammo = 0;
        sim.weapon.fire_cooldown = 0.0;
        assert_eq!(sim.fire(), 3);
        let dry_kind = unsafe { *sim.events_ptr() } as u8;
        assert_eq!(dry_kind, EvKind::DryFire as u8);
    }
}
