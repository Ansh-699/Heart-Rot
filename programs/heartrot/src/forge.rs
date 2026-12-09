//! V4 encounter state is part of the existing delegated arena. Projectile payload
//! and encounter bytes have independent writers; clearing a bullet never erases its padding.
use crate::error::HeartrotError;
use crate::state::{
    Arena, Boss, PlayerSlot, Players, MAX_SEATS, PHASE_FIGHTING, PHASE_MUSTERING, ZONE_ARENA,
    ZONE_FORGE, ZONE_OSSUARY,
};
use pinocchio::ProgramResult;

pub const VERSION: u8 = 4;
pub const FLOOR_TICKS: u32 = 1200;
pub const STARTED: usize = 40;
const MOB: usize = 41; // per mob: tile x, tile y, HP, facing, attack cycle
const SUMMONED: usize = 61;
const LANTERN: usize = 62; // 0 ready, 1 channel, 2 primed, 3 spent
const USER: usize = 63;
const TARGET: usize = 64;
const PROGRESS: usize = 65;
const START_HP: usize = 66;
const RELICS: usize = 69;
pub const GLASS: u8 = 1;
pub const EMBER: u8 = 2;
pub const TRAIL: u8 = 2;

fn get(a: &Arena, i: usize) -> u8 {
    a.bullets[i]._pad0
}
fn put(a: &mut Arena, i: usize, v: u8) {
    a.bullets[i]._pad0 = v;
}
fn base(i: usize) -> usize {
    MOB + 5 * i
}
pub fn relic(a: &Arena, seat: usize) -> u8 {
    if a.raid_combat_version >= VERSION {
        get(a, RELICS + seat)
    } else {
        0
    }
}
pub fn clear_seat(a: &mut Arena, seat: usize) {
    if a.raid_combat_version < VERSION {
        return;
    }
    put(a, RELICS + seat, 0);
    if (get(a, LANTERN) == 1 && (get(a, USER) as usize == seat || get(a, TARGET) as usize == seat))
        || (get(a, LANTERN) == 2 && get(a, USER) as usize == seat)
    {
        put(a, LANTERN, 0);
    }
    for b in &mut a.bullets {
        if b.active == TRAIL && (b.dx as u8 & 31) as usize == seat {
            b.active = 0;
        }
    }
}
pub fn standable(x: i16, y: i16) -> bool {
    ((64..=960).contains(&x) && (256..=608).contains(&y))
        || ((464..=560).contains(&x) && (192..=256).contains(&y))
}
pub fn at_exit(x: i16, y: i16) -> bool {
    (464..=560).contains(&x) && (192..=224).contains(&y)
}
pub fn cleared(a: &Arena) -> bool {
    get(a, STARTED) != 0 && (0..4).all(|i| get(a, base(i) + 2) == 0)
}
pub fn start(a: &mut Arena) {
    if get(a, STARTED) != 0 {
        return;
    }
    put(a, STARTED, 1);
    let mirrored = crate::weekly::mirrored(a);
    for (i, x, y, hp) in [(0, 25, 23, 100), (1, 40, 20, 70)] {
        let b = base(i);
        put(a, b, if mirrored { 64 - x } else { x });
        put(a, b + 1, y);
        put(a, b + 2, hp + 15 * a.difficulty.min(2));
        put(a, b + 3, 4);
        put(a, b + 4, 0);
    }
}
fn pos(a: &Arena, i: usize) -> (i16, i16) {
    let b = base(i);
    (get(a, b) as i16 * 16, get(a, b + 1) as i16 * 16)
}
fn d2(x: i16, y: i16, sx: i16, sy: i16) -> i32 {
    let dx = i32::from(x) - i32::from(sx);
    let dy = i32::from(y) - i32::from(sy);
    dx * dx + dy * dy
}
fn face(dx: i16, dy: i16) -> u8 {
    if dx.abs() > dy.abs() {
        if dx > 0 {
            2
        } else {
            6
        }
    } else if dy > 0 {
        4
    } else {
        0
    }
}
fn front(f: u8, dx: i16, dy: i16) -> bool {
    match f {
        0 => dy <= 0 && dy.abs() >= dx.abs(),
        2 => dx >= 0 && dx >= dy.abs(),
        4 => dy >= 0 && dy >= dx.abs(),
        _ => dx <= 0 && dx.abs() >= dy.abs(),
    }
}
fn hurt(s: &mut PlayerSlot, amount: u16) {
    s.hp = s.hp.saturating_sub(amount);
    if s.hp == 0 {
        s.deaths = s.deaths.saturating_add(1);
    }
}
fn nearest(a: &Arena, p: &Players, i: usize) -> Option<usize> {
    let (x, y) = pos(a, i);
    p.slots
        .iter()
        .enumerate()
        .filter(|(_, s)| s.zone == ZONE_FORGE && s.hp > 0)
        .min_by_key(|(_, s)| d2(x, y, s.x, s.y))
        .map(|(j, _)| j)
}
pub fn enemies_tick(a: &mut Arena, p: &mut Players) {
    if get(a, STARTED) == 0 {
        return;
    }
    for i in 0..4 {
        let b = base(i);
        if get(a, b + 2) == 0 {
            continue;
        }
        let Some(j) = nearest(a, p, i) else { continue };
        let (x, y) = pos(a, i);
        let (dx, dy) = (p.slots[j].x - x, p.slots[j].y - y);
        let phase = get(a, b + 4);
        if i == 1 {
            put(a, b + 3, face(dx, dy));
            put(a, b + 4, (phase + 1) % 60);
            if phase == 59 && get(a, SUMMONED) < 2 {
                let n = get(a, SUMMONED);
                let g = base(2 + n as usize);
                put(a, g, if n == 0 { 12 } else { 52 });
                put(a, g + 1, 18);
                put(a, g + 2, 40);
                put(a, g + 3, 4);
                put(a, g + 4, 0);
                put(a, SUMMONED, n + 1);
            }
        } else if phase == 0 {
            let dir = face(dx, dy);
            put(a, b + 3, dir);
            if d2(x, y, p.slots[j].x, p.slots[j].y) <= 88 * 88 {
                put(a, b + 4, 1);
            } else if a.tick.is_multiple_of(if i == 0 { 4 } else { 3 }) {
                let (nx, ny) = match dir {
                    0 => (x, y - 16),
                    2 => (x + 16, y),
                    4 => (x, y + 16),
                    _ => (x - 16, y),
                };
                if standable(nx, ny) {
                    put(a, b, (nx / 16) as u8);
                    put(a, b + 1, (ny / 16) as u8);
                }
            }
        } else {
            if phase == 10 {
                let damage = 12 + u16::from(a.difficulty.min(2)) * 4;
                for s in &mut p.slots {
                    if s.zone == ZONE_FORGE
                        && s.hp > 0
                        && d2(x, y, s.x, s.y) <= 104 * 104
                        && front(get(a, b + 3), s.x - x, s.y - y)
                    {
                        hurt(s, damage);
                        if s.hp == 0 {
                            crate::weekly::mark_down(a);
                        }
                    }
                }
            }
            put(a, b + 4, if phase >= 26 { 0 } else { phase + 1 });
        }
    }
}
pub fn shoot(a: &mut Arena, x: i16, y: i16, dx: i8, dy: i8, damage: u16) {
    let (dx, dy) = (i64::from(dx), i64::from(dy));
    let mut best = None;
    for i in 0..4 {
        let b = base(i);
        if get(a, b + 2) == 0 {
            continue;
        }
        let (tx, ty) = pos(a, i);
        let (rx, ry) = (i64::from(tx - x), i64::from(ty - y));
        let dot = rx * dx + ry * dy;
        let cross = rx * dy - ry * dx;
        if dot >= 0
            && rx * rx + ry * ry <= 640 * 640
            && cross * cross <= 28 * 28 * (dx * dx + dy * dy)
            && best.is_none_or(|(d, _)| dot < d)
        {
            best = Some((dot, i))
        }
    }
    let Some((_, i)) = best else { return };
    let b = base(i);
    let (tx, ty) = pos(a, i);
    if i == 0 && get(a, b + 4) <= 10 && front(get(a, b + 3), x - tx, y - ty) {
        return;
    }
    if i == 1 && get(a, b + 4) >= 45 {
        put(a, b + 4, 0);
    }
    put(
        a,
        b + 2,
        get(a, b + 2).saturating_sub(damage.min(255) as u8),
    );
}
fn at_lantern(s: &PlayerSlot) -> bool {
    d2(s.x, s.y, 512, 480) <= 80 * 80
}
pub fn action(a: &mut Arena, p: &Players, seat: usize, id: u8, inc: u16) -> ProgramResult {
    let s = &p.slots[seat];
    if a.raid_combat_version < VERSION
        || inc != a.incarnation
        || !matches!(a.phase, PHASE_MUSTERING | PHASE_FIGHTING)
    {
        return Err(HeartrotError::WrongPhase.into());
    }
    if s.hp == 0 {
        return Err(HeartrotError::PlayerDead.into());
    }
    if id == 8 || id == 9 {
        if s.zone != ZONE_FORGE || !cleared(a) || relic(a, seat) != 0 {
            return Err(HeartrotError::WrongZone.into());
        }
        put(a, RELICS + seat, id - 7);
        return Ok(());
    }
    if id != 10
        || !matches!(s.zone, ZONE_FORGE | ZONE_ARENA)
        || !at_lantern(s)
        || get(a, LANTERN) != 0
    {
        return Err(HeartrotError::WrongZone.into());
    }
    let target = p.slots.iter().position(|v| {
        v.session_pubkey != [0; 32]
            && v.hp == 0
            && matches!(v.zone, ZONE_FORGE | ZONE_OSSUARY | ZONE_ARENA)
    });
    if let Some(target) = target {
        put(a, TARGET, target as u8);
        put(a, LANTERN, 1);
    } else if crate::weekly::entrants(a) <= 1 && a.phase == PHASE_MUSTERING && s.zone == ZONE_FORGE
    {
        put(a, TARGET, seat as u8);
        put(a, LANTERN, 1);
    } else {
        return Err(HeartrotError::WrongZone.into());
    }
    put(a, USER, seat as u8);
    put(a, PROGRESS, 0);
    let [lo, hi] = s.hp.to_le_bytes();
    put(a, START_HP, lo);
    put(a, START_HP + 1, hi);
    Ok(())
}
pub fn lantern_tick(a: &mut Arena, p: &mut Players) {
    let state = get(a, LANTERN);
    let seat = get(a, USER) as usize;
    if state == 2 && crate::weekly::entrants(a) > 1 {
        put(a, LANTERN, 0);
        return;
    }
    if state == 2 && p.slots[seat].hp == 0 {
        p.slots[seat].hp = p.slots[seat].hp_max.div_ceil(2);
        put(a, LANTERN, 3);
    } else if state == 1 {
        let caster = &p.slots[seat];
        let target = get(a, TARGET) as usize;
        if caster.hp < u16::from_le_bytes([get(a, START_HP), get(a, START_HP + 1)])
            || !at_lantern(caster)
            || (seat == target && crate::weekly::entrants(a) > 1)
            || (seat != target && p.slots[target].hp > 0)
        {
            put(a, LANTERN, 0);
            return;
        }
        let elapsed = get(a, PROGRESS) + 1;
        put(a, PROGRESS, elapsed);
        if elapsed >= 20 {
            if target == seat {
                put(a, LANTERN, 2)
            } else {
                let zone = caster.zone;
                let s = &mut p.slots[target];
                s.hp = s.hp_max.div_ceil(2);
                s.zone = zone;
                s.x = 512;
                s.y = 480;
                s.last_shot_tick = 0;
                put(a, LANTERN, 3)
            }
        }
    }
}

/// One transient hazard per raider in the reserved tail of the v4 projectile pool.
pub fn trail(a: &mut Arena, seat: u8, s: &PlayerSlot, origin: (i16, i16)) {
    if origin == (s.x, s.y) {
        return;
    }
    let b = &mut a.bullets[crate::state::MAX_BULLETS - MAX_SEATS + usize::from(seat)];
    b.x = (origin.0 + s.x) / 2;
    b.y = (origin.1 + s.y) / 2;
    b.dx = ((s.facing & 7) << 5 | seat) as i8;
    b.dy = 8;
    b.active = TRAIL;
}
pub fn trails_tick(a: &mut Arena, boss: &mut Boss, p: &mut Players) {
    use crate::hitboxes::{CORE_X, CORE_Y, PART_HITBOXES};
    for seat in 0..MAX_SEATS {
        let b = &mut a.bullets[crate::state::MAX_BULLETS - MAX_SEATS + seat];
        if b.active != TRAIL {
            continue;
        }
        let x = i32::from(b.x - boss.x);
        let y = i32::from(b.y - boss.y);
        b.dy -= 1;
        if b.dy == 0 {
            b.active = 0
        }
        if b.dy % 3 != 0 {
            continue;
        }
        // Circle around the dash midpoint covers its three tiles and fades in eight ticks.
        let damage = if let Some((i, _)) = PART_HITBOXES.iter().enumerate().find(|(i, r)| {
            let dx = x - x.clamp(r.x, r.x + r.w - 1);
            let dy = y - y.clamp(r.y, r.y + r.h - 1);
            boss.parts[*i] > 0 && dx * dx + dy * dy <= 40 * 40
        }) {
            let amount = boss.parts[i].min(10);
            boss.parts[i] -= amount;
            amount
        } else if boss.vent_open == 1
            && (x - CORE_X) * (x - CORE_X) + (y - CORE_Y) * (y - CORE_Y) <= 40 * 40
        {
            let amount = boss.core_hp.min(10);
            boss.core_hp -= amount;
            amount
        } else {
            0
        };
        p.slots[seat].damage_dealt = p.slots[seat].damage_dealt.saturating_add(u32::from(damage));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;
    fn expedition() -> (Arena, Players) {
        let mut a = Arena::zeroed();
        a.raid_combat_version = VERSION;
        a.phase = PHASE_MUSTERING;
        let mut p = Players::zeroed();
        let s = &mut p.slots[0];
        s.zone = ZONE_FORGE;
        s.x = 512;
        s.y = 480;
        s.hp = 150;
        s.hp_max = 150;
        s.session_pubkey = [1; 32];
        crate::weekly::entered(&mut a);
        start(&mut a);
        (a, p)
    }
    #[test]
    fn shield_recovers_bell_interrupts_and_two_summons_is_the_lifetime_cap() {
        let (mut a, mut p) = expedition();
        let (sx, sy) = pos(&a, 0);
        let b = base(0);
        shoot(&mut a, sx, sy + 64, 0, -127, 40);
        assert_eq!(get(&a, b + 2), 100);
        p.slots[0].x = sx;
        p.slots[0].y = sy + 48;
        for t in 1..=11 {
            a.tick = t;
            enemies_tick(&mut a, &mut p);
        }
        assert_eq!(p.slots[0].hp, 138);
        shoot(&mut a, sx, sy + 64, 0, -127, 40);
        assert_eq!(get(&a, b + 2), 60);
        let bell = base(1);
        put(&mut a, bell + 4, 53);
        let (x, y) = pos(&a, 1);
        shoot(&mut a, x, y + 64, 0, -127, 5);
        assert_eq!(get(&a, bell + 4), 0);
        for _ in 0..3 {
            put(&mut a, bell + 4, 59);
            enemies_tick(&mut a, &mut p);
        }
        assert_eq!(get(&a, SUMMONED), 2);
        assert!(action(&mut a, &p, 0, 8, 0).is_err());
        for i in 0..4 {
            let b = base(i);
            put(&mut a, b + 2, 0);
        }
        assert!(cleared(&a));
        assert!(action(&mut a, &p, 0, 8, 0).is_ok());
        assert_eq!(relic(&a, 0), GLASS);
        assert!(action(&mut a, &p, 0, 9, 0).is_err());
        clear_seat(&mut a, 0);
        assert_eq!(relic(&a, 0), 0);
    }
    #[test]
    fn rescue_needs_twenty_uninterrupted_ticks_and_consumes_one_charge() {
        let (mut a, mut p) = expedition();
        p.slots[1] = p.slots[0];
        p.slots[1].hp = 0;
        crate::weekly::entered(&mut a);
        action(&mut a, &p, 0, 10, 0).unwrap();
        assert!(action(&mut a, &p, 0, 10, 0).is_err());
        for _ in 0..10 {
            lantern_tick(&mut a, &mut p)
        }
        p.slots[0].hp -= 1;
        lantern_tick(&mut a, &mut p);
        assert_eq!(get(&a, LANTERN), 0);
        action(&mut a, &p, 0, 10, 0).unwrap();
        for _ in 0..19 {
            lantern_tick(&mut a, &mut p)
        }
        assert_eq!(p.slots[1].hp, 0);
        lantern_tick(&mut a, &mut p);
        assert_eq!(p.slots[1].hp, 75);
        assert_eq!(get(&a, LANTERN), 3);
        p.slots[1].hp = 0;
        assert!(action(&mut a, &p, 0, 10, 0).is_err());
    }
    #[test]
    fn solo_priming_and_burning_trails_are_authoritative() {
        let (mut a, mut p) = expedition();
        action(&mut a, &p, 0, 10, 0).unwrap();
        for _ in 0..20 {
            lantern_tick(&mut a, &mut p)
        }
        p.slots[0].hp = 0;
        lantern_tick(&mut a, &mut p);
        assert_eq!(p.slots[0].hp, 75);
        assert_eq!(get(&a, LANTERN), 3);
        let mut boss = Boss::zeroed();
        let r = crate::hitboxes::PART_HITBOXES[0];
        boss.parts[0] = 80;
        boss.x = 512;
        boss.y = 352;
        let s = &mut p.slots[0];
        s.x = boss.x + r.x as i16;
        s.y = boss.y + r.y as i16;
        trail(&mut a, 0, s, (s.x + 16, s.y));
        for _ in 0..8 {
            trails_tick(&mut a, &mut boss, &mut p);
        }
        assert!(p.slots[0].damage_dealt > 0);
        assert_eq!(p.slots[0].damage_dealt, 80 - u32::from(boss.parts[0]));
        assert!(!a.bullets.iter().any(|b| b.active == TRAIL));
    }
}
