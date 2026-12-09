//! The treasury opens the muster and schedules authenticated boss ticks on the ER.
//! Settlement cancels the task before committing the match back to the base layer.
//! The leaderboard write uses the committed result and is idempotent across retries.

use ephemeral_rollups_pinocchio::{
    consts::{MAGIC_ACCOUNT_VAULT_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID},
    crank::hydra::{ephemeral, find_ephemeral_crank_pda, CreateArgs},
    instruction::commit_and_undelegate_accounts,
};
use hydra_api::instruction::{
    SchedMeta, ScheduledIx, CREATE_FIXED_PREFIX_LEN, CREATE_IX_HEADER_LEN,
};
use pinocchio::{
    cpi::{Seed, Signer},
    error::ProgramError,
    sysvars::{clock::Clock, instructions::INSTRUCTIONS_ID, Sysvar},
    AccountView, Address, ProgramResult,
};

use crate::error::HeartrotError;
use crate::guards::{
    assert_any_raider, assert_owned_by, assert_pda, assert_signer, assert_writable,
};
// The single deploy-time treasury key, declared once in `handlers::init`. It is imported
// rather than re-declared here on purpose: a second copy is a second thing to fill in at
// deploy time, and forgetting one half bricks either arena creation or result recording
// with nothing failing to compile.
use crate::handlers::init::TREASURY;
use crate::state::{
    load, load_mut, Arena, Leaderboard, LeaderboardEntry, Players, ENRAGE_TICKS, LEADERBOARD_CAP,
    MUSTER_TICKS, OUTCOME_UNDECIDED, PHASE_MUSTERING, PHASE_SETTLED, ROLL_TIMEOUT_TICKS, SEED_BOSS,
    SEED_ARENA, SEED_LEADERBOARD, SEED_PLAYERS,
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// `Crank11111111111111111111111111111111111111`, the ER's native crank builtin.
///
/// Written as raw bytes rather than base58: the crank program id is not exported by
/// `ephemeral-rollups-pinocchio`, and `pinocchio-pubkey` cannot be added because its
/// latest release pins `pinocchio ^0.9` and would drag a second, semver-incompatible
/// pinocchio into the tree. Round-tripped against base58 when it was written.
pub const CRANK_PROGRAM_ID: Address = Address::new_from_array([
    3, 9, 115, 187, 171, 86, 176, 95, 66, 206, 3, 79, 119, 118, 67, 48, 79, 137, 61, 97, 116, 104,
    235, 217, 161, 243, 44, 64, 0, 0, 0, 0,
]);

/// Seed of the PDA the ER signs crank instructions with:
/// `find_program_address([CRANK_SIGNER_SEED, task_authority], CRANK_PROGRAM_ID)`.
pub const CRANK_SIGNER_SEED: &[u8] = b"crank-executor";

/// Scheduled instruction discriminator, shared by both generations of crank.
pub const IX_BOSS_TICK: u8 = 8;

/// Positive IDs identify legacy Magic tasks. This sentinel selects the Hydra verifier.
pub const HYDRA_TASK_ID: i64 = -1;

/// The routed devnet ERs produce 10 ms slots. Hydra schedules in slots.
const TICK_INTERVAL_SLOTS: u64 = crate::state::TICK_MS.div_ceil(crate::state::SLOT_MS) as u64;
const TICK_ITERATIONS: u64 = (MUSTER_TICKS + ENRAGE_TICKS + crate::ossuary::FLOOR_TICKS + crate::forge::FLOOR_TICKS + crate::ossuary::REVEAL_TICKS + ROLL_TIMEOUT_TICKS) as u64;
const _: () = assert!(TICK_ITERATIONS >= (crate::ossuary::FLOOR_TICKS + crate::ossuary::REVEAL_TICKS + ENRAGE_TICKS + ROLL_TIMEOUT_TICKS) as u64);
const _: () = assert!(TICK_ITERATIONS >= (MUSTER_TICKS + ENRAGE_TICKS + ROLL_TIMEOUT_TICKS) as u64);
const TICK_META_COUNT: usize = 4;
const TICK_DATA_LEN: usize = 1;
const SCHEDULE_BUF_LEN: usize = 1 + CREATE_FIXED_PREFIX_LEN + CREATE_IX_HEADER_LEN
    + TICK_META_COUNT * hydra_api::SERIALIZED_META_SIZE + TICK_DATA_LEN;
/// Refundable at cancellation. The scheduled template becomes a sysvar-format instruction
/// region in Hydra's crank account; its storage format differs from the Create wire.
pub(super) const CRANK_RENT: u64 = ephemeral_rollups_pinocchio::magic_accounts::rent(
    hydra_api::state::crank_account_size(hydra_api::state::region_len_for(TICK_META_COUNT, TICK_DATA_LEN)) as u32
);

/// Verify the complete account tuple even when an exhausted task has already been closed.
fn hydra_accounts<'a>(
    arena: &AccountView,
    accounts: &'a [AccountView],
) -> Result<(&'a AccountView, &'a AccountView), ProgramError> {
    let [crank, vault, hydra_program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if hydra_program.address() != &hydra_api::ephemeral::ID
        || vault.address() != &MAGIC_ACCOUNT_VAULT_ID
    {
        return Err(ProgramError::IncorrectProgramId);
    }
    if crank.address() != &arena_crank_address(arena.address()) {
        return Err(ProgramError::InvalidSeeds);
    }
    assert_writable(vault)?;
    assert_writable(crank)?;
    Ok((crank, vault))
}

/// The delegated arena sponsors its own task and receives its rent refund at settlement.
/// The operator treasury can authorize the lifecycle while remaining a base-layer wallet.
pub(super) fn arena_crank_address(arena: &Address) -> Address {
    find_ephemeral_crank_pda(arena.as_array(), arena.as_array()).0
}

fn with_arena_signer(
    arena: &AccountView,
    invoke: impl FnOnce(&[Signer]) -> ProgramResult,
) -> ProgramResult {
    let (id, bump) = {
        let data = arena.try_borrow()?;
        let state = load::<Arena>(&data)?;
        (state.arena_id.to_le_bytes(), [state.bump])
    };
    let seeds = [Seed::from(SEED_ARENA), Seed::from(&id[..]), Seed::from(&bump[..])];
    invoke(&[Signer::from(&seeds[..])])
}

/// Start the muster and arm its tick atomically. At least one raider through the gate
/// is required before the treasury may start the raid.
pub fn begin_muster(program_id: &Address, accounts: &mut [AccountView]) -> ProgramResult {
    let [payer, arena, boss, players, magic_program, hydra @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    assert_signer(payer)?;
    if magic_program.address() != &MAGIC_PROGRAM_ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    check_match_accounts(program_id, arena, boss, players)?;
    assert_writable(arena)?;
    assert_writable(boss)?;
    assert_writable(players)?;
    assert_any_raider(load::<Players>(&players.try_borrow()?)?)?;
    let (crank, vault) = hydra_accounts(arena, hydra)?;
    {
        let mut data = arena.try_borrow_mut()?;
        let state = load_mut::<Arena>(&mut data)?;
        if payer.address().as_array() != &state.crank_authority {
            return Err(HeartrotError::NotArenaAuthority.into());
        }
        state.try_set_phase(PHASE_MUSTERING)?;
        if state.raid_combat_version >= 2 {
            state.fight_at_tick = 0;
            state.enrage_at_tick = state.tick.saturating_add(crate::ossuary::FLOOR_TICKS + if state.raid_combat_version >= crate::forge::VERSION { crate::forge::FLOOR_TICKS } else { 0 });
        } else {
            state.fight_at_tick = state.tick.saturating_add(MUSTER_TICKS);
        }
        state.crank_task_id = HYDRA_TASK_ID;
    }

    let metas: [SchedMeta; TICK_META_COUNT] = [
        SchedMeta::writable(arena.address().to_bytes()),
        SchedMeta::writable(boss.address().to_bytes()),
        SchedMeta::writable(players.address().to_bytes()),
        SchedMeta::readonly(INSTRUCTIONS_ID.to_bytes()),
    ];
    let tick = ScheduledIx {
        program_id: program_id.to_bytes(),
        metas: &metas,
        data: &[IX_BOSS_TICK],
    };
    let args = CreateArgs {
        seed: arena.address().to_bytes(),
        authority: arena.address().to_bytes(),
        start_slot: Clock::get()?.slot.saturating_add(TICK_INTERVAL_SLOTS),
        interval_slots: TICK_INTERVAL_SLOTS,
        remaining: TICK_ITERATIONS,
        priority_tip: 0,
        cu_limit: 400_000,
        scheduled: &[tick],
    };
    with_arena_signer(arena, |signers| {
        ephemeral::create::<SCHEDULE_BUF_LEN>(arena, crank, vault, magic_program, &args, signers)
    })
}

pub(super) fn cancel_hydra(
    arena: &AccountView,
    magic_program: &AccountView,
    hydra: &[AccountView],
) -> ProgramResult {
    let (crank, vault) = hydra_accounts(arena, hydra)?;
    if crank.data_len() == 0 && crank.lamports() == 0 {
        return Ok(());
    }
    with_arena_signer(arena, |signers| {
        ephemeral::cancel(arena, crank, arena, vault, magic_program, signers)
    })
}

// ---------------------------------------------------------------------------
// settle — disarm, commit, undelegate
// ---------------------------------------------------------------------------

/// End the match: stamp `PHASE_SETTLED`, cancel the crank, then commit and undelegate the
/// three delegated accounts in one intent. Sent to the **ER**.
///
/// The cancel is not a separate instruction. A task still armed when its accounts leave
/// the ER fires into accounts it can no longer write, burns its ten retries against
/// `InvalidWritableAccount` and lands in `failed_tasks` with no way to resume — so the
/// only safe ordering is cancel-then-commit, and putting the two in one instruction is
/// what makes that ordering structural instead of a rule the caller has to remember.
///
/// Magic Actions are deliberately not used to chain the leaderboard write. A failing
/// `BaseAction` can be *removed* from the transaction strategy and the commit retried
/// without it, so "the commit landed" is not proof the action ran. Once the leaderboard
/// write has to be idempotent and independently reconciled anyway, the action buys a
/// saved round trip in exchange for a delegated fee-payer PDA, a `magic_fee_vault`, a
/// delegation record, a lamports top-up path, an undocumented `is_signer` workaround and
/// an `IllegalOwner` trap. Two transactions instead.
///
/// Accounts:
/// 0. `payer` — treasury signer; must equal `Arena.crank_authority`
/// 1. `arena` — writable, committed; also stands in as the cancel's `task_context`
/// 2. `boss` — writable, committed
/// 3. `players` — writable, committed
/// 4. `magic_context` — writable
/// 5. `magic_program`
///
/// Hydra accounts at indices 6–8 include the crank (writable), vault (writable), and program (readonly) for a Hydra match.
pub fn settle(program_id: &Address, accounts: &mut [AccountView]) -> ProgramResult {
    let [payer, arena, boss, players, magic_context, magic_program, hydra @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };

    assert_signer(payer)?;
    if magic_program.address() != &MAGIC_PROGRAM_ID || magic_context.address() != &MAGIC_CONTEXT_ID
    {
        return Err(ProgramError::IncorrectProgramId);
    }
    assert_writable(magic_context)?;
    check_match_accounts(program_id, arena, boss, players)?;
    assert_writable(arena)?;
    assert_writable(boss)?;
    assert_writable(players)?;

    let task_id = {
        let mut arena_data = arena.try_borrow_mut()?;
        let state = load_mut::<Arena>(&mut arena_data)?;
        if payer.address().as_ref() != state.crank_authority.as_slice() {
            return Err(HeartrotError::NotArenaAuthority.into());
        }
        // Which phases may settle is `PHASE_EDGES`'s to say, not this handler's, and
        // routing through `try_set_phase` is what buys the second refusal this
        // instruction needs. One absence does the work:
        //
        // - `LOBBY → SETTLED`: an arena never fought was never delegated with players in
        //   it and has nothing to record.
        //
        // `ROLLING → SETTLED` used to be a second absence, on the commit-during-fulfilment
        // hazard, and the advice was to wait `ROLL_TIMEOUT_TICKS` for `boss_tick` to
        // abandon the roll back to `SETTLING`. That advice was wrong in the case it
        // mattered: `abandon_roll`'s timeout is measured against `arena.tick`, and `tick`
        // is advanced only by `boss_tick`, so a crank that died inside the roll window
        // froze the clock its own timeout is read off and the wait never ended. The edge
        // is legal now (see `PHASE_EDGES`), which makes this handler accept it too — the
        // same `crank_authority` gate above, and a bounded hazard on the other side: the
        // oracle retries for the request's 240-slot TTL and `consume_roll` returns `Ok` on
        // every rejection path, so a callback landing on a `SETTLED` arena is dropped
        // rather than looped.
        //
        // `FIGHTING → SETTLED` stays legal on purpose: it is the dead-crank recovery
        // path, the only way a match whose task died can ever end. That is also why
        // `MatchNotOver` is *not* raised here — "the match is still running" is not a fact
        // this program can establish, since a stalled crank and a healthy one look
        // identical on chain. The Worker samples `tick` twice to tell them apart.
        //
        // `outcome` is deliberately left alone. A `FIGHTING` arena settled by this path
        // keeps `OUTCOME_UNDECIDED`, which is the honest record: the fight was cut short
        // by an operator, not won, wiped or timed out. Writing a result here would be
        // inventing one.
        state.try_set_phase(PHASE_SETTLED)?;
        state.crank_task_id
    };

    if task_id == HYDRA_TASK_ID {
        cancel_hydra(arena, magic_program, hydra)?;
    } else if task_id > 0 {
        // Existing positive IDs were armed with the legacy Magic111 scheduler.
        #[allow(deprecated)]
        ephemeral_rollups_pinocchio::crank::CancelCrankCpi {
            authority: *payer,
            task_context: *arena,
            magic_program: *magic_program,
            crank_id: task_id,
        }
        .invoke()?;
    } else {
        return Err(ProgramError::InvalidAccountData);
    }

    let committee = [*arena, *boss, *players];
    commit_and_undelegate_accounts(payer, &committee, magic_context, magic_program, None, None)
}

// ---------------------------------------------------------------------------
// write_leaderboard — base layer, idempotent
// ---------------------------------------------------------------------------

/// Record the match on the base layer, after the ER commit has confirmed.
///
/// Idempotency is required, not a nicety. `GetCommitmentSignature` *throws* on every
/// failure path, and a throw means "unknown, retry" — never "failed" — so the settle
/// route is retried by design and this instruction can legitimately run twice for one
/// match. Without the `(arena_id, incarnation)` guard a retry duplicates twenty rows.
///
/// Accounts:
/// 0. `payer` — the treasury, signer. Checked against [`TREASURY`], not against the
///    arena's own `crank_authority`: the ring is a singleton and the arena is not.
/// 1. `leaderboard` — writable, `[b"leaderboard"]`, never delegated
/// 2. `arena` — read; undelegated and owned by us again by now
/// 3. `players` — read
pub fn write_leaderboard(program_id: &Address, accounts: &mut [AccountView]) -> ProgramResult {
    let [payer, leaderboard, arena, players, remaining @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };

    assert_signer(payer)?;
    // The program-wide gate, and the only one that matters here. Everything below merely
    // proves the *rows* are well formed; this is what proves the writer is allowed to add
    // rows at all. `Arena.crank_authority` alone cannot do it: `init_arena` is
    // treasury-gated, but it takes `crank_authority` from the tag-1 argument block rather
    // than from the payer, so an arena can legitimately name an authority that is not the
    // treasury — and the ring is a program-wide singleton that such an authority must not
    // be able to fill with twenty rows of its choosing. The frozen layout has no spare
    // bytes to hold an admin key on the account itself, so the gate is this constant.
    if payer.address() != &TREASURY {
        return Err(HeartrotError::NotTreasury.into());
    }

    assert_owned_by(leaderboard, program_id)?;
    assert_writable(leaderboard)?;
    assert_pda(leaderboard, &[SEED_LEADERBOARD], program_id)?;

    let arena_key = *arena.address();
    assert_owned_by(arena, program_id)?;
    assert_owned_by(players, program_id)?;
    assert_pda(players, &[SEED_PLAYERS, arena_key.as_ref()], program_id)?;

    let arena_data = arena.try_borrow()?;
    let arena_state = load::<Arena>(&arena_data)?;
    // Kept alongside the treasury check rather than replaced by it: it is what stops the
    // treasury recording a match some other authority ran.
    if payer.address().as_ref() != arena_state.crank_authority.as_slice() {
        return Err(HeartrotError::NotArenaAuthority.into());
    }
    // Only a settled match has a result. A mid-flight arena would record damage totals
    // that are still moving. `MatchNotOver` rather than `WrongPhase` because this is the
    // one place the condition is decidable: `PHASE_SETTLED` is written by `settle` itself,
    // so anything else here means the settlement has not happened yet.
    if arena_state.phase != PHASE_SETTLED {
        return Err(HeartrotError::MatchNotOver.into());
    }
    // `MUSTERING → SETTLED` (the dead-crank recovery edge) settles an arena that never
    // fought, so `PHASE_SETTLED` no longer implies a result. A row whose outcome is
    // `OUTCOME_UNDECIDED` says nothing and is indistinguishable from an unwritten row's
    // zero, so it must not reach the ring at all.
    if arena_state.raid_combat_version >= 4 && arena_state.outcome == crate::state::OUTCOME_WIN {
        let [receipt, system, ..] = remaining else { return Err(ProgramError::NotEnoughAccountKeys) };
        let already_recorded = receipt.data_len() != 0;
        let data = players.try_borrow()?;
        crate::weekly::record(program_id, payer, receipt, system, arena_state, load::<Players>(&data)?)?;
        if already_recorded { return Ok(()); }
    }
    // Weekly receipts have their own board. Their high-bit IDs must never advance
    // the regular matchmaking cursor.
    if crate::weekly::is_weekly(arena_state.arena_id) { return Ok(()); }
    if arena_state.outcome == OUTCOME_UNDECIDED {
        // ABANDONED, not unfinished: `PHASE_SETTLED` says the settlement happened, and an
        // undecided outcome on a settled arena means the fight was cut short — the last
        // player pressed Exit, or the crank died in the muster. No row is written (the
        // outcome byte would be 0, which is what an unwritten row reads), but the head
        // still moves. Without this the Worker's arena scan, which starts at
        // `last_arena_id`, started at the same dead id forever: on devnet the head sat at
        // 1788266869 while fourteen abandoned raids piled up after it and the only warm
        // room was seventeen ids past it, every join re-walking the gap and each new
        // abandon adding a step, until the scan window would have filled and no join
        // could succeed at all. Refusing here with `MatchNotOver`, as this used to, was
        // what made that unfixable from the Worker.
        let mut lb_data = leaderboard.try_borrow_mut()?;
        let board = load_mut::<Leaderboard>(&mut lb_data)?;
        mark_abandoned(board, arena_state.arena_id, arena_state.incarnation);
        return Ok(());
    }

    let players_data = players.try_borrow()?;
    let roster = load::<Players>(&players_data)?;
    let mut lb_data = leaderboard.try_borrow_mut()?;
    let board = load_mut::<Leaderboard>(&mut lb_data)?;

    append_results(
        board,
        roster,
        arena_state.arena_id,
        arena_state.incarnation,
        arena_state.outcome,
    );
    Ok(())
}

/// Append one row per occupied seat to the ring, unless this exact match was the last
/// thing written. Returns whether anything was written, which is what the test asserts.
///
/// Split out from [`write_leaderboard`] only so the ring arithmetic and the idempotency
/// guard can be exercised without a runtime: an off-by-one in the cursor silently
/// overwrites live history, which is not a defect a devnet run would surface.
///
/// `outcome` is the *match's* result (`Arena.outcome`) and `survived` is the *seat's*.
/// Both are stored because neither implies the other: an enrage leaves survivors, and a
/// win leaves corpses. Passed in rather than read from an `Arena` here so this stays a
/// pure function over the two accounts it actually writes.
fn append_results(
    board: &mut Leaderboard,
    roster: &Players,
    arena_id: u64,
    incarnation: u16,
    outcome: u8,
) -> bool {
    if board.last_arena_id == arena_id && board.last_incarnation == incarnation {
        return false;
    }

    let mut wrote = false;
    for slot in roster.slots.iter() {
        // Occupancy is derived from the session key, per the layout contract — there is
        // no occupancy flag on the slot to disagree with it.
        if slot.session_pubkey == [0u8; 32] {
            continue;
        }
        let cursor = (board.next as usize) % LEADERBOARD_CAP;
        board.entries[cursor] = LeaderboardEntry {
            arena_id,
            identity: slot.identity,
            damage_dealt: slot.damage_dealt,
            incarnation,
            survived: u8::from(slot.hp != 0),
            outcome,
        };
        board.next = ((cursor + 1) % LEADERBOARD_CAP) as u32;
        board.total_written = board.total_written.saturating_add(1);
        wrote = true;
    }

    // Only a settle that actually appended rows claims the idempotency key. **Do not
    // hoist this out of the `if`.** The key is a single global slot, so an unconditional
    // stamp lets a seatless arena — one whose seats were never claimed, which has nothing
    // to record — overwrite a different match's key; that match's legitimate retry then
    // matches nothing, is treated as a duplicate, and its rows are dropped for good.
    // Observed on devnet, not theorised. A zero-row settle needs no key of its own:
    // replaying it appends nothing either way, so it is already idempotent by having no
    // effect at all, and leaving the previous match's key standing is what keeps *that*
    // match's retry a no-op.
    if wrote {
        board.last_arena_id = arena_id;
        board.last_incarnation = incarnation;
    }
    wrote
}

/// Move the head past an abandoned match without writing a row.
///
/// Stamps the same `(last_arena_id, last_incarnation)` pair `append_results` uses as its
/// idempotency key, and that is a deliberate, bounded compromise: the account has no
/// spare aligned 8 bytes for a separate cursor (5 B of padding at 3 and 6 B at 26), and
/// the head is the one thing the scan reads. The cost is the interleaving
/// `append_results`'s comment warns about — a recorded match's *retry* landing after an
/// abandon has moved the key would append its rows a second time. That needs the
/// record's HTTP response to be lost and a different raid to be abandoned inside the
/// retry window, and it duplicates leaderboard rows rather than losing them. Accepted,
/// because the alternative was a join path that stopped working after ~76 abandons.
fn mark_abandoned(board: &mut Leaderboard, arena_id: u64, incarnation: u16) {
    board.last_arena_id = arena_id;
    board.last_incarnation = incarnation;
}

// ---------------------------------------------------------------------------
// Shared account checks
// ---------------------------------------------------------------------------

/// The three delegated accounts, checked together because both ER instructions in this
/// module need the same three facts about them.
///
/// `Boss` and `Players` are bound to the **address** of the `Arena` that was passed, not
/// to an `arena_id`. That is what stops a caller pairing a throwaway arena they control
/// with the real boss and roster: a forged arena can only ever reach its own children.
/// The arena itself needs no seed check — owner, discriminator and the
/// `crank_authority` signer comparison already confine it.
fn check_match_accounts(
    program_id: &Address,
    arena: &AccountView,
    boss: &AccountView,
    players: &AccountView,
) -> Result<(), ProgramError> {
    assert_owned_by(arena, program_id)?;
    assert_owned_by(boss, program_id)?;
    assert_owned_by(players, program_id)?;

    let arena_key = arena.address();
    assert_pda(boss, &[SEED_BOSS, arena_key.as_ref()], program_id)?;
    assert_pda(players, &[SEED_PLAYERS, arena_key.as_ref()], program_id)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{
        DISC_LEADERBOARD, DISC_PLAYERS, LAYOUT_VERSION, OUTCOME_ENRAGE, OUTCOME_WIN,
    };
    use bytemuck::Zeroable;

    fn roster(occupied: usize) -> Players {
        let mut p = Players::zeroed();
        p.discriminator = DISC_PLAYERS;
        p.version = LAYOUT_VERSION;
        for (i, slot) in p.slots.iter_mut().enumerate().take(occupied) {
            slot.session_pubkey = [(i as u8) + 1; 32];
            slot.identity = [(i as u8) + 100; 32];
            slot.damage_dealt = 1_000 + i as u32;
            slot.hp = if i % 2 == 0 { 10 } else { 0 };
        }
        p
    }

    fn board() -> Leaderboard {
        let mut b = Leaderboard::zeroed();
        b.discriminator = DISC_LEADERBOARD;
        b.version = LAYOUT_VERSION;
        b
    }

    /// The crank is armed once and can never be topped up, so the one way this number is
    /// wrong is a raid that goes inert mid-fight with nothing failing anywhere: the task
    /// simply stops being replayed, `arena.tick` stops advancing, and every timeout that
    /// would have recovered the match is measured in ticks that no longer happen.
    ///
    /// The const-assert above is the real gate — this test is what says *why* out loud,
    /// and what fails audibly if either duration is retuned. Both are relations over
    /// `ticks_for` constants; neither mentions 4,750.
    #[test]
    fn the_crank_outlives_the_longest_possible_match() {
        let match_ticks = (MUSTER_TICKS + ENRAGE_TICKS) as u64;
        assert!(
            TICK_ITERATIONS >= match_ticks,
            "{TICK_ITERATIONS} iterations cannot cover a {match_ticks}-tick match"
        );

        // What the surplus is *for*: a match that runs to enrage still has to be settled,
        // and a settle that went through a VRF request can sit in `ROLLING` for a whole
        // `ROLL_TIMEOUT_TICKS` before `abandon_roll` frees it — all of it on ticks this
        // task has to still be delivering.
        let surplus = TICK_ITERATIONS - match_ticks;
        assert!(
            surplus >= ROLL_TIMEOUT_TICKS as u64,
            "{surplus} spare ticks does not cover the {ROLL_TIMEOUT_TICKS}-tick roll window"
        );
    }

    #[test]
    fn hydra_schedule_is_scoped_to_the_arena_and_sponsor() {
        let arena = Address::new_from_array([2; 32]);
        let address = arena_crank_address(&arena);
        assert_ne!(address, arena_crank_address(&Address::new_from_array([3; 32])));
        assert_ne!(address, find_ephemeral_crank_pda(&[4; 32], arena.as_array()).0);
        assert_eq!(
            TICK_INTERVAL_SLOTS * crate::state::SLOT_MS as u64,
            crate::state::TICK_MS as u64
        );
    }

    /// The three ways this write goes wrong in production: a retried settle duplicating
    /// twenty rows, the ring cursor walking off the end, and unclaimed seats being
    /// recorded as players.
    #[test]
    fn leaderboard_write_is_idempotent_and_wraps() {
        let mut b = board();
        let p = roster(3);

        assert!(append_results(&mut b, &p, 7, 2, OUTCOME_WIN));
        assert_eq!(b.next, 3);
        assert_eq!(b.total_written, 3);
        assert_eq!(b.entries[0].identity, [100u8; 32]);
        assert_eq!(b.entries[0].survived, 1);
        assert_eq!(b.entries[1].survived, 0);
        // Seat 3 was never claimed, so it is not a row.
        assert_eq!(b.entries[3].arena_id, 0);

        // The retry the settle route is designed to perform.
        assert!(!append_results(&mut b, &p, 7, 2, OUTCOME_WIN));
        assert_eq!(b.next, 3);
        assert_eq!(b.total_written, 3);

        // A different incarnation of the same arena is a different match.
        assert!(append_results(&mut b, &p, 7, 3, OUTCOME_WIN));
        assert_eq!(b.next, 6);

        // Wrap: fill to the last slot, then one more match must land at index 0 without
        // running off the end of `entries`.
        b.next = (LEADERBOARD_CAP - 1) as u32;
        assert!(append_results(&mut b, &roster(2), 8, 1, OUTCOME_WIN));
        assert_eq!(b.next, 1);
        assert_eq!(b.entries[LEADERBOARD_CAP - 1].arena_id, 8);
        assert_eq!(b.entries[0].arena_id, 8);
        assert_eq!(b.last_arena_id, 8);
        assert_eq!(b.last_incarnation, 1);
    }

    /// F1: the permanent record must tell a victory from a defeat. Before the `outcome`
    /// byte, an enrage that left survivors and a win produced byte-identical rows, so
    /// eight of the ten rows already on devnet say `survived: true` and cannot be read.
    /// `survived` stays per-seat: seat 0 lives through both matches, and that is not what
    /// distinguishes them.
    #[test]
    fn an_abandoned_match_moves_the_head_and_writes_no_row() {
        let mut b = Leaderboard::zeroed();
        let p = roster(2);
        assert!(append_results(&mut b, &p, 7, 1, OUTCOME_WIN));
        assert_eq!((b.last_arena_id, b.last_incarnation, b.total_written), (7, 1, 2));
        mark_abandoned(&mut b, 9, 1);
        assert_eq!((b.last_arena_id, b.last_incarnation), (9, 1), "the head follows the abandon");
        assert_eq!(b.total_written, 2, "and nothing was written for it");
        assert_eq!(b.next, 2);
    }

    #[test]
    fn win_and_enrage_rows_differ() {
        let mut b = board();
        let p = roster(2);

        assert!(append_results(&mut b, &p, 7, 1, OUTCOME_WIN));
        assert!(append_results(&mut b, &p, 8, 1, OUTCOME_ENRAGE));

        assert_eq!(b.entries[0].outcome, OUTCOME_WIN);
        assert_eq!(b.entries[2].outcome, OUTCOME_ENRAGE);
        assert_ne!(
            bytemuck::bytes_of(&b.entries[0])[8..],
            bytemuck::bytes_of(&b.entries[2])[8..],
            "a win row and an enrage row must not be byte-identical past the arena id"
        );
        // The survivor flag is the seat's fact and is unchanged by the match's.
        assert_eq!(b.entries[0].survived, 1);
        assert_eq!(b.entries[2].survived, 1);
    }

    /// F7, observed on devnet: a seatless arena's settle stamped the idempotency key over
    /// a concurrently-settling match's, and that match's legitimate retry was then dropped
    /// as a duplicate. A settle that writes nothing must claim nothing.
    #[test]
    fn zero_row_settle_does_not_steal_the_idempotency_key() {
        let mut b = board();

        assert!(append_results(&mut b, &roster(2), 7, 1, OUTCOME_WIN));
        // The seatless arena: no session key, so no rows.
        assert!(!append_results(&mut b, &roster(0), 9, 1, OUTCOME_ENRAGE));
        assert_eq!(b.last_arena_id, 7);
        assert_eq!(b.last_incarnation, 1);
        assert_eq!(b.total_written, 2);

        // Match 7's retry is still recognised as the duplicate it is.
        assert!(!append_results(&mut b, &roster(2), 7, 1, OUTCOME_WIN));
        assert_eq!(b.next, 2);
        assert_eq!(b.total_written, 2);
    }
}
