use crate::math::{resolve_circle_xz, Aabb, Vec3, ARENA_HALF_X, ARENA_HALF_Z, PLAYER_SPAWN_Z};

pub const FIXED_DT: f32 = 1.0 / 128.0;

pub const WALK_SPEED: f32 = 3.25;
pub const TAC_SPRINT_SPEED: f32 = 5.45;
pub const CROUCH_SPEED: f32 = 1.85;
pub const ADS_SPEED: f32 = 2.05;

pub const SLIDE_DURATION: f32 = 0.56;
pub const SLIDE_COOLDOWN: f32 = 0.95;
pub const SLIDE_INITIAL_SPEED: f32 = 8.2;
pub const SLIDE_EYE_HEIGHT: f32 = 0.86;
pub const VAULT_DURATION: f32 = 0.34;

pub const GROUND_ACCEL: f32 = 28.0;
pub const GROUND_FRICTION: f32 = 10.5;
pub const COUNTER_STRAFE_BRAKE: f32 = 24.0;

pub const GRAVITY: f32 = -19.5;
pub const JUMP_VEL: f32 = 5.35;

pub const STAND_EYE_HEIGHT: f32 = 1.66;
pub const CROUCH_EYE_HEIGHT: f32 = 1.06;
pub const PLAYER_RADIUS: f32 = 0.36;
pub const PLAYER_HEIGHT: f32 = 1.78;
pub const MAX_LEAN_OFFSET: f32 = 0.34;

#[derive(Copy, Clone, Debug, Default)]
pub struct MoveInput {
    pub forward: f32,
    pub strafe: f32,
    pub sprint: bool,
    pub crouch: bool,
    pub jump: bool,
    pub ads: bool,
    pub lean: f32,
    pub yaw: f32,
}

#[derive(Clone, Debug)]
pub struct PlayerMovement {
    pub position: Vec3,
    pub velocity: Vec3,
    pub vel_y: f32,
    pub grounded: bool,
    pub eye_height: f32,
    pub walk_phase: f32,
    pub breath_phase: f32,
    pub ads_blend: f32,
    pub tac_sprint_blend: f32,
    pub lean_amount: f32,
    pub lean_world_offset: Vec3,
    pub landing_impulse: f32,
    pub landing_vel: f32,
    pub landed_mag: f32,
    pub step_offset_y: f32,
    pub footstep_triggered: bool,
    pub slide_timer: f32,
    pub slide_cooldown: f32,
    pub slide_dir: Vec3,
    pub slide_triggered: bool,
    pub vault_timer: f32,
    pub vault_start: Vec3,
    pub vault_end: Vec3,
    pub vault_triggered: bool,
    pub tag_slow_timer: f32,
    pub knockback_vel: Vec3,
    pub bounds_min: Vec3,
    pub bounds_max: Vec3,
}

impl Default for PlayerMovement {
    fn default() -> Self {
        Self {
            position: Vec3::new(0.0, 0.0, PLAYER_SPAWN_Z),
            velocity: Vec3::default(),
            vel_y: 0.0,
            grounded: true,
            eye_height: STAND_EYE_HEIGHT,
            walk_phase: 0.0,
            breath_phase: 0.0,
            ads_blend: 0.0,
            tac_sprint_blend: 0.0,
            lean_amount: 0.0,
            lean_world_offset: Vec3::default(),
            landing_impulse: 0.0,
            landing_vel: 0.0,
            landed_mag: 0.0,
            step_offset_y: 0.0,
            footstep_triggered: false,
            slide_timer: 0.0,
            slide_cooldown: 0.0,
            slide_dir: Vec3::new(0.0, 0.0, -1.0),
            slide_triggered: false,
            vault_timer: 0.0,
            vault_start: Vec3::default(),
            vault_end: Vec3::default(),
            vault_triggered: false,
            tag_slow_timer: 0.0,
            knockback_vel: Vec3::default(),
            bounds_min: Vec3::new(-(ARENA_HALF_X - 0.5), 0.0, -(ARENA_HALF_Z - 0.5)),
            bounds_max: Vec3::new(ARENA_HALF_X - 0.5, 5.2, ARENA_HALF_Z - 0.5),
        }
    }
}

impl PlayerMovement {
    pub fn reset(&mut self) {
        self.position = Vec3::new(0.0, 0.0, PLAYER_SPAWN_Z);
        self.velocity = Vec3::default();
        self.vel_y = 0.0;
        self.grounded = true;
        self.eye_height = STAND_EYE_HEIGHT;
        self.walk_phase = 0.0;
        self.breath_phase = 0.0;
        self.ads_blend = 0.0;
        self.tac_sprint_blend = 0.0;
        self.lean_amount = 0.0;
        self.lean_world_offset = Vec3::default();
        self.landing_impulse = 0.0;
        self.landing_vel = 0.0;
        self.landed_mag = 0.0;
        self.step_offset_y = 0.0;
        self.footstep_triggered = false;
        self.slide_timer = 0.0;
        self.slide_cooldown = 0.0;
        self.slide_dir = Vec3::new(0.0, 0.0, -1.0);
        self.slide_triggered = false;
        self.vault_timer = 0.0;
        self.vault_start = Vec3::default();
        self.vault_end = Vec3::default();
        self.vault_triggered = false;
        self.tag_slow_timer = 0.0;
        self.knockback_vel = Vec3::default();
    }

    pub fn teleport(&mut self, pos: Vec3) {
        self.position = pos.clamp(self.bounds_min, self.bounds_max);
        self.velocity = Vec3::default();
        self.vel_y = 0.0;
        self.grounded = true;
        self.landing_impulse = 0.0;
        self.landing_vel = 0.0;
        self.landed_mag = 0.0;
        self.step_offset_y = 0.0;
        self.slide_timer = 0.0;
        self.slide_cooldown = 0.0;
        self.vault_timer = 0.0;
        self.vault_triggered = false;
        self.tag_slow_timer = 0.0;
        self.knockback_vel = Vec3::default();
    }

    #[inline]
    pub fn slide_blend(&self) -> f32 {
        (self.slide_timer / SLIDE_DURATION).clamp(0.0, 1.0)
    }

    #[inline]
    pub fn vault_blend(&self) -> f32 {
        if self.vault_timer <= 0.0 {
            0.0
        } else {
            let u = 1.0 - (self.vault_timer / VAULT_DURATION).clamp(0.0, 1.0);
            (u * core::f32::consts::PI).sin()
        }
    }

    fn try_start_vault(&mut self, forward_dir: Vec3, colliders: &[Aabb]) -> bool {
        for look_d in [0.52_f32, 0.88_f32, 1.15_f32] {
            let probe = Vec3::new(
                self.position.x + forward_dir.x * look_d,
                self.position.y,
                self.position.z + forward_dir.z * look_d,
            );
            for col in colliders {
                if probe.x >= col.min.x - 0.15
                    && probe.x <= col.max.x + 0.15
                    && probe.z >= col.min.z - 0.15
                    && probe.z <= col.max.z + 0.15
                    && col.max.y >= 0.55
                    && col.max.y <= 1.48
                    && col.min.y <= 0.35
                {
                    let top_y = col.max.y + 0.04;
                    let end = Vec3::new(
                        self.position.x + forward_dir.x * (look_d + 0.45),
                        top_y,
                        self.position.z + forward_dir.z * (look_d + 0.45),
                    )
                    .clamp(self.bounds_min, self.bounds_max);
                    // Ensure headroom above destination
                    let mut blocked_above = false;
                    for c2 in colliders {
                        if end.x >= c2.min.x - 0.25
                            && end.x <= c2.max.x + 0.25
                            && end.z >= c2.min.z - 0.25
                            && end.z <= c2.max.z + 0.25
                            && c2.min.y < top_y + 1.55
                            && c2.max.y > top_y + 0.12
                        {
                            blocked_above = true;
                            break;
                        }
                    }
                    if !blocked_above {
                        self.vault_start = self.position;
                        self.vault_end = end;
                        self.vault_timer = VAULT_DURATION;
                        self.vault_triggered = true;
                        self.vel_y = 0.0;
                        self.grounded = false;
                        return true;
                    }
                }
            }
        }
        false
    }

    pub fn apply_hit_resistance(&mut self, kx: f32, ky: f32, kz: f32, slow_dur: f32) {
        self.tag_slow_timer = self.tag_slow_timer.max(slow_dur);
        self.knockback_vel = self.knockback_vel.add(Vec3::new(kx, 0.0, kz));
        if self.grounded && ky > 0.2 {
            self.vel_y = self.vel_y.max(ky);
            self.grounded = false;
        }
    }

    pub fn step(&mut self, input: MoveInput, colliders: &[Aabb], dt: f32, speed_mult: f32) {
        if self.slide_cooldown > 0.0 {
            self.slide_cooldown = (self.slide_cooldown - dt).max(0.0);
        }
        if self.tag_slow_timer > 0.0 {
            self.tag_slow_timer = (self.tag_slow_timer - dt).max(0.0);
        }

        let horiz_vel = Vec3::new(self.velocity.x, 0.0, self.velocity.z);
        let speed = horiz_vel.length();

        // Trigger tactical sprint-slide on Shift + C when grounded & moving fast
        if self.grounded
            && input.crouch
            && self.slide_timer <= 0.0
            && self.slide_cooldown <= 0.0
            && speed > 4.2
        {
            self.slide_timer = SLIDE_DURATION;
            self.slide_cooldown = SLIDE_COOLDOWN;
            self.slide_dir = horiz_vel.scale(1.0 / speed);
            self.slide_triggered = true;
        }

        if self.slide_timer > 0.0 {
            self.slide_timer = (self.slide_timer - dt).max(0.0);
            if input.jump && self.grounded {
                self.slide_timer = 0.0;
                self.vel_y = JUMP_VEL;
                self.grounded = false;
            }
        }

        let is_sliding = self.slide_timer > 0.0;
        let target_eye = if is_sliding {
            SLIDE_EYE_HEIGHT
        } else if input.crouch {
            CROUCH_EYE_HEIGHT
        } else {
            STAND_EYE_HEIGHT
        };
        let eye_lerp = (14.5 * dt).min(1.0);
        self.eye_height += (target_eye - self.eye_height) * eye_lerp;

        // Smooth ADS & tactical sprint blends
        let ads_target = if input.ads && !input.sprint && !is_sliding {
            1.0
        } else {
            0.0
        };
        self.ads_blend += (ads_target - self.ads_blend) * (14.0 * dt).min(1.0);

        let is_sprinting =
            input.sprint && !input.ads && !input.crouch && !is_sliding && input.forward > 0.15;
        let sprint_target = if is_sprinting { 1.0 } else { 0.0 };
        self.tac_sprint_blend += (sprint_target - self.tac_sprint_blend) * (10.0 * dt).min(1.0);

        // Smooth Q/E lean clamped against colliders
        let lean_target = input.lean.clamp(-1.0, 1.0);
        self.lean_amount += (lean_target - self.lean_amount) * (12.0 * dt).min(1.0);

        // Forward / right in Three.js camera convention: yaw=0 faces -Z.
        let sin_y = input.yaw.sin();
        let cos_y = input.yaw.cos();
        let forward_dir = Vec3::new(-sin_y, 0.0, -cos_y);
        let right_dir = Vec3::new(cos_y, 0.0, -sin_y);

        // Cover Vault / Mantle arc handling
        if self.vault_timer > 0.0 {
            self.vault_timer = (self.vault_timer - dt).max(0.0);
            let u = 1.0 - (self.vault_timer / VAULT_DURATION).clamp(0.0, 1.0);
            let ease = u * (2.0 - u);
            let arc = (u * core::f32::consts::PI).sin() * 0.24;
            self.position = Vec3::new(
                self.vault_start.x + (self.vault_end.x - self.vault_start.x) * ease,
                self.vault_start.y + (self.vault_end.y - self.vault_start.y) * ease + arc,
                self.vault_start.z + (self.vault_end.z - self.vault_start.z) * ease,
            )
            .clamp(self.bounds_min, self.bounds_max);
            self.velocity = forward_dir.scale(3.6);
            self.lean_world_offset = Vec3::default();
            if self.vault_timer <= 0.0 {
                self.position = self.vault_end;
                self.landing_impulse = 0.045;
            }
            return;
        }

        let desired_lean = right_dir.scale(self.lean_amount * MAX_LEAN_OFFSET);
        let mut lean_pos = self.position.add(desired_lean);
        for col in colliders {
            lean_pos = resolve_circle_xz(lean_pos, 0.24, PLAYER_HEIGHT, col);
        }
        lean_pos = lean_pos.clamp(self.bounds_min, self.bounds_max);
        self.lean_world_offset = Vec3::new(
            lean_pos.x - self.position.x,
            0.0,
            lean_pos.z - self.position.z,
        );

        let wish_raw = forward_dir
            .scale(input.forward)
            .add(right_dir.scale(input.strafe));
        let wish_len = wish_raw.length();
        let wish_dir = if wish_len > 1e-4 {
            wish_raw.scale(1.0 / wish_len)
        } else {
            Vec3::default()
        };

        let tag_slow_mult = if self.tag_slow_timer > 0.0 { 0.76 } else { 1.0 };
        let mut vel = horiz_vel;

        if is_sliding {
            let slide_u = (self.slide_timer / SLIDE_DURATION).clamp(0.0, 1.0);
            let slide_spd = (CROUCH_SPEED + (SLIDE_INITIAL_SPEED - CROUCH_SPEED) * slide_u)
                * speed_mult
                * tag_slow_mult;
            vel = self.slide_dir.scale(slide_spd);
        } else {
            let base_speed = if input.crouch {
                CROUCH_SPEED
            } else if self.ads_blend > 0.35 {
                ADS_SPEED
            } else if is_sprinting {
                TAC_SPRINT_SPEED
            } else {
                WALK_SPEED
            };
            let max_speed = base_speed * speed_mult * tag_slow_mult;

            if wish_len > 1e-4 && speed > 0.1 {
                let alignment = horiz_vel.scale(1.0 / speed).dot(wish_dir);
                if alignment < -0.25 {
                    let drop = COUNTER_STRAFE_BRAKE * speed * dt;
                    let new_speed = (speed - drop).max(0.0);
                    vel = horiz_vel.scale(new_speed / speed);
                }
            }

            if wish_len < 1e-4 {
                let drop = speed * GROUND_FRICTION * dt;
                let new_speed = (speed - drop).max(0.0);
                vel = if speed > 1e-5 {
                    vel.scale(new_speed / speed)
                } else {
                    Vec3::default()
                };
            } else {
                let target_vel = wish_dir.scale(max_speed);
                let delta = target_vel.sub(vel);
                let accel_step = (GROUND_ACCEL * dt).min(1.0);
                vel = vel.add(delta.scale(accel_step));
            }
        }

        // Jump, Cover Vault & vertical gravity
        if input.jump && self.grounded && !input.crouch && !is_sliding {
            if !(input.forward > 0.25 && self.try_start_vault(forward_dir, colliders)) {
                self.vel_y = JUMP_VEL;
                self.grounded = false;
            }
        }
        self.vel_y += GRAVITY * dt;

        let disp_vel = Vec3::new(
            vel.x + self.knockback_vel.x,
            self.vel_y,
            vel.z + self.knockback_vel.z,
        );
        self.knockback_vel = self.knockback_vel.scale((-8.5 * dt).exp());

        let prev_pos = self.position;
        let mut next_pos = prev_pos
            .add(disp_vel.scale(dt))
            .clamp(self.bounds_min, self.bounds_max);

        self.landed_mag = 0.0;
        if next_pos.y <= 0.0 {
            if !self.grounded && self.vel_y < -2.2 {
                self.landing_vel += (-self.vel_y * 0.24).min(1.65);
                self.landed_mag = ((-self.vel_y - 2.2) / 9.0).clamp(0.15, 1.0);
                self.footstep_triggered = true;
            }
            next_pos.y = 0.0;
            self.vel_y = 0.0;
            self.grounded = true;
        } else {
            // Stand on top of vaulted or stepped cover until walking off its edges
            let mut stood_on_cover = false;
            for col in colliders {
                if next_pos.x >= col.min.x - 0.12
                    && next_pos.x <= col.max.x + 0.12
                    && next_pos.z >= col.min.z - 0.12
                    && next_pos.z <= col.max.z + 0.12
                    && col.max.y <= 1.55
                    && prev_pos.y >= col.max.y - 0.08
                    && next_pos.y <= col.max.y + 0.04
                    && self.vel_y <= 0.0
                {
                    next_pos.y = col.max.y + 0.005;
                    self.vel_y = 0.0;
                    self.grounded = true;
                    stood_on_cover = true;
                    break;
                }
            }
            if !stood_on_cover && next_pos.y > 0.02 {
                self.grounded = false;
            }
        }

        // Step-up curb/rubble solver (<= 0.32m height delta with clear headroom)
        if self.grounded || self.vel_y <= 0.5 {
            for col in colliders {
                let dh = col.max.y - next_pos.y;
                if dh > 0.01 && dh <= 0.32 && next_pos.y >= col.min.y - 0.1 {
                    let cx = next_pos.x.clamp(col.min.x, col.max.x);
                    let cz = next_pos.z.clamp(col.min.z, col.max.z);
                    let dx = next_pos.x - cx;
                    let dz = next_pos.z - cz;
                    if dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS {
                        let top_y = col.max.y + 0.005;
                        let mut headroom_blocked = false;
                        for c2 in colliders {
                            if next_pos.x >= c2.min.x - 0.25
                                && next_pos.x <= c2.max.x + 0.25
                                && next_pos.z >= c2.min.z - 0.25
                                && next_pos.z <= c2.max.z + 0.25
                                && c2.min.y < top_y + 1.65
                                && c2.max.y > top_y + 0.06
                            {
                                headroom_blocked = true;
                                break;
                            }
                        }
                        if !headroom_blocked {
                            self.step_offset_y =
                                (self.step_offset_y - (top_y - next_pos.y)).clamp(-0.34, 0.0);
                            next_pos.y = top_y;
                            self.vel_y = 0.0;
                            self.grounded = true;
                        }
                    }
                }
            }
        }

        for _ in 0..2 {
            for col in colliders {
                next_pos = resolve_circle_xz(next_pos, PLAYER_RADIUS, PLAYER_HEIGHT, col);
            }
            next_pos = next_pos.clamp(self.bounds_min, self.bounds_max);
        }

        self.position = next_pos;
        if dt > 1e-6 {
            let actual = next_pos.sub(prev_pos).scale(1.0 / dt);
            self.velocity = Vec3::new(actual.x, 0.0, actual.z);
        } else {
            self.velocity = Vec3::new(vel.x, 0.0, vel.z);
        }

        // 2nd-order critically damped landing compression spring (omega=18, zeta=0.82)
        let omega = 18.0_f32;
        let zeta = 0.82_f32;
        let spring_acc =
            -omega * omega * self.landing_impulse - 2.0 * zeta * omega * self.landing_vel;
        self.landing_vel += spring_acc * dt;
        self.landing_impulse = (self.landing_impulse + self.landing_vel * dt).clamp(-0.04, 0.14);
        self.step_offset_y *= (-18.0 * dt).exp();

        let horiz_speed = self.velocity.length();
        if self.grounded && !is_sliding && horiz_speed > 0.45 {
            let prev_step = (self.walk_phase / core::f32::consts::PI).floor();
            self.walk_phase += horiz_speed * 2.1 * dt;
            let next_step = (self.walk_phase / core::f32::consts::PI).floor();
            if next_step > prev_step {
                self.footstep_triggered = true;
            }
        }
        self.breath_phase += 1.65 * dt;
    }

    pub fn stride_pitch_nod(&self) -> f32 {
        let speed_ratio = (self.velocity.length() / WALK_SPEED).min(1.4);
        -0.0075
            * (self.walk_phase * 2.0).cos()
            * speed_ratio
            * (1.0 - self.ads_blend * 0.72)
            * (1.0 - self.slide_blend())
    }

    pub fn eye_position(&self) -> Vec3 {
        let speed_ratio = (self.velocity.length() / WALK_SPEED).min(1.4);
        let bob_amp = 0.022 * (1.0 - self.ads_blend * 0.65) * (1.0 - self.slide_blend());
        let bob_y = -(0.65 * (self.walk_phase * 2.0).sin()
            + 0.35 * (self.walk_phase * 4.0 - 0.8).sin())
            * bob_amp
            * speed_ratio;
        let breath_y = self.breath_phase.sin() * 0.0038 * (1.0 - self.ads_blend * 0.5);
        Vec3::new(
            self.position.x + self.lean_world_offset.x,
            self.position.y + self.eye_height + self.step_offset_y + bob_y + breath_y
                - self.landing_impulse,
            self.position.z + self.lean_world_offset.z,
        )
    }
}
