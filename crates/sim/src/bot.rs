use crate::math::{ray_aabb, resolve_circle_xz, Aabb, Vec3, ARENA_HALF_X, ARENA_HALF_Z};

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum EnemyKind {
    Afflicted = 0,
    Stalker = 1,
    Brute = 2,
}

impl EnemyKind {
    pub fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Stalker,
            2 => Self::Brute,
            _ => Self::Afflicted,
        }
    }

    pub fn stats(self) -> EnemyStats {
        match self {
            Self::Afflicted => EnemyStats {
                max_hp: 135.0,
                leg_hp: 38.0,
                walk_speed: 1.45,
                chase_speed: 2.85,
                reach: 1.65,
                radius: 0.36,
                damage: 18.0,
                windup: 0.38,
                cooldown: 1.25,
                scale: 1.0,
            },
            Self::Stalker => EnemyStats {
                max_hp: 95.0,
                leg_hp: 28.0,
                walk_speed: 1.90,
                chase_speed: 4.55,
                reach: 1.55,
                radius: 0.32,
                damage: 15.0,
                windup: 0.26,
                cooldown: 0.95,
                scale: 0.92,
            },
            Self::Brute => EnemyStats {
                max_hp: 340.0,
                leg_hp: 110.0,
                walk_speed: 1.10,
                chase_speed: 2.25,
                reach: 2.10,
                radius: 0.48,
                damage: 34.0,
                windup: 0.55,
                cooldown: 1.75,
                scale: 1.28,
            },
        }
    }
}

#[derive(Copy, Clone, Debug)]
pub struct EnemyStats {
    pub max_hp: f32,
    pub leg_hp: f32,
    pub walk_speed: f32,
    pub chase_speed: f32,
    pub reach: f32,
    pub radius: f32,
    pub damage: f32,
    pub windup: f32,
    pub cooldown: f32,
    pub scale: f32,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum BotState {
    Idle = 0,
    Peeking = 1,
    MovingToCover = 2,
    Flinch = 3,
    Dead = 4,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum HitZone {
    None = 0,
    Body = 1,
    Head = 2,
    Legs = 3,
}

#[derive(Clone, Debug)]
pub struct Bot {
    pub id: u32,
    pub kind: EnemyKind,
    pub position: Vec3,
    pub home_position: Vec3,
    pub peek_offset: Vec3,
    pub blast_vel: Vec3,
    pub stagger_vel: Vec3,
    pub yaw: f32,
    pub hp: f32,
    pub max_hp: f32,
    pub leg_hp: f32,
    pub crippled: bool,
    pub last_hit_zone: HitZone,
    pub state: BotState,
    pub move_speed: f32,
    pub flinch_timer: f32,
    pub death_timer: f32,
    pub state_timer: f32,
    pub attack_windup: f32,
    pub attack_cooldown: f32,
    pub fire_cooldown: f32,
    pub fired_flag: bool,
    pub attacked_flag: bool,
    pub alerted: bool,
    pub burst_remaining: u8,
    rng_state: u32,
}

#[derive(Copy, Clone, Debug, Default)]
pub struct BotStepOut {
    pub dealt: f32,
    pub attack_started: bool,
    pub attacked: bool,
}

impl Bot {
    pub fn new(id: u32, position: Vec3, peek_offset: Vec3, yaw: f32) -> Self {
        let mut bot = Self::new_kind(id, EnemyKind::Afflicted, position, yaw);
        bot.peek_offset = peek_offset;
        bot
    }

    pub fn new_kind(id: u32, kind: EnemyKind, position: Vec3, yaw: f32) -> Self {
        let st = kind.stats();
        Self {
            id,
            kind,
            position,
            home_position: position,
            peek_offset: Vec3::default(),
            blast_vel: Vec3::default(),
            stagger_vel: Vec3::default(),
            yaw,
            hp: st.max_hp,
            max_hp: st.max_hp,
            leg_hp: st.leg_hp,
            crippled: false,
            last_hit_zone: HitZone::None,
            state: BotState::Idle,
            move_speed: 0.0,
            flinch_timer: 0.0,
            death_timer: 0.0,
            state_timer: (id as f32) * 0.73,
            attack_windup: 0.0,
            attack_cooldown: 0.35 + (id as f32 % 4.0) * 0.12,
            fire_cooldown: 0.75,
            fired_flag: false,
            attacked_flag: false,
            alerted: false,
            burst_remaining: 0,
            rng_state: 0x9E37_79B9_u32.wrapping_add(id.wrapping_mul(0x85EB_CA6B)),
        }
    }

    fn next_rand(&mut self) -> f32 {
        let mut x = self.rng_state;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng_state = x;
        (x as f32) / (u32::MAX as f32)
    }

    pub fn head_aabb(&self) -> (Vec3, Vec3) {
        let s = self.kind.stats().scale * if self.crippled { 0.82 } else { 1.0 };
        let cy_drop = if self.crippled { 0.28 } else { 0.0 };
        let min = Vec3::new(
            self.position.x - 0.17 * s,
            self.position.y + 1.42 * s - cy_drop,
            self.position.z - 0.17 * s,
        );
        let max = Vec3::new(
            self.position.x + 0.17 * s,
            self.position.y + 1.82 * s - cy_drop,
            self.position.z + 0.17 * s,
        );
        (min, max)
    }

    pub fn body_aabb(&self) -> (Vec3, Vec3) {
        let s = self.kind.stats().scale;
        let cy_drop = if self.crippled { 0.24 } else { 0.0 };
        let min = Vec3::new(
            self.position.x - 0.32 * s,
            self.position.y + 0.72 * s - cy_drop * 0.5,
            self.position.z - 0.28 * s,
        );
        let max = Vec3::new(
            self.position.x + 0.32 * s,
            self.position.y + 1.42 * s - cy_drop,
            self.position.z + 0.28 * s,
        );
        (min, max)
    }

    pub fn legs_aabb(&self) -> (Vec3, Vec3) {
        let s = self.kind.stats().scale;
        let min = Vec3::new(
            self.position.x - 0.30 * s,
            self.position.y + 0.0,
            self.position.z - 0.26 * s,
        );
        let max = Vec3::new(
            self.position.x + 0.30 * s,
            self.position.y + 0.72 * s,
            self.position.z + 0.26 * s,
        );
        (min, max)
    }

    pub fn raycast_hit(&self, origin: Vec3, dir: Vec3) -> Option<(HitZone, f32)> {
        if self.state == BotState::Dead {
            return None;
        }
        let (h_min, h_max) = self.head_aabb();
        let head_hit = ray_aabb(origin, dir, h_min, h_max).map(|t| (HitZone::Head, t));
        let (b_min, b_max) = self.body_aabb();
        let body_hit = ray_aabb(origin, dir, b_min, b_max).map(|t| (HitZone::Body, t));
        let (l_min, l_max) = self.legs_aabb();
        let legs_hit = ray_aabb(origin, dir, l_min, l_max).map(|t| (HitZone::Legs, t));

        let mut best: Option<(HitZone, f32)> = None;
        for cand in [head_hit, body_hit, legs_hit].into_iter().flatten() {
            best = match best {
                None => Some(cand),
                Some((bz, bt)) => {
                    if cand.0 == HitZone::Head && cand.1 <= bt + 0.03 {
                        Some(cand)
                    } else if bz == HitZone::Head && bt <= cand.1 + 0.03 {
                        Some((bz, bt))
                    } else if cand.1 < bt {
                        Some(cand)
                    } else {
                        Some((bz, bt))
                    }
                }
            };
        }
        best
    }

    pub fn apply_damage(&mut self, zone: HitZone) -> bool {
        self.apply_damage_scaled(zone, 28.0, Vec3::default(), 0.0)
    }

    pub fn apply_damage_scaled(
        &mut self,
        zone: HitZone,
        base_dmg: f32,
        knock_dir: Vec3,
        stagger_impulse: f32,
    ) -> bool {
        if self.state == BotState::Dead || zone == HitZone::None {
            return false;
        }
        self.alerted = true;
        self.last_hit_zone = zone;

        let (mult, flinch_dur, knock_mult) = match zone {
            HitZone::Head => (2.1, 0.34, 0.45),
            HitZone::Body => (1.0, 0.18, 1.0),
            HitZone::Legs => (0.72, 0.22, 0.8),
            HitZone::None => (0.0, 0.0, 0.0),
        };

        let dmg = base_dmg * mult;
        self.hp = (self.hp - dmg).max(0.0);

        let mut extra_flinch = flinch_dur;
        if zone == HitZone::Legs && !self.crippled {
            self.leg_hp = (self.leg_hp - base_dmg).max(0.0);
            if self.leg_hp <= 0.0 {
                self.crippled = true;
                extra_flinch = 0.55;
            }
        }

        let k_xz = Vec3::new(knock_dir.x, 0.0, knock_dir.z).normalize();
        let impulse = stagger_impulse * knock_mult / self.kind.stats().scale;
        self.stagger_vel = self.stagger_vel.add(k_xz.scale(impulse));

        if self.hp <= 0.0 {
            self.state = BotState::Dead;
            self.flinch_timer = 0.0;
            self.attack_windup = 0.0;
            self.move_speed = 0.0;
            self.blast_vel = Vec3::new(k_xz.x * (impulse * 0.9 + 1.2), 0.6, k_xz.z * (impulse * 0.9 + 1.2));
        } else {
            self.state = BotState::Flinch;
            self.flinch_timer = extra_flinch;
            if zone == HitZone::Head || self.crippled {
                self.attack_windup = 0.0;
            }
        }
        true
    }

    pub fn apply_explosion(&mut self, center: Vec3, radius: f32) -> bool {
        if self.state == BotState::Dead {
            return false;
        }
        let body_center = Vec3::new(self.position.x, self.position.y + 0.9, self.position.z);
        let delta = body_center.sub(center);
        let dist = delta.length();
        if dist >= radius {
            return false;
        }

        let falloff = 1.0 - (dist / radius);
        let dmg = 260.0 * falloff;
        self.alerted = true;
        self.hp = (self.hp - dmg).max(0.0);

        let dir_xz = Vec3::new(delta.x, 0.0, delta.z).normalize();
        let impulse = 7.0 + 11.5 * falloff;

        if self.hp <= 0.0 {
            self.state = BotState::Dead;
            self.flinch_timer = 0.0;
            self.attack_windup = 0.0;
            self.move_speed = 0.0;
            self.blast_vel = Vec3::new(dir_xz.x * impulse, 4.8 + 5.2 * falloff, dir_xz.z * impulse);
            return true;
        } else {
            self.state = BotState::Flinch;
            self.flinch_timer = 0.45;
            self.stagger_vel = dir_xz.scale(impulse * 0.65);
        }
        false
    }

    pub fn has_line_of_sight(&self, player_eye: Vec3, colliders: &[Aabb]) -> bool {
        let bot_eye = Vec3::new(
            self.position.x,
            self.position.y + 1.54 * self.kind.stats().scale,
            self.position.z,
        );
        let to_player = player_eye.sub(bot_eye);
        let dist = to_player.length();
        if dist < 0.2 || dist > 26.0 {
            return false;
        }
        let dir = to_player.scale(1.0 / dist);
        for col in colliders {
            if let Some(t) = col.ray_intersect(bot_eye, dir) {
                if t > 0.05 && t < dist - 0.15 {
                    return false;
                }
            }
        }
        true
    }

    pub fn step(
        &mut self,
        player_pos: Vec3,
        player_eye: Vec3,
        colliders: &[Aabb],
        dt: f32,
    ) -> BotStepOut {
        let st = self.kind.stats();
        if self.state == BotState::Dead {
            self.death_timer = (self.death_timer + dt * 2.2).min(1.0);
            self.move_speed = 0.0;

            if self.blast_vel.length_sq() > 1e-4 || self.position.y > 0.0 {
                self.blast_vel.y -= 18.5 * dt;
                self.position = self.position.add(self.blast_vel.scale(dt));
                let max_x = ARENA_HALF_X - 0.5;
                let max_z = ARENA_HALF_Z - 0.5;
                self.position.x = self.position.x.clamp(-max_x, max_x);
                self.position.z = self.position.z.clamp(-max_z, max_z);
                if self.position.y <= 0.0 {
                    self.position.y = 0.0;
                    self.blast_vel.y = 0.0;
                    self.blast_vel.x *= 0.72;
                    self.blast_vel.z *= 0.72;
                }
            }
            return BotStepOut::default();
        }

        // Apply residual bullet/shove stagger velocity
        if self.stagger_vel.length_sq() > 1e-4 {
            let mut next = self.position.add(self.stagger_vel.scale(dt));
            for col in colliders {
                next = resolve_circle_xz(next, st.radius, 1.75 * st.scale, col);
            }
            self.position = next;
            let decay = (-9.0 * dt).exp();
            self.stagger_vel = self.stagger_vel.scale(decay);
        }

        if self.flinch_timer > 0.0 {
            self.flinch_timer = (self.flinch_timer - dt).max(0.0);
            self.move_speed = 0.0;
            if self.flinch_timer == 0.0 {
                self.state = BotState::MovingToCover;
            }
            return BotStepOut::default();
        }

        self.attack_cooldown = (self.attack_cooldown - dt).max(0.0);
        let to_player_xz = Vec3::new(player_pos.x - self.position.x, 0.0, player_pos.z - self.position.z);
        let dist_player = to_player_xz.length();

        let los = self.has_line_of_sight(player_eye, colliders);
        if los || dist_player < 9.5 {
            self.alerted = true;
        }

        let prev_pos = self.position;
        let mut dealt = 0.0;
        let mut attack_started = false;
        let mut attacked = false;

        if self.alerted {
            // Smooth turn toward victim
            if to_player_xz.length_sq() > 1e-4 {
                let target_yaw = to_player_xz.x.atan2(to_player_xz.z);
                let mut diff = (target_yaw - self.yaw) % std::f32::consts::TAU;
                if diff > std::f32::consts::PI {
                    diff -= std::f32::consts::TAU;
                } else if diff < -std::f32::consts::PI {
                    diff += std::f32::consts::TAU;
                }
                let max_turn = 6.5 * dt;
                self.yaw += diff.clamp(-max_turn, max_turn);
            }

            // Melee windup & strike
            if self.attack_windup > 0.0 {
                self.state = BotState::Peeking;
                self.attack_windup = (self.attack_windup - dt).max(0.0);
                if self.attack_windup == 0.0 && dist_player <= st.reach + 0.65 {
                    self.fired_flag = true;
                    self.attacked_flag = true;
                    self.attack_cooldown = st.cooldown;
                    dealt = st.damage;
                    attacked = true;
                }
            } else if dist_player <= st.reach && self.attack_cooldown <= 0.0 {
                self.state = BotState::Peeking;
                self.attack_windup = st.windup;
                attack_started = true;
            } else if dist_player > st.reach * 0.78 {
                self.state = BotState::MovingToCover;
                let chase_spd = st.chase_speed * if self.crippled { 0.42 } else { 1.0 };
                let dir = to_player_xz.normalize();
                let mut next = self.position.add(dir.scale(chase_spd * dt));
                for col in colliders {
                    next = resolve_circle_xz(next, st.radius, 1.75 * st.scale, col);
                }

                // Simple obstacle flank slide if blocked directly head-on
                let moved = next.sub(self.position).length();
                if moved < chase_spd * dt * 0.35 && dist_player > st.reach + 0.4 {
                    let sign = if self.id % 2 == 0 { 1.0 } else { -1.0 };
                    let side = Vec3::new(-dir.z * sign, 0.0, dir.x * sign);
                    let mut sidestep = self.position.add(side.scale(chase_spd * dt * 0.85));
                    for col in colliders {
                        sidestep = resolve_circle_xz(sidestep, st.radius, 1.75 * st.scale, col);
                    }
                    next = sidestep;
                }
                self.position = next;
            } else {
                self.state = BotState::Idle;
            }
        } else {
            // Unalerted eerie patrol around anchor
            self.state_timer += dt;
            let cycle = self.state_timer * 0.55;
            let wander_target = Vec3::new(
                self.home_position.x + cycle.sin() * 2.2,
                self.home_position.y,
                self.home_position.z + (cycle * 0.7).cos() * 2.2,
            );
            let delta = wander_target.sub(self.position);
            let d = delta.length();
            if d > 0.12 {
                self.state = BotState::MovingToCover;
                let w_spd = st.walk_speed * 0.55 * if self.crippled { 0.42 } else { 1.0 };
                let dir = delta.scale(1.0 / d);
                let mut next = self.position.add(dir.scale((w_spd * dt).min(d)));
                for col in colliders {
                    next = resolve_circle_xz(next, st.radius, 1.75 * st.scale, col);
                }
                self.position = next;
                let target_yaw = dir.x.atan2(dir.z);
                let mut diff = (target_yaw - self.yaw) % std::f32::consts::TAU;
                if diff > std::f32::consts::PI {
                    diff -= std::f32::consts::TAU;
                } else if diff < -std::f32::consts::PI {
                    diff += std::f32::consts::TAU;
                }
                self.yaw += diff.clamp(-2.8 * dt, 2.8 * dt);
            } else {
                self.state = BotState::Idle;
                let _ = self.next_rand();
            }
        }

        let max_x = ARENA_HALF_X - 0.6;
        let max_z = ARENA_HALF_Z - 0.6;
        self.position.x = self.position.x.clamp(-max_x, max_x);
        self.position.z = self.position.z.clamp(-max_z, max_z);

        self.move_speed = if dt > 1e-6 {
            self.position.sub(prev_pos).length() / dt
        } else {
            0.0
        };
        BotStepOut {
            dealt,
            attack_started,
            attacked,
        }
    }
}
