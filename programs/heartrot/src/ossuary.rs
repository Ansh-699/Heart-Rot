//! Flooded Ossuary, shared by all raiders on the way to the boss.
use crate::state::{Arena, Players, MAX_SEATS, OUTCOME_ENRAGE, OUTCOME_WIPE, PHASE_MUSTERING, ZONE_OSSUARY};

pub const FLOOR_TICKS: u32 = 900;
pub const REVEAL_TICKS: u32 = 30;
pub const SEATS_MASK: u32 = (1 << MAX_SEATS) - 1;
const LOCKS: [(i16, i16); 2] = [(92, 390), (930, 390)];

pub fn locks(arena: &Arena) -> u8 {
    ((arena.seat_occupied >> MAX_SEATS) & 3) as u8
}

pub fn exploring(arena: &Arena) -> bool {
    arena.raid_combat_version >= 2 && arena.phase == PHASE_MUSTERING && arena.fight_at_tick == 0
}

pub fn at_exit(x: i16, y: i16) -> bool {
    (464..=560).contains(&x) && (192..=224).contains(&y)
}

pub fn standable(x: i16, y: i16, broken: u8) -> bool {
    ((64..=960).contains(&x) && ((416..=576).contains(&y) || (208..=268).contains(&y)))
        || (broken == 3 && (448..=576).contains(&x) && (268..=416).contains(&y))
        || at_exit(x, y)
}

/// Any south-bank position can reach both locks. Keep both
/// the projection and perpendicular-distance tests integral for all legal i8 aims.
pub fn shoot_lock(arena: &mut Arena, x: i16, y: i16, dx: i8, dy: i8) {
    if !(416..=576).contains(&y) || !(64..=960).contains(&x) {
        return;
    }
    let (dx, dy) = (i64::from(dx), i64::from(dy));
    let broken = locks(arena);
    let nearest = LOCKS.iter().enumerate().filter_map(|(i, &(lx, ly))| {
        if broken & (1 << i) != 0 {
            return None;
        }
        let (rx, ry) = (i64::from(lx) - i64::from(x), i64::from(ly) - i64::from(y));
        let cross = rx * dy - ry * dx;
        let in_ray = rx * dx + ry * dy > 0 && cross * cross <= 26 * 26 * (dx * dx + dy * dy);
        in_ray.then_some((rx * rx + ry * ry, i))
    }).min();
    if let Some((_, i)) = nearest {
        arena.seat_occupied |= 1 << (MAX_SEATS + i);
    }
}

pub fn tick(arena: &mut Arena, players: &mut Players) {
    let lane: Option<i16> = match arena.tick % 60 {
        0 => Some(160),
        30 => Some(864),
        _ => None,
    };
    let mut alive = 0;
    for slot in &mut players.slots {
        if slot.zone != ZONE_OSSUARY || slot.hp == 0 {
            continue;
        }
        if lane.is_some_and(|x| slot.x.abs_diff(x) <= 38) {
            let damage = 8 + u16::from(arena.difficulty.min(2)) * 4;
            slot.hp = slot.hp.saturating_sub(damage);
            if slot.hp == 0 {
                slot.deaths = slot.deaths.saturating_add(1);
                crate::weekly::mark_down(arena);
                continue;
            }
        }
        alive += 1;
    }
    if arena.raid_combat_version >= crate::forge::VERSION {
        crate::forge::enemies_tick(arena, players);
        crate::forge::lantern_tick(arena, players);
        alive = players.slots.iter().filter(|s| matches!(s.zone, ZONE_OSSUARY | crate::state::ZONE_FORGE) && s.hp>0).count() as u8;
    }
    arena.alive_count = alive;
    if alive == 0 {
        arena.end_fight(OUTCOME_WIPE);
    } else if arena.tick >= arena.enrage_at_tick {
        arena.end_fight(OUTCOME_ENRAGE);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;
    use crate::state::{PHASE_SETTLING, ZONE_LOBBY};

    #[test]
    fn arrows_from_the_south_bank_need_a_forward_ray_to_a_live_lock() {
        let mut arena = Arena::zeroed();
        arena.seat_occupied = SEATS_MASK;
        for (x, y, dx, dy) in [(512, 512, 0, 0), (512, 512, 0, -127), (48, 512, 127, -39), (92, 208, 0, 127), (92, 432, 0, 127), (92, 432, 127, 0)] {
            shoot_lock(&mut arena, x, y, dx, dy);
            assert_eq!(locks(&arena), 0);
        }
        shoot_lock(&mut arena, 96, 464, -7, -127);
        assert_eq!(locks(&arena), 1);
        shoot_lock(&mut arena, 96, 464, -7, -127);
        assert_eq!(locks(&arena), 1);
        shoot_lock(&mut arena, 928, 480, 3, -127);
        assert_eq!(locks(&arena), 3);
        assert_eq!(arena.seat_occupied & SEATS_MASK, SEATS_MASK);
    }

    #[test]
    fn two_aimed_arrows_open_the_bridge_from_the_entrance_and_bank_edges() {
        for (x, y) in [(512, 544), (64, 416), (960, 416), (64, 576), (960, 576)] {
            let mut arena = Arena::zeroed();
            let mut order = [0, 1];
            order.sort_by_key(|&i| {
                let (lx, ly) = LOCKS[i];
                i32::from(lx - x).pow(2) + i32::from(ly - y).pow(2)
            });
            for index in order {
                let (lx, ly) = LOCKS[index];
                let (dx, dy) = (f64::from(lx - x), f64::from(ly - y));
                let length = dx.hypot(dy);
                let aim = ((127.0 * dx / length).round() as i8, (127.0 * dy / length).round() as i8);
                let before = locks(&arena);
                shoot_lock(&mut arena, x, y, aim.0, aim.1);
                assert_eq!(locks(&arena), before | (1 << index), "from {x}, {y}");
            }
            assert_eq!(locks(&arena), 3);
        }
    }

    #[test]
    fn bridge_is_the_only_way_to_cross_the_water() {
        for x in 0..=1023 {
            for broken in [0, 1, 2] {
                assert!(!standable(x, 352, broken));
            }
            assert_eq!(standable(x, 352, 3), (448..=576).contains(&x));
        }
        for y in (192..=544).step_by(16) {
            assert!(standable(512, y, 3), "northbound step at {y}");
        }
        assert!(at_exit(512, 208));
        assert!(!at_exit(512, 240));
        assert!(!at_exit(448, 208));
    }

    #[test]
    fn sentries_strike_only_the_announced_lane_and_timeout_finishes_the_floor() {
        let mut arena = Arena::zeroed();
        arena.phase = PHASE_MUSTERING;
        arena.raid_combat_version = 2;
        arena.enrage_at_tick = FLOOR_TICKS;
        let mut players = Players::zeroed();
        for (index, (zone, x)) in [(ZONE_OSSUARY, 160), (ZONE_OSSUARY, 864), (ZONE_OSSUARY, 512), (ZONE_LOBBY, 160)].into_iter().enumerate() {
            players.slots[index].zone = zone;
            players.slots[index].x = x;
            players.slots[index].hp = 8;
        }
        arena.tick = 29;
        tick(&mut arena, &mut players);
        assert_eq!(arena.alive_count, 3);
        arena.tick = 30;
        tick(&mut arena, &mut players);
        assert_eq!((players.slots[1].hp, players.slots[1].deaths), (0, 1));
        assert_eq!(arena.alive_count, 2);
        arena.tick = 60;
        tick(&mut arena, &mut players);
        assert_eq!(arena.alive_count, 1);
        assert_eq!(players.slots[3].hp, 8);
        arena.tick = FLOOR_TICKS;
        tick(&mut arena, &mut players);
        assert_eq!((arena.phase, arena.outcome), (PHASE_SETTLING, OUTCOME_ENRAGE));
        assert!(!arena.begin_fight());
    }
}
