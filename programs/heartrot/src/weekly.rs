//! A weekly arena's address fixes its Monday UTC week for the whole raid.
use crate::state::{Arena, Players, MAX_SEATS, OUTCOME_WIN, ZONE_ARENA};
use pinocchio::{cpi::{Seed,Signer}, AccountView, Address, ProgramResult, error::ProgramError, sysvars::{clock::Clock, Sysvar}};

pub const FLAG: u64 = 1 << 63;
pub const RECEIPT_SIZE: usize = 33 + MAX_SEATS * 32;
const ENTERED: usize = 120;
const DOWNED: usize = 121;

pub const fn is_weekly(id: u64) -> bool { id & FLAG != 0 }
pub const fn week(id: u64) -> u32 { ((id & !FLAG) >> 32) as u32 }
pub fn forge_first(arena: &Arena) -> bool { is_weekly(arena.arena_id) && arena.affix_seed[0] & 1 != 0 }
pub fn mirrored(arena: &Arena) -> bool { is_weekly(arena.arena_id) && arena.affix_seed[1] & 1 != 0 }
pub fn damage_bonus(arena: &Arena) -> u16 {
    if is_weekly(arena.arena_id) { 1 + u16::from(arena.affix_seed[2] % 4) } else { 0 }
}
pub fn entrants(arena: &Arena) -> u8 { arena.bullets[ENTERED]._pad0 }
pub fn entered(arena: &mut Arena) {
    if arena.raid_combat_version >= 4 {
        arena.bullets[ENTERED]._pad0 = entrants(arena).saturating_add(1);
    }
}
pub fn mark_down(arena: &mut Arena) {
    if arena.raid_combat_version >= 4 { arena.bullets[DOWNED]._pad0 = 1; }
}

pub fn record(program: &Address, payer: &AccountView, receipt: &mut AccountView, system: &AccountView,
    arena: &Arena, roster: &Players) -> ProgramResult {
    if arena.outcome != OUTCOME_WIN || arena.raid_combat_version < 4 { return Ok(()); }
    let mut run = [0u8; 10];
    run[..8].copy_from_slice(&arena.arena_id.to_le_bytes());
    run[8..].copy_from_slice(&arena.incarnation.to_le_bytes());
    let seeds = [b"victory".as_slice(), &run[..]];
    if receipt.data_len() > 0 {
        crate::guards::assert_pda(receipt, &seeds, program)?;
        crate::guards::assert_owned_by(receipt, program)?;
        let data = receipt.try_borrow()?;
        if data.len() != RECEIPT_SIZE || data[..4] != *b"HRV1" || data[4..14] != run {
            return Err(ProgramError::InvalidAccountData);
        }
        return Ok(());
    }
    if system.address() != &pinocchio_system::ID { return Err(ProgramError::IncorrectProgramId); }
    let bump = [crate::guards::assert_pda(receipt, &seeds, program)?];
    crate::guards::assert_owned_by(receipt, &pinocchio_system::ID)?;
    let signing = [Seed::from(seeds[0]), Seed::from(seeds[1]), Seed::from(&bump[..])];
    pinocchio_system::create_account_with_minimum_balance_signed(receipt, RECEIPT_SIZE, program, payer, None, &[Signer::from(&signing[..])])?;
    let mut data = receipt.try_borrow_mut()?;
    data[..4].copy_from_slice(b"HRV1");
    data[4..14].copy_from_slice(&run);
    data[14] = arena.difficulty;
    data[15] = entrants(arena).max(arena.raid_size).max(1);
    data[16..20].copy_from_slice(&week(arena.arena_id).to_le_bytes());
    data[20..24].copy_from_slice(&arena.tick.to_le_bytes());
    data[24] = u8::from(arena.bullets[DOWNED]._pad0 == 0 && !roster.slots.iter().any(|p| p.deaths > 0));
    data[25..33].copy_from_slice(&Clock::get()?.slot.to_le_bytes());
    for (seat, slot) in roster.slots.iter().enumerate() {
        if slot.zone == ZONE_ARENA && slot.session_pubkey != [0;32] {
            data[33 + seat*32..65 + seat*32].copy_from_slice(&slot.identity);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;
    #[test]
    fn a_week_survives_rollover_and_leavers_cannot_erase_participation() {
        let id = FLAG | (2971 << 32) | 42;
        assert_eq!(week(id), week(id + 10000));
        assert_ne!(week(id), week(id + (1 << 32)));
        let mut a = Arena::zeroed();
        a.raid_combat_version = 4;
        a.arena_id = id;
        entered(&mut a); entered(&mut a); mark_down(&mut a);
        assert_eq!((entrants(&a),a.bullets[DOWNED]._pad0), (2,1));
        a.affix_seed[..3].copy_from_slice(&[1,1,3]);
        assert!(forge_first(&a) && mirrored(&a));
        assert_eq!(damage_bonus(&a),4);
    }
}
