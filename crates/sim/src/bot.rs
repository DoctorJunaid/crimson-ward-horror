use crate::math::{ray_aabb, resolve_circle_xz, Aabb, Vec3, ARENA_HALF_X, ARENA_HALF_Z};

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
}

#[derive(Clone, Debug)]
pub struct Bot {
    pub id: u32,
    pub position: Vec3,
    pub home_position: Vec3,
    pub peek_offset: Vec3,
    pub blast_vel: Vec3,
    pub yaw: f32,
    pub hp: f32,
    pub state: BotState,
    pub move_speed: f32,
    pub flinch_timer: f32,
    pub death_timer: f32,
    pub state_timer: f32,
    pub fire_cooldown: f32,
    pub fired_flag: bool,
    pub alerted: bool,
    pub burst_remaining: u8,
    rng_state: u32,
}

impl Bot {
    pub fn new(id: u32, position: Vec3, peek_offset: Vec3, yaw: f32) -> Self {
        Self {
            id,
            position,
            home_position: position,
            peek_offset,
            blast_vel: Vec3::default(),
            yaw,
            hp: 100.0,
            state: BotState::Idle,
            move_speed: 0.0,
            flinch_timer: 0.0,
            death_timer: 0.0,
            state_timer: (id as f32) * 0.73,
            fire_cooldown: 0.75 + (id as f32) * 0.14,
            fired_flag: false,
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
        let min = Vec3::new(self.position.x - 0.15, self.position.y + 1.44, self.position.z - 0.15);
        let max = Vec3::new(self.position.x + 0.15, self.position.y + 1.78, self.position.z + 0.15);
        (min, max)
    }

    pub fn body_aabb(&self) -> (Vec3, Vec3) {
        let min = Vec3::new(self.position.x - 0.30, self.position.y + 0.0, self.position.z - 0.25);
        let max = Vec3::new(self.position.x + 0.30, self.position.y + 1.44, self.position.z + 0.25);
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

        match (head_hit, body_hit) {
            (Some((hz, ht)), Some((bz, bt))) => {
                if ht <= bt + 0.05 {
                    Some((hz, ht))
                } else {
                    Some((bz, bt))
                }
            }
            (Some(h), None) => Some(h),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }
    }

    pub fn apply_damage(&mut self, zone: HitZone) -> bool {
        if self.state == BotState::Dead || zone == HitZone::None {
            return false;
        }
        self.alerted = true;
        let dmg = match zone {
            HitZone::Head => 100.0,
            HitZone::Body => 40.0,
            HitZone::None => 0.0,
        };
        self.hp = (self.hp - dmg).max(0.0);
        if self.hp <= 0.0 {
            self.state = BotState::Dead;
            self.flinch_timer = 0.0;
            self.move_speed = 0.0;
        } else {
            self.state = BotState::Flinch;
            self.flinch_timer = 0.26;
        }
        true
    }

    /// Applies radial explosion blast damage & ragdoll launch impulse. Returns true if bot died on this hit.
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
        let dmg = 220.0 * falloff;
        self.alerted = true;
        self.hp = (self.hp - dmg).max(0.0);

        let dir_xz = Vec3::new(delta.x, 0.0, delta.z).normalize();
        let impulse = 7.0 + 11.5 * falloff;

        if self.hp <= 0.0 {
            self.state = BotState::Dead;
            self.flinch_timer = 0.0;
            self.move_speed = 0.0;
            self.blast_vel = Vec3::new(dir_xz.x * impulse, 4.8 + 5.2 * falloff, dir_xz.z * impulse);
            return true;
        } else {
            self.state = BotState::Flinch;
            self.flinch_timer = 0.35;
        }
        false
    }

    pub fn has_line_of_sight(&self, player_eye: Vec3, colliders: &[Aabb]) -> bool {
        let bot_eye = Vec3::new(self.position.x, self.position.y + 1.54, self.position.z);
        let to_player = player_eye.sub(bot_eye);
        let dist = to_player.length();
        if dist < 0.2 || dist > 54.0 {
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
    ) -> f32 {
        if self.state == BotState::Dead {
            self.death_timer = (self.death_timer + dt * 2.5).min(1.0);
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
            return 0.0;
        }

        if self.flinch_timer > 0.0 {
            self.flinch_timer = (self.flinch_timer - dt).max(0.0);
            self.move_speed = 0.0;
            if self.flinch_timer == 0.0 {
                self.state = BotState::MovingToCover;
            }
            return 0.0;
        }

        let los = self.has_line_of_sight(player_eye, colliders);
        if los {
            self.alerted = true;
        }

        self.state_timer += dt;
        let cycle = self.state_timer % 4.6;
        let target = if cycle < 2.7 {
            self.state = BotState::Peeking;
            self.home_position.add(self.peek_offset)
        } else {
            self.state = BotState::MovingToCover;
            self.home_position
        };

        let delta = target.sub(self.position);
        let dist = delta.length();
        let prev_pos = self.position;
        if dist > 0.03 {
            let max_step = (if self.alerted { 2.35 } else { 1.75 }) * dt;
            let step_len = max_step.min(dist);
            let mut next = self.position.add(delta.scale(step_len / dist));
            for col in colliders {
                next = resolve_circle_xz(next, 0.34, 1.75, col);
            }
            self.position = next;
        }
        self.move_speed = if dt > 1e-6 {
            self.position.sub(prev_pos).length() / dt
        } else {
            0.0
        };

        let to_player = player_pos.sub(self.position);
        if to_player.length_sq() > 1e-4 && (los || self.alerted) {
            let target_yaw = to_player.x.atan2(to_player.z);
            let mut diff = (target_yaw - self.yaw) % std::f32::consts::TAU;
            if diff > std::f32::consts::PI {
                diff -= std::f32::consts::TAU;
            } else if diff < -std::f32::consts::PI {
                diff += std::f32::consts::TAU;
            }
            let max_turn = 7.5 * dt;
            self.yaw += diff.clamp(-max_turn, max_turn);
        }

        let mut dealt = 0.0;
        self.fire_cooldown = (self.fire_cooldown - dt).max(0.0);
        if los && self.alerted && self.fire_cooldown <= 0.0 {
            self.fired_flag = true;
            if self.burst_remaining == 0 {
                self.burst_remaining = 2;
            }
            self.burst_remaining -= 1;
            self.fire_cooldown = if self.burst_remaining > 0 { 0.16 } else { 1.15 };

            let range = to_player.length().max(1.0);
            let hit_chance = (0.48 - range * 0.022).clamp(0.12, 0.42);
            if self.next_rand() < hit_chance {
                dealt = 9.0;
            }
        }
        dealt
    }
}
