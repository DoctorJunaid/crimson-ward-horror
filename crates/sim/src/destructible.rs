use crate::math::{ray_aabb, Aabb, Vec3};

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum DestructibleKind {
    ConcreteWall = 0,
    BrickWall = 1,
    Crate = 2,
    Barrier = 3,
    LightStand = 4,
    Shelf = 5,
}

impl DestructibleKind {
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::ConcreteWall,
            1 => Self::BrickWall,
            2 => Self::Crate,
            3 => Self::Barrier,
            4 => Self::LightStand,
            5 => Self::Shelf,
            _ => Self::ConcreteWall,
        }
    }
}

#[derive(Copy, Clone, Debug)]
pub struct BreachEvent {
    pub id: u32,
    pub kind: u8,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub sx: f32,
    pub sy: f32,
    pub sz: f32,
    pub ix: f32,
    pub iy: f32,
    pub iz: f32,
}

#[derive(Clone, Debug)]
pub struct Destructible {
    pub id: u32,
    pub kind: DestructibleKind,
    pub min: Vec3,
    pub max: Vec3,
    pub hp: f32,
    pub max_hp: f32,
    pub intact: bool,
    pub blocks_movement: bool,
}

impl Destructible {
    pub fn new(
        id: u32,
        kind: DestructibleKind,
        min: Vec3,
        max: Vec3,
        max_hp: f32,
        blocks_movement: bool,
    ) -> Self {
        let hp = max_hp.max(1.0);
        Self {
            id,
            kind,
            min,
            max,
            hp,
            max_hp: hp,
            intact: true,
            blocks_movement,
        }
    }

    pub fn reset(&mut self) {
        self.hp = self.max_hp;
        self.intact = true;
    }

    #[inline]
    pub fn aabb(&self) -> Aabb {
        Aabb::new(self.min, self.max)
    }

    #[inline]
    pub fn center(&self) -> Vec3 {
        Vec3::new(
            (self.min.x + self.max.x) * 0.5,
            (self.min.y + self.max.y) * 0.5,
            (self.min.z + self.max.z) * 0.5,
        )
    }

    #[inline]
    pub fn size(&self) -> Vec3 {
        Vec3::new(
            (self.max.x - self.min.x).max(0.2),
            (self.max.y - self.min.y).max(0.2),
            (self.max.z - self.min.z).max(0.2),
        )
    }

    /// 0 = intact, 1 = cracked (<68% HP), 2 = critical (<32% HP), 3 = destroyed.
    pub fn damage_stage(&self) -> u8 {
        if !self.intact {
            return 3;
        }
        let ratio = self.hp / self.max_hp;
        if ratio < 0.32 {
            2
        } else if ratio < 0.68 {
            1
        } else {
            0
        }
    }

    pub fn raycast(&self, origin: Vec3, dir: Vec3) -> Option<f32> {
        if !self.intact {
            return None;
        }
        ray_aabb(origin, dir, self.min, self.max)
    }

    pub fn apply_damage(&mut self, dmg: f32, dir: Vec3) -> Option<BreachEvent> {
        if !self.intact {
            return None;
        }
        self.hp = (self.hp - dmg).max(0.0);
        if self.hp <= 0.0 {
            self.intact = false;
            let c = self.center();
            let s = self.size();
            let imp = dir.normalize();
            return Some(BreachEvent {
                id: self.id,
                kind: self.kind as u8,
                x: c.x,
                y: c.y,
                z: c.z,
                sx: s.x,
                sy: s.y,
                sz: s.z,
                ix: imp.x,
                iy: imp.y,
                iz: imp.z,
            });
        }
        None
    }

    pub fn apply_explosion(&mut self, center: Vec3, radius: f32, max_dmg: f32) -> Option<BreachEvent> {
        if !self.intact {
            return None;
        }
        let closest = Vec3::new(
            center.x.clamp(self.min.x, self.max.x),
            center.y.clamp(self.min.y, self.max.y),
            center.z.clamp(self.min.z, self.max.z),
        );
        let dist = closest.sub(center).length();
        if dist >= radius {
            return None;
        }
        let falloff = 1.0 - (dist / radius);
        let dmg = max_dmg * falloff;
        let out_dir = self.center().sub(center).normalize();
        self.apply_damage(dmg, out_dir)
    }
}
