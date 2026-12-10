pub const MAG_CAPACITY: u16 = 18;
pub const RESERVE_CAPACITY: u16 = 36;
pub const RELOAD_DURATION: f32 = 1.55;
pub const FIRE_INTERVAL: f32 = 60.0 / 480.0; // Scarce survival carbine

pub const HELL_MAG_CAPACITY: u16 = 120;
pub const HELL_RESERVE_CAPACITY: u16 = 9999;
pub const HELL_RELOAD_DURATION: f32 = 0.50;
pub const HELL_FIRE_INTERVAL: f32 = 60.0 / 1250.0;

pub const PVP_MAG_CAPACITY: u16 = 40;
pub const PVP_RESERVE_CAPACITY: u16 = 400;
pub const PVP_RELOAD_DURATION: f32 = 1.05;
pub const PVP_FIRE_INTERVAL: f32 = 60.0 / 780.0;

pub const DRAW_DURATION: f32 = 0.26;
pub const DEADZONE_MAX_YAW: f32 = 0.095;
pub const DEADZONE_MAX_PITCH: f32 = 0.068;

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum WeaponKind {
    Mk18 = 0,
    Mp7 = 1,
    M870 = 2,
}

impl WeaponKind {
    pub fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Mp7,
            2 => Self::M870,
            _ => Self::Mk18,
        }
    }

    pub fn idx(self) -> usize {
        self as usize
    }
}

#[derive(Clone, Debug)]
pub struct WeaponState {
    pub kind: WeaponKind,
    pub ammo: u16,
    pub reserve_ammo: u16,
    slot_ammo: [u16; 3],
    slot_reserve: [u16; 3],
    pub reload_timer: f32,
    pub draw_timer: f32,
    pub sprint_to_fire_timer: f32,
    pub fire_intent_timer: f32,
    pub fire_cooldown: f32,
    pub recoil_pitch: f32,
    pub recoil_yaw: f32,
    pub recoil_roll: f32,
    pub recoil_kickback: f32,
    pub deadzone_yaw: f32,
    pub deadzone_pitch: f32,
    pub muzzle_flash_timer: f32,
    pub exposure_spike: f32,
    pub auto_reload_triggered: bool,
    shot_index: u32,
}

impl Default for WeaponState {
    fn default() -> Self {
        Self {
            kind: WeaponKind::Mk18,
            ammo: MAG_CAPACITY,
            reserve_ammo: RESERVE_CAPACITY,
            slot_ammo: [MAG_CAPACITY, 20, 5],
            slot_reserve: [RESERVE_CAPACITY, 40, 10],
            reload_timer: 0.0,
            draw_timer: 0.0,
            sprint_to_fire_timer: 0.0,
            fire_intent_timer: 0.0,
            fire_cooldown: 0.0,
            recoil_pitch: 0.0,
            recoil_yaw: 0.0,
            recoil_roll: 0.0,
            recoil_kickback: 0.0,
            deadzone_yaw: 0.0,
            deadzone_pitch: 0.0,
            muzzle_flash_timer: 0.0,
            exposure_spike: 0.0,
            auto_reload_triggered: false,
            shot_index: 0,
        }
    }
}

impl WeaponState {
    fn profile_for(kind: WeaponKind, hell_mode: bool, pvp_mode: bool) -> (u16, u16, f32, f32) {
        match kind {
            WeaponKind::Mk18 => {
                if pvp_mode {
                    (PVP_MAG_CAPACITY, PVP_RESERVE_CAPACITY, PVP_RELOAD_DURATION, PVP_FIRE_INTERVAL)
                } else if hell_mode {
                    (HELL_MAG_CAPACITY, HELL_RESERVE_CAPACITY, HELL_RELOAD_DURATION, HELL_FIRE_INTERVAL)
                } else {
                    (MAG_CAPACITY, RESERVE_CAPACITY, RELOAD_DURATION, FIRE_INTERVAL)
                }
            }
            WeaponKind::Mp7 => {
                if pvp_mode {
                    (45, 450, 0.92, 60.0 / 980.0)
                } else if hell_mode {
                    (110, 9999, 0.44, 60.0 / 1500.0)
                } else {
                    (20, 40, 1.35, 60.0 / 680.0)
                }
            }
            WeaponKind::M870 => {
                if pvp_mode {
                    (8, 80, 1.35, 0.68)
                } else if hell_mode {
                    (16, 9999, 0.75, 0.42)
                } else {
                    (5, 10, 1.85, 0.72)
                }
            }
        }
    }

    fn profile(&self, hell_mode: bool, pvp_mode: bool) -> (u16, u16, f32, f32) {
        Self::profile_for(self.kind, hell_mode, pvp_mode)
    }

    pub fn move_speed_mult(&self) -> f32 {
        match self.kind {
            WeaponKind::Mk18 => 1.0,
            WeaponKind::Mp7 => 1.08,
            WeaponKind::M870 => 0.97,
        }
    }

    pub fn pellets(&self) -> usize {
        match self.kind {
            WeaponKind::M870 => 7,
            _ => 1,
        }
    }

    pub fn breach_mult(&self) -> f32 {
        match self.kind {
            WeaponKind::M870 => 2.6,
            WeaponKind::Mp7 => 0.85,
            WeaponKind::Mk18 => 1.0,
        }
    }

    pub fn base_damage(&self) -> f32 {
        match self.kind {
            WeaponKind::Mk18 => 28.0,
            WeaponKind::Mp7 => 18.0,
            WeaponKind::M870 => 14.0,
        }
    }

    pub fn stagger_impulse(&self) -> f32 {
        match self.kind {
            WeaponKind::Mk18 => 1.6,
            WeaponKind::Mp7 => 0.9,
            WeaponKind::M870 => 4.8,
        }
    }

    pub fn add_ammo(&mut self, kind: WeaponKind, amount: u16) {
        let idx = kind.idx();
        self.slot_reserve[idx] = self.slot_reserve[idx].saturating_add(amount).min(999);
        if self.kind == kind {
            self.reserve_ammo = self.slot_reserve[idx];
        }
    }

    pub fn set_kind(&mut self, next: WeaponKind) -> bool {
        if self.kind == next {
            return false;
        }
        let cur_idx = self.kind.idx();
        self.slot_ammo[cur_idx] = self.ammo;
        self.slot_reserve[cur_idx] = self.reserve_ammo;

        self.kind = next;
        let next_idx = next.idx();
        self.ammo = self.slot_ammo[next_idx];
        self.reserve_ammo = self.slot_reserve[next_idx];
        self.reload_timer = 0.0;
        self.fire_cooldown = 0.14;
        self.draw_timer = DRAW_DURATION;
        self.shot_index = 0;
        true
    }

    pub fn draw_progress(&self) -> f32 {
        if self.draw_timer <= 0.0 {
            1.0
        } else {
            1.0 - (self.draw_timer / DRAW_DURATION).clamp(0.0, 1.0)
        }
    }

    pub fn reset(&mut self, hell_mode: bool, pvp_mode: bool) {
        let keep_kind = self.kind;
        *self = Self::default();
        self.kind = keep_kind;
        self.apply_mode(hell_mode, pvp_mode);
    }

    pub fn apply_mode(&mut self, hell_mode: bool, pvp_mode: bool) {
        for (idx, k) in [WeaponKind::Mk18, WeaponKind::Mp7, WeaponKind::M870].iter().enumerate() {
            let (cap, res, _, _) = Self::profile_for(*k, hell_mode, pvp_mode);
            self.slot_ammo[idx] = cap;
            self.slot_reserve[idx] = res;
        }
        let active_idx = self.kind.idx();
        self.ammo = self.slot_ammo[active_idx];
        self.reserve_ammo = self.slot_reserve[active_idx];
        self.reload_timer = 0.0;
        self.draw_timer = 0.0;
        self.fire_cooldown = 0.0;
        self.shot_index = 0;
    }

    pub fn is_reloading(&self) -> bool {
        self.reload_timer > 0.0
    }

    pub fn reload_progress(&self, hell_mode: bool, pvp_mode: bool) -> f32 {
        if self.reload_timer <= 0.0 {
            0.0
        } else {
            let (_, _, dur, _) = self.profile(hell_mode, pvp_mode);
            1.0 - (self.reload_timer / dur).clamp(0.0, 1.0)
        }
    }

    pub fn add_aim_delta(&mut self, dyaw: f32, dpitch: f32, ads_blend: f32) {
        let scale = 0.45 * (1.0 - ads_blend * 0.78);
        let max_y = DEADZONE_MAX_YAW * (1.0 - ads_blend * 0.78);
        let max_p = DEADZONE_MAX_PITCH * (1.0 - ads_blend * 0.78);
        self.deadzone_yaw = (self.deadzone_yaw + dyaw * scale).clamp(-max_y, max_y);
        self.deadzone_pitch = (self.deadzone_pitch + dpitch * scale).clamp(-max_p, max_p);
    }

    pub fn start_reload(&mut self, hell_mode: bool, pvp_mode: bool) -> bool {
        let (cap, _, dur, _) = self.profile(hell_mode, pvp_mode);
        if self.is_reloading() || self.ammo >= cap || self.reserve_ammo == 0 {
            return false;
        }
        self.reload_timer = dur;
        true
    }

    pub fn sprint_to_fire_dur(&self) -> f32 {
        match self.kind {
            WeaponKind::Mk18 => 0.14,
            WeaponKind::Mp7 => 0.095,
            WeaponKind::M870 => 0.17,
        }
    }

    pub fn try_fire(&mut self, ads_blend: f32, hell_mode: bool, pvp_mode: bool) -> bool {
        self.fire_intent_timer = 0.25;
        if self.sprint_to_fire_timer > 0.015 {
            self.sprint_to_fire_timer = (self.sprint_to_fire_timer - 0.05).max(0.0);
            return false;
        }
        if self.is_reloading() || self.draw_timer > 0.0 || self.fire_cooldown > 0.0 || self.ammo == 0 {
            return false;
        }
        let (_, _, _, interval) = self.profile(hell_mode, pvp_mode);
        self.ammo -= 1;
        self.slot_ammo[self.kind.idx()] = self.ammo;
        self.fire_cooldown = interval;
        self.muzzle_flash_timer = 0.042;
        self.exposure_spike = if self.kind == WeaponKind::M870 { 1.15 } else { 0.85 };

        let n = self.shot_index as usize;
        self.shot_index = self.shot_index.wrapping_add(1);
        let hell_recoil = if hell_mode && !pvp_mode { 0.62 } else { 1.0 };
        let kind_recoil = match self.kind {
            WeaponKind::Mk18 => 1.0,
            WeaponKind::Mp7 => 0.78,
            WeaponKind::M870 => 1.48,
        };
        let ads_mult = (1.0 - ads_blend * 0.52) * hell_recoil * kind_recoil;

        // Deterministic per-weapon recoil pattern table: (pitch, yaw, roll)
        const MK18_PATTERN: [(f32, f32, f32); 12] = [
            (0.013, 0.0012, -0.016),
            (0.014, -0.0020, 0.018),
            (0.015, 0.0032, -0.020),
            (0.015, 0.0040, 0.021),
            (0.014, -0.0035, -0.019),
            (0.013, -0.0048, 0.022),
            (0.014, 0.0028, -0.018),
            (0.015, 0.0052, 0.020),
            (0.013, -0.0030, -0.021),
            (0.014, -0.0054, 0.019),
            (0.015, 0.0042, -0.022),
            (0.014, 0.0018, 0.017),
        ];
        const MP7_PATTERN: [(f32, f32, f32); 10] = [
            (0.009, 0.0015, -0.012),
            (0.010, -0.0024, 0.014),
            (0.011, 0.0030, -0.015),
            (0.011, 0.0022, 0.016),
            (0.010, -0.0036, -0.014),
            (0.011, -0.0028, 0.015),
            (0.012, 0.0038, -0.017),
            (0.011, 0.0014, 0.013),
            (0.012, -0.0040, -0.016),
            (0.010, 0.0025, 0.014),
        ];
        const M870_PATTERN: [(f32, f32, f32); 4] = [
            (0.024, 0.0030, -0.028),
            (0.026, -0.0042, 0.030),
            (0.025, 0.0036, -0.026),
            (0.027, -0.0032, 0.032),
        ];
        let (p_step, y_step, r_step) = match self.kind {
            WeaponKind::Mk18 => MK18_PATTERN[n % MK18_PATTERN.len()],
            WeaponKind::Mp7 => MP7_PATTERN[n % MP7_PATTERN.len()],
            WeaponKind::M870 => M870_PATTERN[n % M870_PATTERN.len()],
        };
        let climb = p_step * ads_mult;
        let sway = y_step * ads_mult;
        let roll_kick = r_step * ads_mult;

        self.recoil_pitch = (self.recoil_pitch + climb).min(0.14);
        self.recoil_yaw = (self.recoil_yaw + sway).clamp(-0.07, 0.07);
        self.recoil_roll = (self.recoil_roll + roll_kick).clamp(-0.09, 0.09);
        let kick_step = if self.kind == WeaponKind::M870 { 0.068 } else { 0.036 };
        self.recoil_kickback =
            (self.recoil_kickback + kick_step * (1.0 - ads_blend * 0.3)).min(0.11);
        true
    }

    pub fn step(&mut self, dt: f32, hell_mode: bool, pvp_mode: bool, is_sprinting: bool) {
        if self.fire_intent_timer > 0.0 {
            self.fire_intent_timer = (self.fire_intent_timer - dt).max(0.0);
        }
        if is_sprinting && self.fire_intent_timer <= 0.0 {
            self.sprint_to_fire_timer = self.sprint_to_fire_dur();
        } else if self.sprint_to_fire_timer > 0.0 {
            self.sprint_to_fire_timer = (self.sprint_to_fire_timer - dt).max(0.0);
        }
        if self.draw_timer > 0.0 {
            self.draw_timer = (self.draw_timer - dt).max(0.0);
        }
        if self.fire_cooldown > 0.0 {
            self.fire_cooldown = (self.fire_cooldown - dt).max(0.0);
        }

        let (mag_cap, _, reload_dur, _) = self.profile(hell_mode, pvp_mode);

        // Instant automatic tactical reload as soon as mag hits 0
        if self.ammo == 0 && !self.is_reloading() && self.reserve_ammo > 0 {
            self.reload_timer = reload_dur;
            self.auto_reload_triggered = true;
        }

        if self.reload_timer > 0.0 {
            self.reload_timer = (self.reload_timer - dt).max(0.0);
            if self.reload_timer == 0.0 {
                let needed = mag_cap.saturating_sub(self.ammo);
                let taken = needed.min(self.reserve_ammo);
                self.ammo += taken;
                self.reserve_ammo -= taken;
                self.slot_ammo[self.kind.idx()] = self.ammo;
                self.slot_reserve[self.kind.idx()] = self.reserve_ammo;
                self.shot_index = 0;
            }
        }

        if self.muzzle_flash_timer > 0.0 {
            self.muzzle_flash_timer = (self.muzzle_flash_timer - dt).max(0.0);
        }

        let recoil_decay = (-13.5 * dt).exp();
        self.recoil_pitch *= recoil_decay;
        self.recoil_yaw *= recoil_decay;
        self.recoil_roll *= (-15.0 * dt).exp();
        self.recoil_kickback *= (-20.0 * dt).exp();

        let deadzone_decay = (-7.5 * dt).exp();
        self.deadzone_yaw *= deadzone_decay;
        self.deadzone_pitch *= deadzone_decay;

        self.exposure_spike *= (-16.0 * dt).exp();
    }
}
