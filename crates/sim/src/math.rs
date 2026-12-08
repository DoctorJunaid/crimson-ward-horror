pub const ARENA_HALF_X: f32 = 80.0;
pub const ARENA_HALF_Z: f32 = 80.0;
pub const ARENA_HEIGHT: f32 = 12.0;
pub const PLAYER_SPAWN_Z: f32 = 68.0;

#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub fn add(self, rhs: Self) -> Self {
        Self::new(self.x + rhs.x, self.y + rhs.y, self.z + rhs.z)
    }

    #[inline]
    pub fn sub(self, rhs: Self) -> Self {
        Self::new(self.x - rhs.x, self.y - rhs.y, self.z - rhs.z)
    }

    #[inline]
    pub fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    #[inline]
    pub fn dot(self, rhs: Self) -> f32 {
        self.x * rhs.x + self.y * rhs.y + self.z * rhs.z
    }

    #[inline]
    pub fn length_sq(self) -> f32 {
        self.dot(self)
    }

    #[inline]
    pub fn length(self) -> f32 {
        self.length_sq().sqrt()
    }

    #[inline]
    pub fn normalize(self) -> Self {
        let len = self.length();
        if len > 1e-6 {
            self.scale(1.0 / len)
        } else {
            Self::default()
        }
    }

    #[inline]
    pub fn clamp(self, min: Self, max: Self) -> Self {
        Self::new(
            self.x.clamp(min.x, max.x),
            self.y.clamp(min.y, max.y),
            self.z.clamp(min.z, max.z),
        )
    }
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    #[inline]
    pub const fn new(min: Vec3, max: Vec3) -> Self {
        Self { min, max }
    }

    #[inline]
    pub fn ray_intersect(&self, origin: Vec3, dir: Vec3) -> Option<f32> {
        ray_aabb(origin, dir, self.min, self.max)
    }
}

/// Slab-method ray-AABB intersection returning nearest positive hit distance `t`.
#[inline]
pub fn ray_aabb(origin: Vec3, dir: Vec3, min: Vec3, max: Vec3) -> Option<f32> {
    let axes = [
        (origin.x, dir.x, min.x, max.x),
        (origin.y, dir.y, min.y, max.y),
        (origin.z, dir.z, min.z, max.z),
    ];

    let mut t_min = 0.0_f32;
    let mut t_max = f32::INFINITY;

    for (o, d, b_min, b_max) in axes {
        if d.abs() < 1e-8 {
            if o < b_min || o > b_max {
                return None;
            }
        } else {
            let inv_d = 1.0 / d;
            let mut t1 = (b_min - o) * inv_d;
            let mut t2 = (b_max - o) * inv_d;
            if t1 > t2 {
                core::mem::swap(&mut t1, &mut t2);
            }
            t_min = t_min.max(t1);
            t_max = t_max.min(t2);
            if t_min > t_max {
                return None;
            }
        }
    }

    if t_max >= 0.0 {
        Some(t_min)
    } else {
        None
    }
}

/// Resolves horizontal circle vs AABB penetration so the player slides cleanly along walls and cover.
#[inline]
pub fn resolve_circle_xz(pos: Vec3, radius: f32, body_height: f32, aabb: &Aabb) -> Vec3 {
    if pos.y + body_height <= aabb.min.y || pos.y >= aabb.max.y {
        return pos;
    }

    let closest_x = pos.x.clamp(aabb.min.x, aabb.max.x);
    let closest_z = pos.z.clamp(aabb.min.z, aabb.max.z);
    let dx = pos.x - closest_x;
    let dz = pos.z - closest_z;
    let dist_sq = dx * dx + dz * dz;

    if dist_sq >= radius * radius {
        return pos;
    }

    if dist_sq > 1e-7 {
        let dist = dist_sq.sqrt();
        let push = radius - dist;
        return Vec3::new(pos.x + (dx / dist) * push, pos.y, pos.z + (dz / dist) * push);
    }

    // Center inside AABB: push out along nearest edge.
    let left = (pos.x - aabb.min.x).abs();
    let right = (aabb.max.x - pos.x).abs();
    let back = (pos.z - aabb.min.z).abs();
    let front = (aabb.max.z - pos.z).abs();
    let min_pen = left.min(right).min(back).min(front);

    if (min_pen - left).abs() < 1e-5 {
        Vec3::new(aabb.min.x - radius, pos.y, pos.z)
    } else if (min_pen - right).abs() < 1e-5 {
        Vec3::new(aabb.max.x + radius, pos.y, pos.z)
    } else if (min_pen - back).abs() < 1e-5 {
        Vec3::new(pos.x, pos.y, aabb.min.z - radius)
    } else {
        Vec3::new(pos.x, pos.y, aabb.max.z + radius)
    }
}
