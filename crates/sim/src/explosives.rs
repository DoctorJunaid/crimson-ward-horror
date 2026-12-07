use crate::math::{ray_aabb, Aabb, Vec3, ARENA_HALF_X, ARENA_HALF_Z};

pub const BARREL_EXPLOSION_RADIUS: f32 = 6.2;
pub const GRENADE_EXPLOSION_RADIUS: f32 = 6.8;
pub const GRENADE_FUSE_SECONDS: f32 = 2.25;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum BarrelState {
    Intact = 0,
    Cooking = 1,
    Detonated = 2,
}

#[derive(Clone, Debug)]
pub struct ExplosiveBarrel {
    pub id: u32,
    pub home_pos: Vec3,
    pub pos: Vec3,
    pub vel: Vec3,
    pub rot: Vec3,
    pub ang_vel: Vec3,
    pub hp: f32,
    pub state: BarrelState,
    pub cook_timer: f32,
}

impl ExplosiveBarrel {
    pub fn new(id: u32, pos: Vec3) -> Self {
        Self {
            id,
            home_pos: pos,
            pos,
            vel: Vec3::default(),
            rot: Vec3::default(),
            ang_vel: Vec3::default(),
            hp: 45.0,
            state: BarrelState::Intact,
            cook_timer: 0.0,
        }
    }

    pub fn aabb(&self) -> (Vec3, Vec3) {
        (
            Vec3::new(self.pos.x - 0.34, self.pos.y, self.pos.z - 0.34),
            Vec3::new(self.pos.x + 0.34, self.pos.y + 0.96, self.pos.z + 0.34),
        )
    }

    pub fn raycast(&self, origin: Vec3, dir: Vec3) -> Option<f32> {
        if self.state == BarrelState::Detonated {
            return None;
        }
        let (min, max) = self.aabb();
        ray_aabb(origin, dir, min, max)
    }

    pub fn apply_damage(&mut self, dmg: f32) -> bool {
        if self.state != BarrelState::Intact {
            return false;
        }
        self.hp = (self.hp - dmg).max(0.0);
        if self.hp <= 0.0 {
            self.state = BarrelState::Cooking;
            self.cook_timer = 0.04;
            return true;
        }
        false
    }

    pub fn trigger_chain(&mut self, delay: f32) {
        if self.state == BarrelState::Intact {
            self.state = BarrelState::Cooking;
            self.cook_timer = delay;
        }
    }

    /// Returns `Some(blast_center)` when this barrel detonates on this tick.
    pub fn step(&mut self, dt: f32) -> Option<Vec3> {
        match self.state {
            BarrelState::Intact => None,
            BarrelState::Cooking => {
                self.cook_timer -= dt;
                if self.cook_timer <= 0.0 {
                    self.state = BarrelState::Detonated;
                    let blast_center = Vec3::new(self.pos.x, self.pos.y + 0.48, self.pos.z);
                    self.pos.y = 0.36;
                    let seed = (self.id as f32 + 1.0) * 1.73;
                    self.vel = Vec3::new(seed.sin() * 4.2, 8.8 + (seed * 1.9).cos().abs() * 3.0, seed.cos() * 4.2);
                    self.ang_vel = Vec3::new(6.5 * seed.cos(), 3.8, -7.2 * seed.sin());
                    return Some(blast_center);
                }
                None
            }
            BarrelState::Detonated => {
                // Rigid-body flying burnt barrel debris with floor & wall bounces
                self.vel.y -= 18.5 * dt;
                self.pos = self.pos.add(self.vel.scale(dt));
                self.rot = self.rot.add(self.ang_vel.scale(dt));

                if self.pos.y < 0.34 && self.vel.y <= 0.0 {
                    self.pos.y = 0.34;
                    if self.vel.y < -0.6 {
                        self.vel.y = -self.vel.y * 0.36;
                    } else {
                        self.vel.y = 0.0;
                    }
                    self.vel.x *= 0.84;
                    self.vel.z *= 0.84;
                    self.ang_vel = self.ang_vel.scale(0.80);
                }

                let max_x = ARENA_HALF_X - 0.5;
                let max_z = ARENA_HALF_Z - 0.5;
                if self.pos.x < -max_x || self.pos.x > max_x {
                    self.pos.x = self.pos.x.clamp(-max_x, max_x);
                    self.vel.x = -self.vel.x * 0.5;
                }
                if self.pos.z < -max_z || self.pos.z > max_z {
                    self.pos.z = self.pos.z.clamp(-max_z, max_z);
                    self.vel.z = -self.vel.z * 0.5;
                }
                None
            }
        }
    }
}

#[derive(Clone, Debug)]
pub struct FragGrenade {
    pub pos: Vec3,
    pub vel: Vec3,
    pub rot: Vec3,
    pub ang_vel: Vec3,
    pub fuse: f32,
    pub active: bool,
    pub bounced_flag: bool,
    pub is_cluster_child: bool,
    pub is_remote: bool,
}

impl FragGrenade {
    pub fn spawn(origin: Vec3, dir: Vec3, player_vel: Vec3) -> Self {
        let throw_vel = dir.scale(13.8).add(Vec3::new(0.0, 2.6, 0.0)).add(player_vel.scale(0.35));
        Self {
            pos: origin.add(dir.scale(0.45)),
            vel: throw_vel,
            rot: Vec3::default(),
            ang_vel: Vec3::new(11.0, 7.0, -8.5),
            fuse: GRENADE_FUSE_SECONDS,
            active: true,
            bounced_flag: false,
            is_cluster_child: false,
            is_remote: false,
        }
    }

    pub fn spawn_cluster_child(origin: Vec3, vel: Vec3) -> Self {
        Self {
            pos: origin,
            vel,
            rot: Vec3::default(),
            ang_vel: Vec3::new(14.0, -9.0, 12.0),
            fuse: 0.42,
            active: true,
            bounced_flag: false,
            is_cluster_child: true,
            is_remote: false,
        }
    }

    pub fn spawn_remote(origin: Vec3, vel: Vec3) -> Self {
        Self {
            pos: origin,
            vel,
            rot: Vec3::default(),
            ang_vel: Vec3::new(11.0, 7.0, -8.5),
            fuse: GRENADE_FUSE_SECONDS,
            active: true,
            bounced_flag: false,
            is_cluster_child: false,
            is_remote: true,
        }
    }

    /// Advances grenade physics. Returns `Some(blast_center)` on detonation.
    pub fn step(&mut self, colliders: &[Aabb], dt: f32) -> Option<Vec3> {
        if !self.active {
            return None;
        }

        self.fuse -= dt;
        self.vel.y -= 17.5 * dt;

        let prev = self.pos;
        let next = prev.add(self.vel.scale(dt));

        // Floor bounce
        let mut p = next;
        if p.y < 0.08 {
            p.y = 0.08;
            if self.vel.y < -0.9 {
                self.vel.y = -self.vel.y * 0.42;
                self.bounced_flag = true;
            } else {
                self.vel.y = 0.0;
            }
            self.vel.x *= 0.78;
            self.vel.z *= 0.78;
            self.ang_vel = self.ang_vel.scale(0.75);
        }

        // Warehouse outer walls
        let wall_x = ARENA_HALF_X - 0.3;
        let wall_z = ARENA_HALF_Z - 0.3;
        if p.x < -wall_x || p.x > wall_x {
            p.x = p.x.clamp(-wall_x, wall_x);
            self.vel.x = -self.vel.x * 0.55;
            self.bounced_flag = true;
        }
        if p.z < -wall_z || p.z > wall_z {
            p.z = p.z.clamp(-wall_z, wall_z);
            self.vel.z = -self.vel.z * 0.55;
            self.bounced_flag = true;
        }

        // Bounce off interior walls & cover AABBs
        let r = 0.08;
        for col in colliders {
            if p.x + r > col.min.x
                && p.x - r < col.max.x
                && p.y + r > col.min.y
                && p.y - r < col.max.y
                && p.z + r > col.min.z
                && p.z - r < col.max.z
            {
                let dx_min = (p.x - col.min.x).abs();
                let dx_max = (col.max.x - p.x).abs();
                let dy_max = (col.max.y - p.y).abs();
                let dz_min = (p.z - col.min.z).abs();
                let dz_max = (col.max.z - p.z).abs();
                let m = dx_min.min(dx_max).min(dy_max).min(dz_min).min(dz_max);

                if (m - dy_max).abs() < 1e-4 {
                    p.y = col.max.y + r;
                    self.vel.y = -self.vel.y * 0.42;
                } else if (m - dx_min).abs() < 1e-4 {
                    p.x = col.min.x - r;
                    self.vel.x = -self.vel.x * 0.52;
                } else if (m - dx_max).abs() < 1e-4 {
                    p.x = col.max.x + r;
                    self.vel.x = -self.vel.x * 0.52;
                } else if (m - dz_min).abs() < 1e-4 {
                    p.z = col.min.z - r;
                    self.vel.z = -self.vel.z * 0.52;
                } else {
                    p.z = col.max.z + r;
                    self.vel.z = -self.vel.z * 0.52;
                }
                self.bounced_flag = true;
            }
        }

        self.pos = p;
        self.rot = self.rot.add(self.ang_vel.scale(dt));

        if self.fuse <= 0.0 {
            self.active = false;
            return Some(self.pos);
        }
        None
    }
}

#[derive(Copy, Clone, Debug)]
pub struct ExplosionEvent {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub radius: f32,
    pub is_micro: bool,
}
