use crate::math::{ray_aabb, Aabb, Vec3, ARENA_HALF_X, ARENA_HALF_Z};

#[derive(Clone, Debug)]
pub struct PhysicsProp {
    pub id: u32,
    pub home_pos: Vec3,
    pub pos: Vec3,
    pub vel: Vec3,
    pub rot: Vec3,
    pub ang_vel: Vec3,
    pub half_extents: Vec3,
    pub mass: f32,
    pub asleep: bool,
}

impl PhysicsProp {
    pub fn new(id: u32, pos: Vec3, half_extents: Vec3, mass: f32) -> Self {
        let clamped_y = pos.y.max(half_extents.y);
        let p = Vec3::new(pos.x, clamped_y, pos.z);
        Self {
            id,
            home_pos: p,
            pos: p,
            vel: Vec3::default(),
            rot: Vec3::default(),
            ang_vel: Vec3::default(),
            half_extents,
            mass: mass.max(0.5),
            asleep: true,
        }
    }

    pub fn aabb(&self) -> (Vec3, Vec3) {
        (
            Vec3::new(
                self.pos.x - self.half_extents.x,
                self.pos.y - self.half_extents.y,
                self.pos.z - self.half_extents.z,
            ),
            Vec3::new(
                self.pos.x + self.half_extents.x,
                self.pos.y + self.half_extents.y,
                self.pos.z + self.half_extents.z,
            ),
        )
    }

    pub fn raycast(&self, origin: Vec3, dir: Vec3) -> Option<f32> {
        let (min, max) = self.aabb();
        ray_aabb(origin, dir, min, max)
    }

    pub fn apply_bullet_impulse(&mut self, dir: Vec3, hit_pt: Vec3) {
        self.asleep = false;
        let inv_m = (1.0 / self.mass).min(0.65);
        self.vel = self.vel.add(Vec3::new(
            dir.x * 7.5 * inv_m,
            (dir.y * 4.5 + 2.2) * inv_m,
            dir.z * 7.5 * inv_m,
        ));
        let lever = hit_pt.sub(self.pos);
        self.ang_vel = self.ang_vel.add(Vec3::new(
            (lever.y * dir.z - lever.z * dir.y) * 9.0 * inv_m,
            (lever.z * dir.x - lever.x * dir.z) * 11.0 * inv_m,
            (lever.x * dir.y - lever.y * dir.x) * 9.0 * inv_m,
        ));
    }

    pub fn apply_explosion_impulse(&mut self, center: Vec3, radius: f32, strength: f32) {
        let delta = self.pos.sub(center);
        let dist = delta.length();
        if dist >= radius {
            return;
        }
        self.asleep = false;
        let falloff = 1.0 - (dist / radius);
        let inv_m = (1.0 / self.mass).clamp(0.18, 0.7);
        let dir_xz = Vec3::new(delta.x, 0.0, delta.z).normalize();
        let seed = (self.id as f32 + 1.0) * 1.91;
        let horiz = strength * falloff * inv_m;
        let lift = (strength * 0.65 + 4.5) * falloff * inv_m;

        self.vel = self.vel.add(Vec3::new(
            dir_xz.x * horiz + seed.sin() * 0.9,
            lift,
            dir_xz.z * horiz + seed.cos() * 0.9,
        ));
        self.ang_vel = self.ang_vel.add(Vec3::new(
            seed.cos() * 8.5 * falloff,
            seed.sin() * 6.0 * falloff,
            -seed.sin() * 8.5 * falloff,
        ));
    }

    pub fn step(&mut self, colliders: &[Aabb], dt: f32) {
        if self.asleep {
            return;
        }

        self.vel.y -= 18.5 * dt;
        let mut p = self.pos.add(self.vel.scale(dt));
        self.rot = self.rot.add(self.ang_vel.scale(dt));

        let floor_y = self.half_extents.y;
        if p.y < floor_y {
            p.y = floor_y;
            if self.vel.y < -0.55 {
                self.vel.y = -self.vel.y * 0.34;
            } else {
                self.vel.y = 0.0;
            }
            self.vel.x *= 0.85;
            self.vel.z *= 0.85;
            self.ang_vel = self.ang_vel.scale(0.82);
        }

        // Warehouse outer walls
        let pad_x = (ARENA_HALF_X - 0.25) - self.half_extents.x;
        let pad_z = (ARENA_HALF_Z - 0.25) - self.half_extents.z;
        if p.x < -pad_x || p.x > pad_x {
            p.x = p.x.clamp(-pad_x, pad_x);
            self.vel.x = -self.vel.x * 0.45;
        }
        if p.z < -pad_z || p.z > pad_z {
            p.z = p.z.clamp(-pad_z, pad_z);
            self.vel.z = -self.vel.z * 0.45;
        }

        // Interior wall & static cover bounces
        let rx = self.half_extents.x * 0.85;
        let ry = self.half_extents.y * 0.85;
        let rz = self.half_extents.z * 0.85;
        for col in colliders {
            if p.x + rx > col.min.x
                && p.x - rx < col.max.x
                && p.y + ry > col.min.y
                && p.y - ry < col.max.y
                && p.z + rz > col.min.z
                && p.z - rz < col.max.z
            {
                let dx0 = (p.x - col.min.x).abs();
                let dx1 = (col.max.x - p.x).abs();
                let dz0 = (p.z - col.min.z).abs();
                let dz1 = (col.max.z - p.z).abs();
                let m = dx0.min(dx1).min(dz0).min(dz1);
                if (m - dx0).abs() < 1e-4 {
                    p.x = col.min.x - rx;
                    self.vel.x = -self.vel.x * 0.45;
                } else if (m - dx1).abs() < 1e-4 {
                    p.x = col.max.x + rx;
                    self.vel.x = -self.vel.x * 0.45;
                } else if (m - dz0).abs() < 1e-4 {
                    p.z = col.min.z - rz;
                    self.vel.z = -self.vel.z * 0.45;
                } else {
                    p.z = col.max.z + rz;
                    self.vel.z = -self.vel.z * 0.45;
                }
            }
        }

        self.pos = p;

        if p.y <= floor_y + 0.005
            && self.vel.length_sq() < 0.015
            && self.ang_vel.length_sq() < 0.04
        {
            self.vel = Vec3::default();
            self.ang_vel = Vec3::default();
            self.asleep = true;
        }
    }
}
