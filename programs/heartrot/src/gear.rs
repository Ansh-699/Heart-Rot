//! Equipment carried by the boss in v2 raids. The first five projectile padding bytes
//! hold the two HP pools (little endian) and the frozen target lane. Projectile spawning,
//! movement and despawning leave that byte alone in every slot.

use crate::{
    hitboxes::Rect,
    state::{Arena, ENRAGE_TICKS, TIER_HARD, TIER_MEDIUM},
};

pub const VERSION: u8 = 2;
pub const OPENING: u32 = 10;
pub const FIRST_SPECIAL: u32 = 40;
pub const PERIOD: u32 = 80;
pub const IMPACT: u32 = 12;
pub const SAW: usize = 0;
pub const HARPOON: usize = 1;
pub const HITBOXES: [Rect; 2] = [
    Rect {
        x: -168,
        y: -54,
        w: 72,
        h: 50,
    },
    Rect {
        x: 95,
        y: -65,
        w: 66,
        h: 48,
    },
];

pub fn equip(arena: &mut Arena) {
    if arena.raid_combat_version < VERSION {
        return;
    }
    let (saw, harpoon) = match arena.difficulty {
        TIER_MEDIUM => (320, 0),
        TIER_HARD => (480, 360),
        _ => (0, 0),
    };
    set_hp(arena, SAW, saw);
    set_hp(arena, HARPOON, harpoon);
}

pub fn hp(arena: &Arena, gear: usize) -> u16 {
    u16::from_le_bytes([
        arena.bullets[gear * 2]._pad0,
        arena.bullets[gear * 2 + 1]._pad0,
    ])
}

fn set_hp(arena: &mut Arena, gear: usize, hp: u16) {
    let [lo, hi] = hp.to_le_bytes();
    arena.bullets[gear * 2]._pad0 = lo;
    arena.bullets[gear * 2 + 1]._pad0 = hi;
}

pub fn damage(arena: &mut Arena, gear: usize, amount: u16) -> u16 {
    let old = hp(arena, gear);
    let dealt = amount.min(old);
    set_hp(arena, gear, old - dealt);
    dealt
}

pub fn live_mask(arena: &Arena) -> u8 {
    if arena.raid_combat_version < VERSION {
        return 0;
    }
    (hp(arena, SAW) != 0) as u8 | (((hp(arena, HARPOON) != 0) as u8) << 1)
}

pub fn elapsed(arena: &Arena) -> Option<u32> {
    (arena.raid_combat_version >= VERSION).then(|| {
        arena
            .tick
            .saturating_sub(arena.enrage_at_tick.saturating_sub(ENRAGE_TICKS))
    })
}

pub fn attack(arena: &Arena, elapsed: u32) -> Option<(usize, u32)> {
    let since = elapsed.checked_sub(FIRST_SPECIAL)?;
    let gear = if arena.difficulty == TIER_HARD && (since / PERIOD) % 2 == 1 {
        HARPOON
    } else {
        SAW
    };
    (hp(arena, gear) > 0).then_some((gear, since % PERIOD))
}

pub fn lane(arena: &Arena) -> i32 {
    arena.bullets[4]._pad0.into()
}

pub fn lock_lane(arena: &mut Arena, x: i32) {
    arena.bullets[4]._pad0 = (x / 128).clamp(0, 7) as u8;
}

pub fn saw_hits(lane: i32, dx: i32, dy: i32) -> bool {
    if dy < 0 || (lane < 4 && dx > 0) || (lane >= 4 && dx < 0) {
        return false;
    }
    let r2 = dx as i64 * dx as i64 + dy as i64 * dy as i64;
    (88 * 88..=246 * 246).contains(&r2)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;

    #[test]
    fn legacy_raid_never_reads_equipment_and_only_its_successor_equips_it() {
        let mut arena = Arena::zeroed();
        arena.raid_combat_version = 1;
        arena.difficulty = TIER_HARD;
        arena.phase = crate::state::PHASE_MUSTERING;
        assert!(arena.begin_fight());
        assert_eq!(live_mask(&arena), 0);
        assert_eq!(elapsed(&arena), None);
        assert!(arena.end_fight(crate::state::OUTCOME_WIN));
        arena.begin_roll().unwrap();
        assert!(arena.accept_roll(&[1; 32], arena.incarnation));
        arena.try_set_phase(crate::state::PHASE_SETTLED).unwrap();
        arena.begin_next_incarnation().unwrap();
        assert_eq!(arena.raid_combat_version, VERSION);
        arena.difficulty = TIER_HARD;
        arena.phase = crate::state::PHASE_MUSTERING;
        arena.fight_at_tick = 1;
        arena.tick = 1;
        assert!(arena.begin_fight());
        assert_eq!(live_mask(&arena), 3);
        assert_eq!(elapsed(&arena), Some(0));
        assert_eq!(attack(&arena, FIRST_SPECIAL), Some((SAW, 0)));
        assert_eq!(attack(&arena, FIRST_SPECIAL + PERIOD), Some((HARPOON, 0)));
        damage(&mut arena, HARPOON, u16::MAX);
        assert_eq!(attack(&arena, FIRST_SPECIAL + PERIOD + IMPACT), None);
        assert_eq!(attack(&arena, FIRST_SPECIAL + 2 * PERIOD), Some((SAW, 0)));
    }
}
