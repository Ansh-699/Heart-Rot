//! Earned actions for a live co-op seat. All clocks, hits, gifts and score changes
//! come from the delegated match accounts. No client-supplied meter or hit result.
use pinocchio::{
    error::ProgramError,
    sysvars::{clock::Clock, Sysvar},
    AccountView, Address, ProgramResult,
};

use super::{player, shoot};
use crate::error::HeartrotError;
use crate::guards::assert_pda_at_bump;
use crate::hitboxes::{CORE_X, CORE_Y, PART_HITBOXES};
use crate::state::{
    ticks_for, Arena, Boss, PlayerSlot, BULLET_ACTIVE, BULLET_FREE, OUTCOME_WIN, PHASE_FIGHTING,
    SEED_ARENA, ZONE_ARENA,
};

const VITALITY: u8 = 2;
const RESONANCE: u8 = 3;
const MAX_CHARGE: u8 = 100;
const RADIUS: i32 = 512;
const DODGE_TICKS: u8 = ticks_for(1800) as u8;
const PRECISION_TICKS: u8 = ticks_for(200) as u8;
const STREAK_TICKS: u32 = ticks_for(1500);
const PAID: u8 = 128;
const _: () = assert!(DODGE_TICKS < PAID && PRECISION_TICKS > 0 && PRECISION_TICKS < DODGE_TICKS);

fn charge(slot: &mut PlayerSlot, amount: u8) {
    slot.raid_charge = slot.raid_charge.saturating_add(amount).min(MAX_CHARGE);
}

fn event(slot: &mut PlayerSlot, id: u8) {
    let seq = (slot.gifts_event >> 6).wrapping_add(1) & 3;
    slot.gifts_event = (slot.gifts_event & 15) | (id << 4) | (seq << 6);
}

pub(super) fn record_shot(slot: &mut PlayerSlot, hit: bool, tick: u32, last: u32) {
    if !hit {
        slot.hit_streak = 0;
        return;
    }
    if tick.saturating_sub(last) > STREAK_TICKS {
        slot.hit_streak = 0;
    }
    // At cap cycle through the last three values so the bonus still arrives every third hit.
    slot.hit_streak = if slot.hit_streak == 255 {
        253
    } else {
        slot.hit_streak + 1
    };
    charge(
        slot,
        if slot.hit_streak.is_multiple_of(3) {
            22
        } else {
            14
        },
    );
}

pub(super) fn guard_hit(slot: &mut PlayerSlot) -> bool {
    let ticks = slot.dodge_state & !PAID;
    if ticks <= DODGE_TICKS - PRECISION_TICKS {
        return false;
    }
    if slot.dodge_state & PAID == 0 {
        charge(slot, 32);
        slot.dodge_state |= PAID;
        event(slot, 2);
    }
    true
}

pub(super) fn after_tick(slot: &mut PlayerSlot, tick: u32) {
    let ticks = slot.dodge_state & !PAID;
    if ticks > 0 {
        slot.dodge_state = if ticks == 1 {
            0
        } else {
            (slot.dodge_state & PAID) | (ticks - 1)
        };
    }
    if tick.saturating_sub(slot.last_shot_tick) > STREAK_TICKS {
        slot.hit_streak = 0;
    }
}

fn in_radius(dx: i32, dy: i32) -> bool {
    dx.abs() <= RADIUS && dy.abs() <= RADIUS && dx * dx + dy * dy <= RADIUS * RADIUS
}

fn heartburst(arena: &mut Arena, boss: &mut Boss, slot: &mut PlayerSlot) -> ProgramResult {
    if slot.raid_charge < MAX_CHARGE {
        return Err(HeartrotError::NotCharged.into());
    }
    slot.raid_charge = 0;
    let x = i32::from(slot.x) - i32::from(boss.x);
    let y = i32::from(slot.y) - i32::from(boss.y);
    let damage = 28 + 18 * u16::from(slot.blessing_ranks(RESONANCE));
    let mut dealt = 0u32;
    for (part, rect) in boss.parts.iter_mut().zip(PART_HITBOXES.iter()) {
        let nearest_x = x.clamp(rect.x, rect.x + rect.w - 1);
        let nearest_y = y.clamp(rect.y, rect.y + rect.h - 1);
        if in_radius(x - nearest_x, y - nearest_y) {
            dealt += u32::from(shoot::drain(part, damage));
        }
    }
    if dealt > 0 {
        shoot::recompute_vent(boss, arena.raid_size, arena.difficulty);
    }
    let gear_mask = crate::gear::live_mask(arena);
    for (gear, rect) in crate::gear::HITBOXES.iter().enumerate() {
        if gear_mask & (1 << gear) != 0
            && in_radius(x - x.clamp(rect.x, rect.x + rect.w - 1), y - y.clamp(rect.y, rect.y + rect.h - 1))
        {
            dealt += u32::from(crate::gear::damage(arena, gear, damage));
        }
    }
    if boss.vent_open == 1 && in_radius(x - CORE_X, y - CORE_Y) {
        dealt += u32::from(shoot::drain(&mut boss.core_hp, damage));
        if boss.core_hp == 0 {
            arena.end_fight(OUTCOME_WIN);
        }
    }
    for bolt in &mut arena.bullets {
        if bolt.active == BULLET_ACTIVE
            && in_radius(
                i32::from(slot.x) - i32::from(bolt.x),
                i32::from(slot.y) - i32::from(bolt.y),
            )
        {
            bolt.active = BULLET_FREE;
        }
    }
    slot.damage_dealt = slot.damage_dealt.saturating_add(dealt);
    event(slot, 3);
    Ok(())
}

fn bless(
    arena: &Arena,
    boss: &Boss,
    slot: &mut PlayerSlot,
    gift: u8,
    second: bool,
) -> ProgramResult {
    let broken = boss
        .parts
        .iter()
        .zip(&boss.parts_max)
        .filter(|(hp, max)| **hp == 0 && **max > 0)
        .count();
    let claimed = slot.gifts_event & 15;
    let eligible = if second {
        claimed & 3 != 0 && claimed & 12 == 0 && broken >= 3 + usize::from(arena.difficulty)
    } else {
        claimed == 0 && broken >= 1
    };
    if !eligible || slot.damage_dealt == 0 {
        return Err(HeartrotError::NotCharged.into());
    }
    let shift = if second { 2 } else { 0 };
    slot.gifts_event |= gift << shift;
    match gift {
        VITALITY => {
            slot.hp_max = slot.hp_max.saturating_add(24);
            slot.hp = slot.hp.saturating_add(24).min(slot.hp_max);
        }
        RESONANCE => charge(slot, 50),
        _ => {}
    }
    Ok(())
}

fn action(
    arena: &mut Arena,
    boss: &mut Boss,
    slot: &mut PlayerSlot,
    id: u8,
    incarnation: u16,
    now: u32,
) -> ProgramResult {
    if arena.phase != PHASE_FIGHTING || incarnation != arena.incarnation {
        return Err(HeartrotError::WrongPhase.into());
    }
    if slot.zone != ZONE_ARENA {
        return Err(HeartrotError::WrongZone.into());
    }
    if slot.hp == 0 {
        return Err(HeartrotError::PlayerDead.into());
    }
    match id {
        0 => {
            if slot.dodge_state != 0 {
                return Err(HeartrotError::RateLimited.into());
            }
            player::dash(slot, now);
            slot.dodge_state = DODGE_TICKS;
            event(slot, 1);
            Ok(())
        }
        1 => heartburst(arena, boss, slot),
        2..=4 => bless(arena, boss, slot, id - 1, false),
        5..=7 => bless(arena, boss, slot, id - 4, true),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

pub fn process(program_id: &Address, accounts: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let &[seat, id, lo, hi] = data else {
        return Err(ProgramError::InvalidInstructionData);
    };
    if id > 10 {
        return Err(ProgramError::InvalidInstructionData);
    }
    shoot::with_seat(
        program_id,
        accounts,
        seat,
        |arena, boss, roster, arena_key| {
            assert_pda_at_bump(
                arena_key,
                &[SEED_ARENA, &arena.arena_id.to_le_bytes()],
                program_id,
                arena.bump,
            )?;
            let incarnation = u16::from_le_bytes([lo, hi]);
            if id>=8 { return crate::forge::action(arena,roster,usize::from(seat),id,incarnation); }
            let slot=&mut roster.slots[usize::from(seat)];
            let origin=(slot.x,slot.y);
            let now = if id == 0 {
                Clock::get()?.slot as u32
            } else {
                0
            };
            action(arena, boss, slot, id, incarnation, now)?;
            if id==0 && crate::forge::relic(arena,usize::from(seat))==crate::forge::EMBER {
                crate::forge::trail(arena,seat,slot,origin);
            }
            Ok(())
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{N_PARTS, PHASE_SETTLING};
    use bytemuck::Zeroable;

    fn fight() -> (Arena, Boss, PlayerSlot) {
        let mut a = Arena::zeroed();
        a.phase = PHASE_FIGHTING;
        a.incarnation = 4;
        a.tick = 40;
        let mut b = Boss::zeroed();
        b.x = 480;
        b.y = 300;
        b.parts = [100; N_PARTS];
        b.parts_max = b.parts;
        b.core_hp = 100;
        b.core_hp_max = 100;
        let mut s = PlayerSlot::zeroed();
        s.zone = ZONE_ARENA;
        s.x = 480;
        s.y = 430;
        s.hp = 100;
        s.hp_max = 100;
        (a, b, s)
    }

    #[test]
    fn only_real_hits_build_streaks_and_one_dodge_absorbs_two_crank_ticks() {
        let (mut a, mut b, mut s) = fight();
        for i in 0..6 {
            record_shot(&mut s, true, 100 + i * 8, 92 + i * 8);
        }
        assert_eq!((s.hit_streak, s.raid_charge), (6, 100));
        record_shot(&mut s, false, 150, 140);
        assert_eq!(s.hit_streak, 0);
        s.raid_charge = 0;
        action(&mut a, &mut b, &mut s, 0, 4, 500).unwrap();
        assert_eq!(s.last_move_tick, 500);
        assert_eq!((s.gifts_event >> 4) & 3, 1);
        assert_eq!(
            action(&mut a, &mut b, &mut s, 0, 4, 501).unwrap_err(),
            HeartrotError::RateLimited.into()
        );
        assert!(guard_hit(&mut s));
        assert!(guard_hit(&mut s));
        assert_eq!(s.raid_charge, 32);
        assert_eq!((s.gifts_event >> 4) & 3, 2);
        after_tick(&mut s, 151);
        assert!(guard_hit(&mut s));
        after_tick(&mut s, 152);
        assert!(!guard_hit(&mut s));
        for tick in 153..169 {
            after_tick(&mut s, tick);
        }
        assert_eq!(s.dodge_state, 0);
        record_shot(&mut s, true, 170, 120);
        s.last_shot_tick = 170;
        after_tick(&mut s, 170 + STREAK_TICKS + 1);
        assert_eq!(s.hit_streak, 0);
    }

    #[test]
    fn only_contributors_can_claim_two_blessings_at_the_selected_tier_milestones() {
        for difficulty in 0..=2 {
            let (mut a, mut b, mut s) = fight();
            a.difficulty = difficulty;
            b.parts[0] = 0;
            assert!(action(&mut a, &mut b, &mut s, 4, 4, 0).is_err());
            s.damage_dealt = 10;
            let awaiting = action(&mut a, &mut b, &mut s, 4, 3, 0).unwrap_err();
            assert_eq!(awaiting, HeartrotError::WrongPhase.into());
            action(&mut a, &mut b, &mut s, 4, 4, 0).unwrap();
            assert_eq!((s.blessing_ranks(RESONANCE), s.raid_charge), (1, 50));
            for hp in &mut b.parts[..(2 + difficulty) as usize] {
                *hp = 0;
            }
            assert!(action(&mut a, &mut b, &mut s, 6, 4, 0).is_err());
            b.parts[(2 + difficulty) as usize] = 0;
            // A retried rank-I claim must not consume the now-open second rank.
            assert!(action(&mut a, &mut b, &mut s, 4, 4, 0).is_err());
            assert_eq!((s.blessing_ranks(RESONANCE), s.raid_charge), (1, 50));
            action(&mut a, &mut b, &mut s, 6, 4, 0).unwrap();
            assert_eq!((s.hp, s.hp_max, s.blessing_ranks(VITALITY)), (124, 124, 1));
            assert!(action(&mut a, &mut b, &mut s, 4, 4, 0).is_err());
        }
    }

    #[test]
    fn a_shockwave_preserves_distant_bolts_and_closed_core_and_credits_actual_hp() {
        let (mut a, mut b, mut s) = fight();
        assert!(action(&mut a, &mut b, &mut s, 1, 4, 0).is_err());
        a.raid_size = 20;
        a.difficulty = 2;
        s.raid_charge = 100;
        s.gifts_event = RESONANCE;
        a.bullets[0].active = BULLET_ACTIVE;
        a.bullets[0].x = s.x;
        a.bullets[0].y = s.y;
        a.bullets[1].active = BULLET_ACTIVE;
        a.bullets[1].x = s.x + 513;
        a.bullets[1].y = s.y;
        b.parts[0] = 1;
        action(&mut a, &mut b, &mut s, 1, 4, 0).unwrap();
        assert_eq!(a.bullets[0].active, BULLET_FREE);
        assert_eq!(a.bullets[1].active, BULLET_ACTIVE);
        assert_eq!((s.raid_charge, b.core_hp), (0, 100));
        assert_eq!(s.damage_dealt, 1 + (N_PARTS as u32 - 1) * 46);
        assert_eq!((s.gifts_event >> 4) & 3, 3);
        assert!(action(&mut a, &mut b, &mut s, 1, 4, 0).is_err());
        b.parts = [0; N_PARTS];
        b.vent_open = 1;
        b.core_hp = 11;
        s.raid_charge = 100;
        let scored = s.damage_dealt;
        action(&mut a, &mut b, &mut s, 1, 4, 0).unwrap();
        assert_eq!(a.phase, PHASE_SETTLING);
        assert_eq!(s.damage_dealt, scored + 11);
    }

    #[test]
    fn dead_off_field_and_stale_inputs_cannot_spend_meter() {
        let (mut a, mut b, mut s) = fight();
        s.raid_charge = 100;
        s.hp = 0;
        assert_eq!(
            action(&mut a, &mut b, &mut s, 1, 4, 0).unwrap_err(),
            HeartrotError::PlayerDead.into()
        );
        s.hp = 1;
        s.zone = 0;
        assert_eq!(
            action(&mut a, &mut b, &mut s, 1, 4, 0).unwrap_err(),
            HeartrotError::WrongZone.into()
        );
        s.zone = ZONE_ARENA;
        assert_eq!(
            action(&mut a, &mut b, &mut s, 1, 1, 0).unwrap_err(),
            HeartrotError::WrongPhase.into()
        );
        a.phase = PHASE_SETTLING;
        assert!(action(&mut a, &mut b, &mut s, 1, 4, 0).is_err());
        assert_eq!(s.raid_charge, 100);
    }
}
