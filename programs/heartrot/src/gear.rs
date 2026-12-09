//! Equipment carried by the boss in v2 raids. The first five projectile padding bytes
//! hold the two HP pools (little endian) and the frozen target lane. Projectile spawning,
//! movement and despawning leave that byte alone in every slot.

use crate::{
    hitboxes::Rect,
    state::{Arena, ENRAGE_TICKS, TIER_HARD, TIER_MEDIUM},
};

pub const VERSION: u8 = 3;
pub const CONTACT_VERSION: u8 = 3;
const EQUIPMENT_VERSION: u8 = 2;
pub const PILLAR_Y: i32 = 448;
pub const ROLL_TICKS: u32 = 8;
pub const ROLL_THORN: usize = 3;
// Projectile slot padding: 0..4 equipment, 5..24 latest strike, 25..38 break and counter state.
// The 20 raiders' actual pull distances fit in five bytes (0..3 sixteen-unit steps each).
pub const CONTACT_TICK: usize = 5;
pub const CONTACT_KIND: usize = 9;
pub const HIT_MASK: usize = 10;
pub const DODGE_MASK: usize = 13;
pub const END_X: usize = 16;
pub const END_Y: usize = 18;
pub const PULLS: usize = 20;
pub const SAW_BREAK: usize = 25;
pub const HARPOON_BREAK: usize = 29;
pub const SKIP_ELAPSED: usize = 33;
pub const BAITED: usize = 37;
pub const PRIMARY: usize = 38;
const _: () = assert!(PRIMARY < crate::state::MAX_BULLETS && crate::state::MAX_SEATS == 20);

pub(crate) fn put_word(arena: &mut Arena, index: usize, n: u32) {
    for (i, byte) in n.to_le_bytes().into_iter().enumerate() {
        arena.bullets[index + i]._pad0 = byte;
    }
}
pub fn word(arena: &Arena, index: usize) -> u32 {
    u32::from_le_bytes(core::array::from_fn(|i| arena.bullets[index + i]._pad0))
}
pub fn begin_contact(arena: &mut Arena, weapon: usize, pillar: bool) {
    // Clearing only the interleaved padding keeps all live projectiles intact.
    for slot in &mut arena.bullets[HIT_MASK..SAW_BREAK] {
        slot._pad0 = 0;
    }
    put_word(arena, CONTACT_TICK, arena.tick);
    arena.bullets[CONTACT_KIND]._pad0 = 1 + weapon as u8 + if pillar { 2 } else { 0 };
    arena.bullets[PRIMARY]._pad0 = 0;
}
pub fn contact(arena: &mut Arena, seat: usize, x: i16, y: i16, guarded: bool, steps: u8) {
    let mask = if guarded { DODGE_MASK } else { HIT_MASK };
    arena.bullets[mask + seat / 8]._pad0 |= 1 << (seat % 8);
    arena.bullets[PULLS + seat / 4]._pad0 |= (steps & 3) << (2 * (seat % 4));
    let first_y = u16::from_le_bytes([arena.bullets[END_Y]._pad0, arena.bullets[END_Y + 1]._pad0]);
    if !guarded && (arena.bullets[PRIMARY]._pad0 == 0 || (y as u16) < first_y) {
        arena.bullets[PRIMARY]._pad0 = seat as u8 + 1;
        for (offset, coord) in [(END_X, x), (END_Y, y)] {
            let [lo, hi] = coord.to_le_bytes();
            arena.bullets[offset]._pad0 = lo;
            arena.bullets[offset+1]._pad0 = hi;
        }
    }
}
pub fn pillar(lane: i32) -> bool { lane == 2 || lane == 5 }
pub fn jam(arena: &mut Arena, elapsed: u32) {
    put_word(arena, SKIP_ELAPSED, elapsed - IMPACT + PERIOD * 2);
}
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
    if arena.raid_combat_version < EQUIPMENT_VERSION {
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
    if arena.raid_combat_version >= CONTACT_VERSION && old > 0 && dealt == old {
        put_word(arena, if gear == SAW { SAW_BREAK } else { HARPOON_BREAK }, arena.tick);
    }
    dealt
}

pub fn live_mask(arena: &Arena) -> u8 {
    if arena.raid_combat_version < EQUIPMENT_VERSION {
        return 0;
    }
    (hp(arena, SAW) != 0) as u8 | (((hp(arena, HARPOON) != 0) as u8) << 1)
}

pub fn elapsed(arena: &Arena) -> Option<u32> {
    (arena.raid_combat_version >= EQUIPMENT_VERSION).then(|| {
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
    let start = elapsed - since % PERIOD;
    if arena.raid_combat_version >= CONTACT_VERSION && gear == HARPOON && word(arena, SKIP_ELAPSED) == start {
        return None;
    }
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
        assert_eq!(arena.raid_combat_version, crate::forge::VERSION);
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
