//! P06 deterministic movement, reach, collision and action-point costs.
//!
//! Durable anchors are integer ground tiles; rendered positions use integer
//! hundredths of a tile and heights use eighths. Spatial intents carry a start
//! anchor revision, run-length encoded directions (cap 64 steps) and an action
//! at a target tile. Validation is pure and atomic: a rejected intent spends no
//! action points, moves no anchor and leaves the game/inventory untouched.
//!
//! Wire note: the route metadata is the proposed P06 extension from
//! `docs/protocol-v2.md`; P02 fixture version 1 action tags are unchanged.
//! Wired into `rules/v2/mod.rs` by P16 (uncompiled/unrun; full reducer wiring
//! requires a reviewed protocol revision). This file never performs a full A*
//! search during contract replay.

use super::codec::V2Action;
use super::profile::{Profile, ProfileType};
use super::reference::to_v1_action;
use crate::game::{Game, Realm};
use crate::terrain::{tile, R};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_ROUTE_STEPS: usize = 64;
pub const ORTH_COST: i32 = 100;
pub const DIAG_COST: i32 = 142;
pub const WATER_MULTIPLIER: i32 = 2;
pub const BRIDGE_MULTIPLIER: i32 = 1;
pub const MAX_HEIGHT_DELTA: i32 = 4;
pub const REACH_UNITS: i64 = 222;
pub const REACH_SQ: i128 = 222 * 222;
pub const MAX_ACTION_POINTS: i32 = 3200;
pub const ACTION_COST: i32 = 100;
pub const REST_REFILL: i32 = 1600;
pub const STEWARD_TICK_MS: u64 = 250;
pub const STEWARD_REFILL_PER_TICK: i32 = 100;
pub const STEWARD_BURST: i32 = 800;
pub const SPAWN_X: i32 = 0;
pub const SPAWN_Z: i32 = 8;
pub const SPAWN_TILE: Tile = Tile {
    x: SPAWN_X,
    z: SPAWN_Z,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Tile {
    pub x: i32,
    pub z: i32,
}

impl Tile {
    pub fn new(x: i32, z: i32) -> Self {
        Self { x, z }
    }
    pub fn in_bounds(self) -> bool {
        (-R..=R).contains(&self.x) && (-R..=R).contains(&self.z)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Anchor {
    pub tile: Tile,
    pub revision: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PosHundredths {
    pub x: i64,
    pub z: i64,
}

/// Directions are fixed in this order: N, E, S, W, NE, SE, SW, NW.
/// Coordinates: +x east, +z south; north is -z.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum Direction {
    N = 0,
    E = 1,
    S = 2,
    W = 3,
    NE = 4,
    SE = 5,
    SW = 6,
    NW = 7,
}

impl Direction {
    pub const ALL: [Direction; 8] = [
        Direction::N,
        Direction::E,
        Direction::S,
        Direction::W,
        Direction::NE,
        Direction::SE,
        Direction::SW,
        Direction::NW,
    ];

    pub fn index(self) -> u8 {
        self as u8
    }

    pub fn from_index(index: u8) -> Option<Self> {
        match index {
            0 => Some(Direction::N),
            1 => Some(Direction::E),
            2 => Some(Direction::S),
            3 => Some(Direction::W),
            4 => Some(Direction::NE),
            5 => Some(Direction::SE),
            6 => Some(Direction::SW),
            7 => Some(Direction::NW),
            _ => None,
        }
    }

    pub fn delta(self) -> (i32, i32) {
        match self {
            Direction::N => (0, -1),
            Direction::E => (1, 0),
            Direction::S => (0, 1),
            Direction::W => (-1, 0),
            Direction::NE => (1, -1),
            Direction::SE => (1, 1),
            Direction::SW => (-1, 1),
            Direction::NW => (-1, -1),
        }
    }

    pub fn is_diagonal(self) -> bool {
        matches!(
            self,
            Direction::NE | Direction::SE | Direction::SW | Direction::NW
        )
    }

    pub fn from_delta(dx: i32, dz: i32) -> Option<Self> {
        match (dx, dz) {
            (0, -1) => Some(Direction::N),
            (1, 0) => Some(Direction::E),
            (0, 1) => Some(Direction::S),
            (-1, 0) => Some(Direction::W),
            (1, -1) => Some(Direction::NE),
            (1, 1) => Some(Direction::SE),
            (-1, 1) => Some(Direction::SW),
            (-1, -1) => Some(Direction::NW),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MotionError {
    StaleAnchor,
    WrongRealm,
    WrongProfile,
    OutsideMap,
    InvalidRouteCount,
    RouteTooLong,
    InvalidRouteEncoding,
    EmptyMove,
    RouteNotEmpty,
    BlockedTile,
    DiagonalCornerCut,
    HeightTooSteep,
    Unreachable,
    OutOfReach,
    LineBlocked,
    HomeNotReached,
    NoHome,
    NoSafeLanding,
    SpawnExitBlocked,
    ProtectedSpawn,
    InsufficientMovement,
    InsufficientAction,
    RuleDenied(&'static str),
    StewardedUnsupported,
    RestUnsupportedInStewarded,
    UnresolvedEncounter,
    InvalidTick,
    RevisionOverflow,
    ArithmeticOverflow,
}

impl MotionError {
    pub fn code(self) -> &'static str {
        match self {
            MotionError::StaleAnchor => "STALE_ANCHOR",
            MotionError::WrongRealm => "WRONG_REALM",
            MotionError::WrongProfile => "WRONG_PROFILE",
            MotionError::OutsideMap => "OUTSIDE_MAP",
            MotionError::InvalidRouteCount => "INVALID_ROUTE_COUNT",
            MotionError::RouteTooLong => "ROUTE_TOO_LONG",
            MotionError::InvalidRouteEncoding => "INVALID_ROUTE_ENCODING",
            MotionError::EmptyMove => "EMPTY_MOVE",
            MotionError::RouteNotEmpty => "ROUTE_NOT_EMPTY",
            MotionError::BlockedTile => "BLOCKED_TILE",
            MotionError::DiagonalCornerCut => "DIAGONAL_CORNER_CUT",
            MotionError::HeightTooSteep => "HEIGHT_TOO_STEEP",
            MotionError::Unreachable => "UNREACHABLE",
            MotionError::OutOfReach => "OUT_OF_REACH",
            MotionError::LineBlocked => "LINE_BLOCKED",
            MotionError::HomeNotReached => "HOME_NOT_REACHED",
            MotionError::NoHome => "NO_HOME",
            MotionError::NoSafeLanding => "NO_SAFE_LANDING",
            MotionError::SpawnExitBlocked => "SPAWN_EXIT_BLOCKED",
            MotionError::ProtectedSpawn => "PROTECTED_SPAWN",
            MotionError::InsufficientMovement => "INSUFFICIENT_MOVEMENT",
            MotionError::InsufficientAction => "INSUFFICIENT_ACTION",
            MotionError::RuleDenied(_) => "RULE_DENIED",
            MotionError::StewardedUnsupported => "STEWARDED_UNSUPPORTED",
            MotionError::RestUnsupportedInStewarded => "REST_UNSUPPORTED_IN_STEWARDED",
            MotionError::UnresolvedEncounter => "UNRESOLVED_ENCOUNTER",
            MotionError::InvalidTick => "INVALID_TICK",
            MotionError::RevisionOverflow => "REVISION_OVERFLOW",
            MotionError::ArithmeticOverflow => "ARITHMETIC_OVERFLOW",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RouteRun {
    pub dir: Direction,
    pub count: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct Route {
    pub runs: Vec<RouteRun>,
}

impl Route {
    /// Validate counts before any expansion/allocation. Runs are RLE; total
    /// expanded steps must be 0..=64.
    pub fn from_runs(runs: Vec<RouteRun>) -> Result<Self, MotionError> {
        let mut total: usize = 0;
        for run in &runs {
            if run.count == 0 {
                return Err(MotionError::InvalidRouteCount);
            }
            if run.count as usize > MAX_ROUTE_STEPS {
                return Err(MotionError::RouteTooLong);
            }
            total = total
                .checked_add(run.count as usize)
                .ok_or(MotionError::RouteTooLong)?;
            if total > MAX_ROUTE_STEPS {
                return Err(MotionError::RouteTooLong);
            }
        }
        Ok(Self { runs })
    }

    pub fn single(dir: Direction, count: u8) -> Result<Self, MotionError> {
        Self::from_runs(vec![RouteRun { dir, count }])
    }

    pub fn step_count(&self) -> Result<usize, MotionError> {
        Self::from_runs(self.runs.clone()).map(|route| {
            route
                .runs
                .iter()
                .map(|run| run.count as usize)
                .sum::<usize>()
        })
    }

    pub fn expand(&self) -> Result<Vec<Direction>, MotionError> {
        let validated = Self::from_runs(self.runs.clone())?;
        let total: usize = validated.runs.iter().map(|run| run.count as usize).sum();
        let mut out = Vec::with_capacity(total);
        for run in validated.runs {
            for _ in 0..run.count {
                out.push(run.dir);
            }
        }
        Ok(out)
    }

    pub fn from_directions(directions: &[Direction]) -> Result<Self, MotionError> {
        if directions.len() > MAX_ROUTE_STEPS {
            return Err(MotionError::RouteTooLong);
        }
        let mut runs: Vec<RouteRun> = Vec::new();
        for dir in directions {
            if let Some(last) = runs.last_mut() {
                if last.dir == *dir && last.count < u8::MAX {
                    last.count += 1;
                    continue;
                }
            }
            runs.push(RouteRun { dir: *dir, count: 1 });
        }
        Self::from_runs(runs)
    }

    /// Canonical RLE bytes: `[dir_index, count]` per run (2..=128 bytes).
    pub fn encode(&self) -> Result<Vec<u8>, MotionError> {
        let validated = Self::from_runs(self.runs.clone())?;
        let mut out = Vec::with_capacity(validated.runs.len() * 2);
        for run in validated.runs {
            out.push(run.dir.index());
            out.push(run.count);
        }
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, MotionError> {
        if bytes.len() % 2 != 0 || bytes.len() > MAX_ROUTE_STEPS * 2 {
            return Err(MotionError::InvalidRouteEncoding);
        }
        let mut runs = Vec::with_capacity(bytes.len() / 2);
        for pair in bytes.chunks(2) {
            let dir = Direction::from_index(pair[0]).ok_or(MotionError::InvalidRouteEncoding)?;
            runs.push(RouteRun {
                dir,
                count: pair[1],
            });
        }
        Self::from_runs(runs)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OverrideKind {
    Solid,
    Door,
    Bridge,
    Ramp,
    Path,
}

pub fn building_override(kind: &str) -> OverrideKind {
    match kind {
        "bridge" => OverrideKind::Bridge,
        "path" => OverrideKind::Path,
        "ramp" => OverrideKind::Ramp,
        "portal" => OverrideKind::Door,
        _ => OverrideKind::Solid,
    }
}

fn parse_tile_key(key: &str) -> Option<Tile> {
    let mut parts = key.split(',');
    let x = parts.next()?.parse::<i32>().ok()?;
    let z = parts.next()?.parse::<i32>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(Tile { x, z })
}

/// Deterministic collision/terrain view. Buildings become world overrides; the
/// map seed drives heights in eighths via `rules/terrain.rs`.
#[derive(Clone, Debug, Default)]
pub struct MotionWorld {
    pub seed: u32,
    pub overrides: BTreeMap<Tile, OverrideKind>,
    pub cleared: BTreeSet<Tile>,
}

impl MotionWorld {
    pub fn new(seed: u32) -> Self {
        Self {
            seed,
            overrides: BTreeMap::new(),
            cleared: BTreeSet::new(),
        }
    }

    pub fn from_realm(realm: &Realm) -> Self {
        let mut world = Self::new(realm.seed);
        for building in realm.buildings.values() {
            let tile = Tile {
                x: building.x,
                z: building.z,
            };
            world
                .overrides
                .insert(tile, building_override(&building.kind));
        }
        for key in &realm.cleared {
            if let Some(tile) = parse_tile_key(key) {
                world.cleared.insert(tile);
            }
        }
        world
    }

    pub fn from_game(game: &Game, realm: &str) -> Option<Self> {
        game.realms.get(realm).map(Self::from_realm)
    }

    pub fn with_override(mut self, tile: Tile, kind: OverrideKind) -> Self {
        self.overrides.insert(tile, kind);
        self
    }

    pub fn set_override(&mut self, tile: Tile, kind: OverrideKind) {
        self.overrides.insert(tile, kind);
    }

    pub fn height(&self, tile: Tile) -> i32 {
        tile_at(self.seed, tile).0
    }

    pub fn is_water(&self, tile: Tile) -> bool {
        self.height(tile) <= 0
    }

    pub fn override_at(&self, tile: Tile) -> Option<OverrideKind> {
        self.overrides.get(&tile).copied()
    }

    pub fn is_blocked_cell(&self, tile: Tile) -> bool {
        matches!(
            self.override_at(tile),
            Some(OverrideKind::Solid) | Some(OverrideKind::Door)
        )
    }

    pub fn is_passable_cell(&self, tile: Tile) -> bool {
        tile.in_bounds() && !self.is_blocked_cell(tile)
    }
}

fn tile_at(seed: u32, tile: Tile) -> (i32, u8) {
    tile(seed, tile.x, tile.z)
}

pub fn tile_center(tile: Tile) -> Result<PosHundredths, MotionError> {
    let x = (tile.x as i64)
        .checked_mul(100)
        .ok_or(MotionError::ArithmeticOverflow)?;
    let z = (tile.z as i64)
        .checked_mul(100)
        .ok_or(MotionError::ArithmeticOverflow)?;
    Ok(PosHundredths { x, z })
}

pub fn tile_of_pos(pos: PosHundredths) -> Result<Tile, MotionError> {
    let x = i32::try_from(pos.x.div_euclid(100)).map_err(|_| MotionError::OutsideMap)?;
    let z = i32::try_from(pos.z.div_euclid(100)).map_err(|_| MotionError::OutsideMap)?;
    Ok(Tile { x, z })
}

pub fn validate_step(
    world: &MotionWorld,
    from: Tile,
    dir: Direction,
) -> Result<Tile, MotionError> {
    if !from.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    if world.is_blocked_cell(from) {
        return Err(MotionError::BlockedTile);
    }
    let (dx, dz) = dir.delta();
    let to = Tile {
        x: from.x.checked_add(dx).ok_or(MotionError::OutsideMap)?,
        z: from.z.checked_add(dz).ok_or(MotionError::OutsideMap)?,
    };
    if !to.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    if dir.is_diagonal() {
        let side_x = Tile {
            x: from.x.checked_add(dx).ok_or(MotionError::OutsideMap)?,
            z: from.z,
        };
        let side_z = Tile {
            x: from.x,
            z: from.z.checked_add(dz).ok_or(MotionError::OutsideMap)?,
        };
        if !side_x.in_bounds() || !side_z.in_bounds() {
            return Err(MotionError::DiagonalCornerCut);
        }
        if world.is_blocked_cell(side_x) || world.is_blocked_cell(side_z) {
            return Err(MotionError::DiagonalCornerCut);
        }
    }
    if world.is_blocked_cell(to) {
        return Err(MotionError::BlockedTile);
    }
    let traversable = matches!(
        world.override_at(to),
        Some(OverrideKind::Bridge) | Some(OverrideKind::Ramp)
    ) || matches!(
        world.override_at(from),
        Some(OverrideKind::Bridge) | Some(OverrideKind::Ramp)
    );
    let h_to = world.height(to);
    if h_to > 0 && !traversable {
        let h_from = world.height(from);
        let diff = h_to
            .checked_sub(h_from)
            .ok_or(MotionError::HeightTooSteep)?
            .abs();
        if diff > MAX_HEIGHT_DELTA {
            return Err(MotionError::HeightTooSteep);
        }
    }
    Ok(to)
}

pub fn step_cost(world: &MotionWorld, to: Tile, dir: Direction) -> Result<i32, MotionError> {
    let base = if dir.is_diagonal() {
        DIAG_COST
    } else {
        ORTH_COST
    };
    let multiplier = if matches!(world.override_at(to), Some(OverrideKind::Bridge)) {
        BRIDGE_MULTIPLIER
    } else if world.height(to) <= 0 {
        WATER_MULTIPLIER
    } else {
        1
    };
    base.checked_mul(multiplier)
        .ok_or(MotionError::ArithmeticOverflow)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ValidatedRoute {
    pub end: Tile,
    pub steps: usize,
    pub movement_cost: i32,
}

pub fn validate_route(
    world: &MotionWorld,
    start: Tile,
    route: &Route,
) -> Result<ValidatedRoute, MotionError> {
    if !start.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    let directions = route.expand()?;
    let steps = directions.len();
    let mut current = start;
    let mut movement_cost: i32 = 0;
    for dir in directions {
        let next = validate_step(world, current, dir)?;
        let cost = step_cost(world, next, dir)?;
        movement_cost = movement_cost
            .checked_add(cost)
            .ok_or(MotionError::ArithmeticOverflow)?;
        current = next;
    }
    Ok(ValidatedRoute {
        end: current,
        steps,
        movement_cost,
    })
}

pub fn reach_delta_sq(from: PosHundredths, target: Tile) -> Result<i128, MotionError> {
    let tx = (target.x as i128)
        .checked_mul(100)
        .ok_or(MotionError::ArithmeticOverflow)?;
    let tz = (target.z as i128)
        .checked_mul(100)
        .ok_or(MotionError::ArithmeticOverflow)?;
    let dx = tx
        .checked_sub(from.x as i128)
        .ok_or(MotionError::ArithmeticOverflow)?;
    let dz = tz
        .checked_sub(from.z as i128)
        .ok_or(MotionError::ArithmeticOverflow)?;
    let dx2 = dx
        .checked_mul(dx)
        .ok_or(MotionError::ArithmeticOverflow)?;
    let dz2 = dz
        .checked_mul(dz)
        .ok_or(MotionError::ArithmeticOverflow)?;
    dx2.checked_add(dz2)
        .ok_or(MotionError::ArithmeticOverflow)
}

pub fn check_reach(from: PosHundredths, target: Tile) -> Result<(), MotionError> {
    let sq = reach_delta_sq(from, target)?;
    if sq <= REACH_SQ {
        Ok(())
    } else {
        Err(MotionError::OutOfReach)
    }
}

/// Supercover grid line between integer tiles; includes both endpoints and any
/// side cell touched at an exact diagonal crossing.
pub fn line_cells(from: Tile, to: Tile) -> Vec<Tile> {
    if from == to {
        return vec![from];
    }
    let dx = to.x - from.x;
    let dz = to.z - from.z;
    let nx = dx.abs();
    let nz = dz.abs();
    let sx = dx.signum();
    let sz = dz.signum();
    let mut x = from.x;
    let mut z = from.z;
    let mut ix: i32 = 0;
    let mut iz: i32 = 0;
    let mut cells = vec![from];
    while ix < nx || iz < nz {
        let decision = if nx == 0 {
            1
        } else if nz == 0 {
            -1
        } else {
            (1 + 2 * ix) * nz - (1 + 2 * iz) * nx
        };
        if decision == 0 {
            cells.push(Tile { x: x + sx, z });
            cells.push(Tile { x, z: z + sz });
            x += sx;
            z += sz;
            ix += 1;
            iz += 1;
        } else if decision < 0 {
            x += sx;
            ix += 1;
        } else {
            z += sz;
            iz += 1;
        }
        cells.push(Tile { x, z });
    }
    cells
}

pub fn line_blocked(world: &MotionWorld, from: Tile, to: Tile) -> bool {
    let cells = line_cells(from, to);
    if cells.len() <= 2 {
        return false;
    }
    for cell in &cells[1..cells.len() - 1] {
        if world.is_blocked_cell(*cell) {
            return true;
        }
    }
    false
}

pub fn check_line_of_interaction(
    world: &MotionWorld,
    from: PosHundredths,
    target: Tile,
) -> Result<(), MotionError> {
    if !target.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    let from_tile = tile_of_pos(from)?;
    if !from_tile.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    if line_blocked(world, from_tile, target) {
        Err(MotionError::LineBlocked)
    } else {
        Ok(())
    }
}

pub fn check_reach_and_interaction(
    world: &MotionWorld,
    from: PosHundredths,
    target: Tile,
) -> Result<(), MotionError> {
    if !target.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    check_reach(from, target)?;
    check_line_of_interaction(world, from, target)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InteractionKind {
    Gather,
    Build,
    Remove,
    Tend,
    Reap,
    Home,
    Travel,
    Note,
    Npc,
}

pub fn check_interaction(
    world: &MotionWorld,
    from: PosHundredths,
    target: Tile,
    _kind: InteractionKind,
) -> Result<(), MotionError> {
    check_reach_and_interaction(world, from, target)
}

pub fn action_target(action: &V2Action) -> Option<Tile> {
    match action {
        V2Action::Gather { x, z }
        | V2Action::Remove { x, z }
        | V2Action::Tend { x, z }
        | V2Action::Reap { x, z }
        | V2Action::Home { x, z }
        | V2Action::Travel { x, z } => Some(Tile { x: *x, z: *z }),
        V2Action::Build { x, z, .. } | V2Action::Note { x, z, .. } => Some(Tile { x: *x, z: *z }),
        _ => None,
    }
}

pub fn action_interaction(action: &V2Action) -> Option<InteractionKind> {
    match action {
        V2Action::Gather { .. } => Some(InteractionKind::Gather),
        V2Action::Build { .. } => Some(InteractionKind::Build),
        V2Action::Remove { .. } => Some(InteractionKind::Remove),
        V2Action::Tend { .. } => Some(InteractionKind::Tend),
        V2Action::Reap { .. } => Some(InteractionKind::Reap),
        V2Action::Home { .. } => Some(InteractionKind::Home),
        V2Action::Travel { .. } => Some(InteractionKind::Travel),
        V2Action::Note { .. } => Some(InteractionKind::Note),
        _ => None,
    }
}

pub fn spawn_exit(world: &MotionWorld, spawn: Tile) -> Option<Tile> {
    for dir in Direction::ALL {
        if let Ok(to) = validate_step(world, spawn, dir) {
            return Some(to);
        }
    }
    None
}

pub fn has_spawn_exit(world: &MotionWorld) -> bool {
    spawn_exit(world, SPAWN_TILE).is_some()
}

/// Protected destination spawn: literal (0,8) when passable with an exit, else
/// deterministic nearest passable tile ordered by (distance², z, x).
pub fn portal_spawn(world: &MotionWorld) -> Result<Tile, MotionError> {
    if world.is_passable_cell(SPAWN_TILE) && spawn_exit(world, SPAWN_TILE).is_some() {
        return Ok(SPAWN_TILE);
    }
    let mut candidates: Vec<(i64, i32, i32, Tile)> = Vec::new();
    for z in -R..=R {
        for x in -R..=R {
            let tile = Tile { x, z };
            if !world.is_passable_cell(tile) {
                continue;
            }
            let dx = (x - SPAWN_TILE.x) as i64;
            let dz = (z - SPAWN_TILE.z) as i64;
            let dist2 = dx
                .checked_mul(dx)
                .and_then(|a| dz.checked_mul(dz).and_then(|b| a.checked_add(b)))
                .ok_or(MotionError::ArithmeticOverflow)?;
            candidates.push((dist2, z, x, tile));
        }
    }
    candidates.sort_by_key(|(dist2, z, x, _)| (*dist2, *z, *x));
    for (_, _, _, tile) in candidates {
        if spawn_exit(world, tile).is_some() {
            return Ok(tile);
        }
    }
    Err(MotionError::NoSafeLanding)
}

/// Recall lands on the home tile when passable; otherwise the nearest passable
/// 8-neighbor ordered by (distance², z, x), or NO_SAFE_LANDING.
pub fn recall_landing(world: &MotionWorld, home: Option<Tile>) -> Result<Tile, MotionError> {
    let home = home.ok_or(MotionError::NoHome)?;
    if !home.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    if world.is_passable_cell(home) {
        return Ok(home);
    }
    let mut candidates: Vec<(i64, i32, i32, Tile)> = Vec::new();
    for dz in -1..=1 {
        for dx in -1..=1 {
            if dx == 0 && dz == 0 {
                continue;
            }
            let tile = Tile {
                x: home.x.checked_add(dx).ok_or(MotionError::OutsideMap)?,
                z: home.z.checked_add(dz).ok_or(MotionError::OutsideMap)?,
            };
            if !world.is_passable_cell(tile) {
                continue;
            }
            let d2 = (dx as i64) * (dx as i64) + (dz as i64) * (dz as i64);
            candidates.push((d2, tile.z, tile.x, tile));
        }
    }
    candidates.sort_by_key(|(d2, z, x, _)| (*d2, *z, *x));
    candidates
        .first()
        .map(|(_, _, _, tile)| *tile)
        .ok_or(MotionError::NoSafeLanding)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    pub movement: i32,
    pub action: i32,
}

impl Budget {
    pub fn full() -> Self {
        Self {
            movement: MAX_ACTION_POINTS,
            action: MAX_ACTION_POINTS,
        }
    }

    fn add_capped(value: i32, add: i32) -> i32 {
        let sum = (value as i64)
            .checked_add(add as i64)
            .unwrap_or(MAX_ACTION_POINTS as i64)
            .max(0);
        sum.min(MAX_ACTION_POINTS as i64) as i32
    }

    pub fn rest_open(&mut self) {
        self.movement = Self::add_capped(self.movement, REST_REFILL);
        self.action = Self::add_capped(self.action, REST_REFILL);
    }

    pub fn spend_movement(&mut self, cost: i32) -> Result<(), MotionError> {
        if cost < 0 {
            return Err(MotionError::InsufficientMovement);
        }
        let left = self
            .movement
            .checked_sub(cost)
            .ok_or(MotionError::InsufficientMovement)?;
        if left < 0 {
            return Err(MotionError::InsufficientMovement);
        }
        self.movement = left;
        Ok(())
    }

    pub fn spend_action(&mut self, cost: i32) -> Result<(), MotionError> {
        if cost < 0 {
            return Err(MotionError::InsufficientAction);
        }
        let left = self
            .action
            .checked_sub(cost)
            .ok_or(MotionError::InsufficientAction)?;
        if left < 0 {
            return Err(MotionError::InsufficientAction);
        }
        self.action = left;
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MotionProfile {
    Open,
    Stewarded { p05_enabled: bool },
}

impl MotionProfile {
    pub fn from_profile(profile: &Profile, p05_enabled: bool) -> Self {
        match profile.profile_type {
            ProfileType::Open => MotionProfile::Open,
            ProfileType::Stewarded => MotionProfile::Stewarded { p05_enabled },
        }
    }

    pub fn is_stewarded(self) -> bool {
        matches!(self, MotionProfile::Stewarded { .. })
    }
}

/// Stewarded refill is driven only by signed operator receipt ticks. The
/// client clock is deliberately ignored (FW-021). P05-disabled returns the
/// explicit unsupported code and callers continue with Open.
pub fn reconcile_stewarded(
    profile: MotionProfile,
    budget: &mut Budget,
    last_signed_tick: &mut Option<u64>,
    signed_operator_tick: u64,
    client_clock_ms: u64,
) -> Result<(), MotionError> {
    let _ = client_clock_ms;
    match profile {
        MotionProfile::Open => Err(MotionError::WrongProfile),
        MotionProfile::Stewarded { p05_enabled: false } => {
            Err(MotionError::StewardedUnsupported)
        }
        MotionProfile::Stewarded { p05_enabled: true } => {
            match *last_signed_tick {
                None => {
                    *last_signed_tick = Some(signed_operator_tick);
                }
                Some(previous) => {
                    if signed_operator_tick < previous {
                        return Err(MotionError::InvalidTick);
                    }
                    let delta = signed_operator_tick - previous;
                    if delta > 0 {
                        let ticks_for_burst =
                            (STEWARD_BURST / STEWARD_REFILL_PER_TICK) as u64;
                        let ticks = delta.min(ticks_for_burst);
                        let add = (ticks as i32) * STEWARD_REFILL_PER_TICK;
                        budget.movement = Budget::add_capped(budget.movement, add);
                        budget.action = Budget::add_capped(budget.action, add);
                        *last_signed_tick = Some(signed_operator_tick);
                    }
                }
            }
            Ok(())
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlayerMotion {
    pub realm: String,
    pub anchor: Anchor,
    pub budget: Budget,
    pub unresolved_encounter: Option<String>,
    pub last_signed_tick: Option<u64>,
}

impl PlayerMotion {
    pub fn new(realm: &str) -> Self {
        Self {
            realm: realm.to_string(),
            anchor: Anchor {
                tile: SPAWN_TILE,
                revision: 0,
            },
            budget: Budget::full(),
            unresolved_encounter: None,
            last_signed_tick: None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MotionState {
    pub players: BTreeMap<String, PlayerMotion>,
}

impl MotionState {
    pub fn player(&self, author: &str) -> Option<&PlayerMotion> {
        self.players.get(author)
    }

    pub fn player_mut(&mut self, author: &str) -> Option<&mut PlayerMotion> {
        self.players.get_mut(author)
    }
}

fn current_player(state: &MotionState, author: &str, game: &Game) -> PlayerMotion {
    if let Some(player) = state.players.get(author) {
        return player.clone();
    }
    let realm = game
        .players
        .get(author)
        .map(|player| player.realm.as_str())
        .unwrap_or("haven");
    PlayerMotion::new(realm)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SpatialAction {
    Move,
    Act(V2Action),
    Recall,
    Rest,
    Surrender,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpatialIntent {
    pub realm: String,
    pub start_revision: u64,
    pub route: Route,
    pub action: SpatialAction,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValidatedMotion {
    pub end: Tile,
    pub movement_cost: i32,
    pub action_cost: i32,
    pub next_revision: u64,
    pub landing: Option<Tile>,
}

fn validate_build_spawn(
    world: &MotionWorld,
    target: Tile,
    kind: &str,
) -> Result<(), MotionError> {
    if target == SPAWN_TILE {
        return Err(MotionError::ProtectedSpawn);
    }
    let override_kind = building_override(kind);
    if matches!(override_kind, OverrideKind::Solid | OverrideKind::Door) {
        let mut simulated = world.clone();
        simulated.overrides.insert(target, override_kind);
        if spawn_exit(&simulated, SPAWN_TILE).is_none() {
            return Err(MotionError::SpawnExitBlocked);
        }
    }
    Ok(())
}

pub fn validate_spatial_intent(
    profile: MotionProfile,
    world: &MotionWorld,
    game: &Game,
    state: &MotionState,
    author: &str,
    intent: &SpatialIntent,
) -> Result<ValidatedMotion, MotionError> {
    if matches!(
        profile,
        MotionProfile::Stewarded {
            p05_enabled: false
        }
    ) {
        return Err(MotionError::StewardedUnsupported);
    }
    let player = current_player(state, author, game);
    let game_realm = game
        .players
        .get(author)
        .map(|p| p.realm.as_str())
        .unwrap_or("haven");
    if intent.realm != player.realm || game_realm != player.realm {
        return Err(MotionError::WrongRealm);
    }
    if intent.start_revision != player.anchor.revision {
        return Err(MotionError::StaleAnchor);
    }
    let validated_route = validate_route(world, player.anchor.tile, &intent.route)?;
    let end = validated_route.end;
    let next_revision = player
        .anchor
        .revision
        .checked_add(1)
        .ok_or(MotionError::RevisionOverflow)?;
    let mut action_cost: i32 = 0;
    let mut landing: Option<Tile> = None;

    match &intent.action {
        SpatialAction::Move => {
            if validated_route.steps == 0 {
                return Err(MotionError::EmptyMove);
            }
        }
        SpatialAction::Act(action) => {
            action_cost = ACTION_COST;
            if matches!(action, V2Action::Return) && player.unresolved_encounter.is_some() {
                return Err(MotionError::UnresolvedEncounter);
            }
            if matches!(action, V2Action::Return) && validated_route.steps != 0 {
                return Err(MotionError::RouteNotEmpty);
            }
            if let Some(target) = action_target(action) {
                if !target.in_bounds() {
                    return Err(MotionError::OutsideMap);
                }
                let from = tile_center(end)?;
                let kind = action_interaction(action).ok_or(MotionError::InvalidRouteEncoding)?;
                check_interaction(world, from, target, kind)?;
                if let V2Action::Home { x, z } = action {
                    if Tile { x: *x, z: *z } != end {
                        return Err(MotionError::HomeNotReached);
                    }
                }
                if let V2Action::Build { kind, .. } = action {
                    validate_build_spawn(world, target, kind)?;
                }
                if matches!(action, V2Action::Travel { .. }) {
                    landing = Some(SPAWN_TILE);
                }
            } else if matches!(action, V2Action::Return) {
                landing = Some(SPAWN_TILE);
            }
        }
        SpatialAction::Recall => {
            if validated_route.steps != 0 {
                return Err(MotionError::RouteNotEmpty);
            }
            if player.unresolved_encounter.is_some() {
                return Err(MotionError::UnresolvedEncounter);
            }
            let home = game
                .players
                .get(author)
                .and_then(|p| p.homes.get(&player.realm))
                .map(|(x, z)| Tile { x: *x, z: *z });
            let target = recall_landing(world, home)?;
            landing = Some(target);
            action_cost = ACTION_COST;
        }
        SpatialAction::Rest => {
            if validated_route.steps != 0 {
                return Err(MotionError::RouteNotEmpty);
            }
            if profile.is_stewarded() {
                return Err(MotionError::RestUnsupportedInStewarded);
            }
        }
        SpatialAction::Surrender => {
            if validated_route.steps != 0 {
                return Err(MotionError::RouteNotEmpty);
            }
        }
    }

    if validated_route.movement_cost > player.budget.movement {
        return Err(MotionError::InsufficientMovement);
    }
    if action_cost > player.budget.action {
        return Err(MotionError::InsufficientAction);
    }
    Ok(ValidatedMotion {
        end,
        movement_cost: validated_route.movement_cost,
        action_cost,
        next_revision,
        landing,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppliedMotion {
    pub author: String,
    pub realm: String,
    pub anchor: Anchor,
    pub movement_cost: i32,
    pub action_cost: i32,
    pub landing: Option<Tile>,
}

/// Atomic validate-before-commit: route, reach, collision, budget and game
/// rules all run on clones; any failure discards movement, spend and effects.
pub fn apply_spatial_intent(
    profile: MotionProfile,
    world: &MotionWorld,
    game: &mut Game,
    state: &mut MotionState,
    author: &str,
    event_id: &str,
    intent: &SpatialIntent,
) -> Result<AppliedMotion, MotionError> {
    let validated = validate_spatial_intent(profile, world, game, state, author, intent)?;
    let player = current_player(state, author, game);
    let mut next_game = game.clone();
    let mut next_state = state.clone();

    if let SpatialAction::Act(action) = &intent.action {
        let v1_action = to_v1_action(action);
        next_game
            .apply(event_id, author, &player.realm, &v1_action)
            .map_err(MotionError::RuleDenied)?;
    }

    let mut next_player = player.clone();
    next_player
        .budget
        .spend_movement(validated.movement_cost)?;
    next_player.budget.spend_action(validated.action_cost)?;

    match &intent.action {
        SpatialAction::Rest => {
            next_player.budget.rest_open();
        }
        SpatialAction::Move => {
            next_player.anchor.tile = validated.end;
        }
        SpatialAction::Recall => {
            if let Some(tile) = validated.landing {
                next_player.anchor.tile = tile;
            }
        }
        SpatialAction::Surrender => {
            next_player.unresolved_encounter = None;
        }
        SpatialAction::Act(action) => match action {
            V2Action::Travel { .. } | V2Action::Return => {
                let destination = next_game
                    .players
                    .get(author)
                    .map(|p| p.realm.clone())
                    .unwrap_or_else(|| next_player.realm.clone());
                next_player.realm = destination;
                next_player.anchor.tile = validated.landing.unwrap_or(SPAWN_TILE);
            }
            _ => {
                next_player.anchor.tile = validated.end;
            }
        },
    }
    next_player.anchor.revision = validated.next_revision;
    let result = AppliedMotion {
        author: author.to_string(),
        realm: next_player.realm.clone(),
        anchor: next_player.anchor,
        movement_cost: validated.movement_cost,
        action_cost: validated.action_cost,
        landing: validated.landing,
    };
    next_state.players.insert(author.to_string(), next_player);
    *game = next_game;
    *state = next_state;
    Ok(result)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoutePlan {
    pub route: Route,
    pub end: Tile,
    pub steps: usize,
    pub cost: i32,
}

fn octile_heuristic(from: Tile, goal: Tile) -> i64 {
    let dx = (from.x - goal.x).abs() as i64;
    let dz = (from.z - goal.z).abs() as i64;
    100 * dx.max(dz) + 42 * dx.min(dz)
}

/// Reference octile A*; client routes use the same rules. Ties break by
/// (f, h, z, x) and expansions cap at the tile count (145²).
pub fn find_route(
    world: &MotionWorld,
    start: Tile,
    goal: Tile,
) -> Result<RoutePlan, MotionError> {
    if !start.in_bounds() || !goal.in_bounds() {
        return Err(MotionError::OutsideMap);
    }
    if !world.is_passable_cell(start) || !world.is_passable_cell(goal) {
        return Err(MotionError::BlockedTile);
    }
    let max_expansions = ((2 * R + 1) * (2 * R + 1)) as usize;
    let mut open: BTreeSet<(i64, i64, i32, i32)> = BTreeSet::new();
    let mut g_score: BTreeMap<Tile, i64> = BTreeMap::new();
    let mut parent: BTreeMap<Tile, (Tile, Direction)> = BTreeMap::new();
    let start_h = octile_heuristic(start, goal);
    g_score.insert(start, 0);
    open.insert((start_h, start_h, start.z, start.x));
    let mut expansions = 0usize;
    while let Some((f, h, z, x)) = open.pop_first() {
        let tile_now = Tile { x, z };
        let g_now = *g_score.get(&tile_now).ok_or(MotionError::Unreachable)?;
        if f != g_now + h {
            continue;
        }
        if tile_now == goal {
            let mut directions: Vec<Direction> = Vec::new();
            let mut cursor = goal;
            while cursor != start {
                let (previous, dir) =
                    parent.get(&cursor).copied().ok_or(MotionError::Unreachable)?;
                directions.push(dir);
                cursor = previous;
            }
            directions.reverse();
            if directions.len() > MAX_ROUTE_STEPS {
                return Err(MotionError::RouteTooLong);
            }
            let route = Route::from_directions(&directions)?;
            let cost = i32::try_from(g_now).map_err(|_| MotionError::ArithmeticOverflow)?;
            return Ok(RoutePlan {
                route,
                end: goal,
                steps: directions.len(),
                cost,
            });
        }
        expansions += 1;
        if expansions > max_expansions {
            return Err(MotionError::Unreachable);
        }
        for dir in Direction::ALL {
            let next = match validate_step(world, tile_now, dir) {
                Ok(next) => next,
                Err(_) => continue,
            };
            let step = match step_cost(world, next, dir) {
                Ok(cost) => cost as i64,
                Err(_) => continue,
            };
            let next_g = g_now.checked_add(step).ok_or(MotionError::ArithmeticOverflow)?;
            let better = match g_score.get(&next) {
                Some(old) => next_g < *old,
                None => true,
            };
            if better {
                g_score.insert(next, next_g);
                parent.insert(next, (tile_now, dir));
                let next_h = octile_heuristic(next, goal);
                let next_f = next_g
                    .checked_add(next_h)
                    .ok_or(MotionError::ArithmeticOverflow)?;
                open.insert((next_f, next_h, next.z, next.x));
            }
        }
    }
    Err(MotionError::Unreachable)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::Action as V1Action;
    use crate::game::Building;
    use crate::v2::codec::V2Action;
    use crate::v2::profile::Profile;

    fn open_profile() -> Profile {
        Profile::open("p06-motion-test", 7351, 1, 2, false).unwrap()
    }

    fn open_game() -> Game {
        let profile = open_profile();
        Game::new(profile.v1_profile())
    }

    fn author() -> String {
        "a".repeat(64)
    }

    fn spawn_anchor_state() -> MotionState {
        MotionState::default()
    }

    fn find_steep_pair(seed: u32) -> (Tile, Tile, Direction) {
        for z in -R..=R {
            for x in -R..=R {
                let from = Tile { x, z };
                for dir in Direction::ALL {
                    let (dx, dz) = dir.delta();
                    let to = Tile {
                        x: x + dx,
                        z: z + dz,
                    };
                    if !to.in_bounds() {
                        continue;
                    }
                    let (h_from, _) = tile(seed, from.x, from.z);
                    let (h_to, _) = tile(seed, to.x, to.z);
                    if h_from > 0 && h_to > 0 && (h_to - h_from).abs() > MAX_HEIGHT_DELTA {
                        return (from, to, dir);
                    }
                }
            }
        }
        panic!("seed must contain a steep dry pair");
    }

    fn find_water_step(seed: u32) -> (Tile, Tile, Direction) {
        for z in -R..=R {
            for x in -R..=R {
                let from = Tile { x, z };
                if tile(seed, x, z).0 <= 0 {
                    continue;
                }
                for dir in [Direction::N, Direction::E, Direction::S, Direction::W] {
                    let (dx, dz) = dir.delta();
                    let to = Tile {
                        x: x + dx,
                        z: z + dz,
                    };
                    if !to.in_bounds() {
                        continue;
                    }
                    if tile(seed, to.x, to.z).0 <= 0 {
                        return (from, to, dir);
                    }
                }
            }
        }
        panic!("seed must contain a dry-water edge");
    }

    #[test]
    fn fw018_reach_222_allowed_223_denied_with_los_and_bag_unchanged() {
        let world = MotionWorld::new(7351);
        let target = Tile { x: 3, z: 0 };
        let start_222 = PosHundredths { x: 78, z: 0 };
        let start_223 = PosHundredths { x: 77, z: 0 };
        assert_eq!(reach_delta_sq(start_222, target).unwrap(), 49284);
        assert_eq!(reach_delta_sq(start_223, target).unwrap(), 49729);
        assert!(check_reach(start_222, target).is_ok());
        assert_eq!(check_reach(start_223, target), Err(MotionError::OutOfReach));
        assert!(check_reach_and_interaction(&world, start_222, target).is_ok());
        assert_eq!(
            check_reach_and_interaction(&world, start_223, target),
            Err(MotionError::OutOfReach)
        );

        // A denied action at 223+ hundredths discards movement/spend/effects.
        let profile = MotionProfile::Open;
        let mut game = open_game();
        let mut state = spawn_anchor_state();
        let pk = author();
        let before_history = game.history.len();
        let before_state = state.clone();
        let intent = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Act(V2Action::Gather { x: 3, z: 8 }),
        };
        let err = apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "e1", &intent)
            .unwrap_err();
        assert_eq!(err, MotionError::OutOfReach);
        assert_eq!(game.history.len(), before_history);
        assert!(game.players.get(&pk).map_or(true, |p| p.bag.is_empty()));
        assert_eq!(state, before_state);
    }

    #[test]
    fn route_rle_cap_64_allows_65_rejects_and_encoding_is_bounded() {
        let ok = Route::single(Direction::E, 64).unwrap();
        assert_eq!(ok.step_count().unwrap(), 64);
        assert_eq!(ok.expand().unwrap().len(), 64);
        assert_eq!(ok.encode().unwrap().len(), 2);
        assert_eq!(Route::single(Direction::E, 65), Err(MotionError::RouteTooLong));
        let many = Route::from_directions(&vec![Direction::E; 65]);
        assert_eq!(many, Err(MotionError::RouteTooLong));
        assert_eq!(
            Route::from_runs(vec![RouteRun {
                dir: Direction::N,
                count: 0
            }]),
            Err(MotionError::InvalidRouteCount)
        );
        assert_eq!(Route::decode(&[0, 65]), Err(MotionError::RouteTooLong));
        assert_eq!(Route::decode(&[0, 1, 1]), Err(MotionError::InvalidRouteEncoding));
        assert_eq!(Route::from_runs(vec![
            RouteRun { dir: Direction::N, count: 32 },
            RouteRun { dir: Direction::E, count: 32 },
        ]).unwrap().encode().unwrap().len(), 4);
        let alternating: Vec<Direction> = (0..64)
            .map(|i| if i % 2 == 0 { Direction::N } else { Direction::E })
            .collect();
        assert_eq!(Route::from_directions(&alternating).unwrap().encode().unwrap().len(), 128);

        // 64-step validated route through passable bridge overrides.
        let mut world = MotionWorld::new(7351);
        for x in 1..=64 {
            world.set_override(Tile { x, z: 8 }, OverrideKind::Bridge);
        }
        assert!(validate_route(&world, Tile { x: 0, z: 8 }, &ok).is_ok());
        let too_long = Route {
            runs: vec![RouteRun { dir: Direction::E, count: 65 }],
        };
        assert_eq!(
            validate_route(&world, Tile { x: 0, z: 8 }, &too_long),
            Err(MotionError::RouteTooLong)
        );
    }

    #[test]
    fn out_of_bounds_and_diagonal_corner_rejected() {
        let world = MotionWorld::new(7351);
        let edge = Tile { x: R, z: 8 };
        assert_eq!(
            validate_step(&world, edge, Direction::E),
            Err(MotionError::OutsideMap)
        );
        assert_eq!(
            validate_route(&world, Tile { x: R + 1, z: 0 }, &Route::default()),
            Err(MotionError::OutsideMap)
        );
        let corner_world = world.with_override(Tile { x: 1, z: 8 }, OverrideKind::Solid);
        assert_eq!(
            validate_step(&corner_world, Tile { x: 0, z: 8 }, Direction::NE),
            Err(MotionError::DiagonalCornerCut)
        );
        let dir_world = world.with_override(Tile { x: 0, z: 8 }, OverrideKind::Solid);
        assert_eq!(
            validate_step(&dir_world, Tile { x: 0, z: 8 }, Direction::NE),
            Err(MotionError::BlockedTile)
        );
    }

    #[test]
    fn hill_water_bridge_costs() {
        let (from, to, dir) = find_steep_pair(7351);
        let world = MotionWorld::new(7351);
        assert_eq!(
            validate_step(&world, from, dir),
            Err(MotionError::HeightTooSteep)
        );
        let ramp_world = world.with_override(to, OverrideKind::Ramp);
        assert!(validate_step(&ramp_world, from, dir).is_ok());

        let (dry, water, wdir) = find_water_step(7351);
        let world = MotionWorld::new(7351);
        assert!(validate_step(&world, dry, wdir).is_ok());
        assert_eq!(step_cost(&world, water, wdir).unwrap(), 200);
        let bridge_world = world.with_override(water, OverrideKind::Bridge);
        assert!(validate_step(&bridge_world, dry, wdir).is_ok());
        assert_eq!(step_cost(&bridge_world, water, wdir).unwrap(), 100);
        assert_eq!(step_cost(&world, dry, Direction::E).unwrap(), 100);
        // Diagonal dry step costs 142.
        let flat = Tile { x: 0, z: 8 };
        let diag = Tile { x: 1, z: 7 };
        assert_eq!(step_cost(&world, diag, Direction::NE).unwrap(), 142);
        assert!(validate_step(&world, flat, Direction::NE).is_ok());
    }

    #[test]
    fn fw019_blocked_corner_invalid_route_stale_anchor_and_stale_path_no_effect() {
        let profile = MotionProfile::Open;
        let pk = author();
        let world = MotionWorld::new(7351);
        let mut game = open_game();
        let mut state = spawn_anchor_state();

        // Blocked corner route.
        let corner_world = world
            .clone()
            .with_override(Tile { x: 1, z: 8 }, OverrideKind::Solid);
        let corner = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::single(Direction::NE, 1).unwrap(),
            action: SpatialAction::Act(V2Action::Gather { x: 1, z: 7 }),
        };
        let before = state.clone();
        assert_eq!(
            apply_spatial_intent(profile, &corner_world, &mut game, &mut state, &pk, "e1", &corner),
            Err(MotionError::DiagonalCornerCut)
        );
        assert_eq!(state, before);

        // Invalid route (65 steps) rejected before expansion.
        let invalid = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route {
                runs: vec![RouteRun {
                    dir: Direction::E,
                    count: 65,
                }],
            },
            action: SpatialAction::Move,
        };
        assert_eq!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "e2", &invalid),
            Err(MotionError::RouteTooLong)
        );
        assert_eq!(state, before);

        // Stale anchor revision.
        let stale_anchor = SpatialIntent {
            realm: "haven".into(),
            start_revision: 7,
            route: Route::single(Direction::E, 1).unwrap(),
            action: SpatialAction::Move,
        };
        assert_eq!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "e3", &stale_anchor),
            Err(MotionError::StaleAnchor)
        );
        assert_eq!(state, before);

        // Wrong realm.
        let wrong_realm = SpatialIntent {
            realm: "ember".into(),
            start_revision: 0,
            route: Route::single(Direction::E, 1).unwrap(),
            action: SpatialAction::Move,
        };
        assert_eq!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "e4", &wrong_realm),
            Err(MotionError::WrongRealm)
        );

        // Stale path after construction: route was valid, then a building solid
        // appears on the intermediate tile; rejected with no movement/effects.
        let route = Route::single(Direction::E, 2).unwrap();
        assert!(validate_route(&world, SPAWN_TILE, &route).is_ok());
        let mut built_world = world.clone();
        built_world.set_override(Tile { x: 1, z: 8 }, OverrideKind::Solid);
        let stale = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route,
            action: SpatialAction::Act(V2Action::Gather { x: 2, z: 8 }),
        };
        let history_before = game.history.len();
        assert_eq!(
            apply_spatial_intent(profile, &built_world, &mut game, &mut state, &pk, "e5", &stale),
            Err(MotionError::BlockedTile)
        );
        assert_eq!(game.history.len(), history_before);
        assert_eq!(state, before);
    }

    #[test]
    fn line_of_interaction_blocks_solid_intermediate_and_allows_door_target() {
        let world = MotionWorld::new(7351);
        let from = PosHundredths { x: 0, z: 0 };
        let target = Tile { x: 3, z: 0 };
        assert!(check_reach_and_interaction(&world, from, target).is_ok());
        let blocked = world.with_override(Tile { x: 1, z: 0 }, OverrideKind::Solid);
        assert_eq!(
            check_reach_and_interaction(&blocked, from, target),
            Err(MotionError::LineBlocked)
        );
        // Adjacent door target is interactable; target itself is not an obstacle.
        let door_world = world.with_override(Tile { x: 1, z: 8 }, OverrideKind::Door);
        assert!(check_reach_and_interaction(
            &door_world,
            PosHundredths { x: 0, z: 800 },
            Tile { x: 1, z: 8 }
        )
        .is_ok());
        assert_eq!(
            validate_step(&door_world, Tile { x: 0, z: 8 }, Direction::E),
            Err(MotionError::BlockedTile)
        );
        // Resource interaction without entering a solid tile: adjacent solid
        // target still passes reach + interaction; movement into it is blocked.
        let solid_target = world.with_override(Tile { x: 2, z: 8 }, OverrideKind::Solid);
        assert!(check_interaction(
            &solid_target,
            PosHundredths { x: 100, z: 800 },
            Tile { x: 2, z: 8 },
            InteractionKind::Gather
        )
        .is_ok());
        assert_eq!(
            validate_step(&solid_target, Tile { x: 1, z: 8 }, Direction::E),
            Err(MotionError::BlockedTile)
        );
    }

    #[test]
    fn home_requires_reached_tile() {
        let profile = MotionProfile::Open;
        let pk = author();
        let world = MotionWorld::new(7351);
        let mut game = open_game();
        let mut state = spawn_anchor_state();
        let intent = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::single(Direction::E, 1).unwrap(),
            action: SpatialAction::Act(V2Action::Home { x: 2, z: 8 }),
        };
        // End is (1,8); home target (2,8) is in reach but not the reached tile.
        assert_eq!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "h1", &intent),
            Err(MotionError::HomeNotReached)
        );
        let reached = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::single(Direction::E, 1).unwrap(),
            action: SpatialAction::Act(V2Action::Home { x: 1, z: 8 }),
        };
        assert!(apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "h2", &reached).is_ok());
        assert_eq!(
            game.players.get(&pk).and_then(|p| p.homes.get("haven")),
            Some(&(1, 8))
        );
    }

    #[test]
    fn fw020_recall_occupied_home_safe_landing_no_safe_landing_home_removed() {
        let home = Tile { x: 2, z: 8 };
        let world = MotionWorld::new(7351).with_override(home, OverrideKind::Solid);
        // Cardinal N=(2,7) has smallest (dist², z, x) among passable neighbors.
        assert_eq!(recall_landing(&world, Some(home)), Ok(Tile { x: 2, z: 7 }));

        let mut blocked = world.clone();
        for dz in -1..=1 {
            for dx in -1..=1 {
                if dx == 0 && dz == 0 {
                    continue;
                }
                blocked.set_override(Tile { x: home.x + dx, z: home.z + dz }, OverrideKind::Solid);
            }
        }
        assert_eq!(recall_landing(&blocked, Some(home)), Err(MotionError::NoSafeLanding));
        assert_eq!(recall_landing(&world, None), Err(MotionError::NoHome));

        // Apply Recall landing transition; no bag/item mint.
        let profile = MotionProfile::Open;
        let pk = author();
        let mut game = open_game();
        game.apply("home", &pk, "haven", &V1Action::Home(2, 8)).unwrap();
        let mut state = spawn_anchor_state();
        let recall = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Recall,
        };
        let bag_before = game.players.get(&pk).map(|p| p.bag.clone());
        let result =
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "r1", &recall)
                .unwrap();
        assert_eq!(result.anchor.tile, Tile { x: 2, z: 7 });
        assert_eq!(result.anchor.revision, 1);
        assert_eq!(game.players.get(&pk).map(|p| p.bag.clone()), bag_before);

        // Home removed (marker gone) rejects with NO_HOME and no spend.
        let mut fresh_game = open_game();
        let mut fresh_state = spawn_anchor_state();
        let before = fresh_state.clone();
        assert_eq!(
            apply_spatial_intent(
                profile,
                &world,
                &mut fresh_game,
                &mut fresh_state,
                &pk,
                "r2",
                &recall
            ),
            Err(MotionError::NoHome)
        );
        assert_eq!(fresh_state, before);
    }

    #[test]
    fn remote_portal_uses_protected_destination_spawn_and_protects_spawn_exit() {
        let profile = MotionProfile::Open;
        let pk = author();
        let mut game = open_game();
        {
            let haven = game.realms.get_mut("haven").unwrap();
            haven.buildings.insert(
                "1,8".into(),
                Building {
                    kind: "portal".into(),
                    by: pk.clone(),
                    label: "ember".into(),
                    growth: 0,
                    x: 1,
                    z: 8,
                },
            );
        }
        let world = MotionWorld::from_game(&game, "haven").unwrap();
        assert_eq!(world.override_at(Tile { x: 1, z: 8 }), Some(OverrideKind::Door));
        let mut state = spawn_anchor_state();
        let travel = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Act(V2Action::Travel { x: 1, z: 8 }),
        };
        let result =
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "t1", &travel)
                .unwrap();
        assert_eq!(result.realm, "ember");
        // Destination spawn is protected (0,8), never the source portal tile.
        assert_eq!(result.anchor.tile, SPAWN_TILE);
        assert_eq!(result.landing, Some(SPAWN_TILE));
        assert_eq!(state.player(&pk).unwrap().realm, "ember");

        let blocked_spawn = world.clone().with_override(SPAWN_TILE, OverrideKind::Solid);
        assert_eq!(portal_spawn(&blocked_spawn), Ok(Tile { x: 0, z: 7 }));
        assert!(has_spawn_exit(&world));

        // Build on protected spawn is rejected.
        let build_spawn = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Act(V2Action::Build {
                x: 0,
                z: 8,
                kind: "hut".into(),
                label: String::new(),
            }),
        };
        assert_eq!(
            validate_spatial_intent(profile, &world, &game, &MotionState::default(), &pk, &build_spawn),
            Err(MotionError::ProtectedSpawn)
        );

        // Enclosing the spawn corner leaves no reachable spawn exit.
        let mut walled = world.clone();
        walled.set_override(Tile { x: 0, z: 7 }, OverrideKind::Solid);
        walled.set_override(Tile { x: 1, z: 7 }, OverrideKind::Solid);
        walled.set_override(Tile { x: -1, z: 7 }, OverrideKind::Solid);
        walled.set_override(Tile { x: -1, z: 8 }, OverrideKind::Solid);
        walled.set_override(Tile { x: -1, z: 9 }, OverrideKind::Solid);
        walled.set_override(Tile { x: 0, z: 9 }, OverrideKind::Solid);
        walled.set_override(Tile { x: 1, z: 9 }, OverrideKind::Solid);
        // (1,8) is already the portal Door, so every neighbor is blocked.
        assert!(!has_spawn_exit(&walled));
    }

    #[test]
    fn fw021_open_rest_and_stewarded_signed_tick_limits() {
        let open = MotionProfile::Open;
        let mut budget = Budget {
            movement: 100,
            action: 50,
        };
        budget.rest_open();
        assert_eq!(budget, Budget { movement: 1700, action: 1650 });
        budget.rest_open();
        assert_eq!(budget, Budget { movement: 3200, action: 3200 });
        // Explicit Open Rest via intent, no client timing involved.
        let pk = author();
        let world = MotionWorld::new(7351);
        let mut game = open_game();
        let mut state = MotionState::default();
        state.players.insert(
            pk.clone(),
            PlayerMotion {
                realm: "haven".into(),
                anchor: Anchor { tile: SPAWN_TILE, revision: 0 },
                budget: Budget { movement: 10, action: 20 },
                unresolved_encounter: None,
                last_signed_tick: None,
            },
        );
        let rest = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Rest,
        };
        let applied = apply_spatial_intent(open, &world, &mut game, &mut state, &pk, "rest", &rest).unwrap();
        assert_eq!(applied.anchor.revision, 1);
        assert_eq!(state.player(&pk).unwrap().budget, Budget { movement: 1610, action: 1620 });

        // Separate quotas: movement failure leaves action untouched.
        let mut q = Budget { movement: 50, action: 3200 };
        assert_eq!(q.spend_movement(100), Err(MotionError::InsufficientMovement));
        assert_eq!(q.action, 3200);
        assert!(q.spend_action(100).is_ok());
        assert_eq!(q.action, 3100);
        assert_eq!(q.movement, 50);

        // Stewarded with P05 disabled must be an explicit unsupported state.
        let mut disabled_budget = Budget::full();
        let mut last_tick = Some(10u64);
        assert_eq!(
            reconcile_stewarded(
                MotionProfile::Stewarded { p05_enabled: false },
                &mut disabled_budget,
                &mut last_tick,
                20,
                999999,
            ),
            Err(MotionError::StewardedUnsupported)
        );
        assert_eq!(disabled_budget, Budget::full());

        // Stewarded signed tick: client clock movement never grants credit.
        let stewarded = MotionProfile::Stewarded { p05_enabled: true };
        let mut budget = Budget { movement: 1000, action: 1000 };
        let mut last_tick = Some(10u64);
        assert!(reconcile_stewarded(stewarded, &mut budget, &mut last_tick, 10, 100000).is_ok());
        assert_eq!(budget, Budget { movement: 1000, action: 1000 });
        assert!(reconcile_stewarded(stewarded, &mut budget, &mut last_tick, 10, 200000).is_ok());
        assert_eq!(budget, Budget { movement: 1000, action: 1000 });
        assert!(reconcile_stewarded(stewarded, &mut budget, &mut last_tick, 11, 200001).is_ok());
        assert_eq!(budget, Budget { movement: 1100, action: 1100 });
        // Burst caps at 800 even across a long tick gap.
        assert!(reconcile_stewarded(stewarded, &mut budget, &mut last_tick, 111, 999999).is_ok());
        assert_eq!(budget, Budget { movement: 1900, action: 1900 });
        // No simultaneous Rest refill in Stewarded.
        assert_eq!(
            validate_spatial_intent(
                stewarded,
                &world,
                &game,
                &MotionState::default(),
                &pk,
                &rest,
            ),
            Err(MotionError::RestUnsupportedInStewarded)
        );
    }

    #[test]
    fn unresolved_encounter_blocks_recall_and_return_until_deterministic_surrender() {
        let profile = MotionProfile::Open;
        let pk = author();
        let mut game = open_game();
        game.apply("home", &pk, "haven", &V1Action::Home(2, 8)).unwrap();
        let world = MotionWorld::new(7351);
        let mut state = MotionState::default();
        state.players.insert(
            pk.clone(),
            PlayerMotion {
                realm: "haven".into(),
                anchor: Anchor { tile: SPAWN_TILE, revision: 0 },
                budget: Budget::full(),
                unresolved_encounter: Some("encounter-1".into()),
                last_signed_tick: None,
            },
        );
        let recall = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Recall,
        };
        let ret = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Act(V2Action::Return),
        };
        let before = state.clone();
        assert_eq!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "r1", &recall),
            Err(MotionError::UnresolvedEncounter)
        );
        assert_eq!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "ret1", &ret),
            Err(MotionError::UnresolvedEncounter)
        );
        assert_eq!(state, before);

        // Deterministic surrender clears the encounter without items/movement.
        let surrender = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::default(),
            action: SpatialAction::Surrender,
        };
        let bag_before = game.players.get(&pk).map(|p| p.bag.clone());
        let applied =
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "s1", &surrender)
                .unwrap();
        assert_eq!(applied.anchor.tile, SPAWN_TILE);
        assert_eq!(state.player(&pk).unwrap().unresolved_encounter, None);
        assert_eq!(game.players.get(&pk).map(|p| p.bag.clone()), bag_before);
        let recall_after = SpatialIntent {
            realm: "haven".into(),
            start_revision: 1,
            route: Route::default(),
            action: SpatialAction::Recall,
        };
        assert!(
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "r2", &recall_after)
                .is_ok()
        );
    }

    #[test]
    fn move_commits_partial_journey_and_stewarded_exposes_unsupported_mode() {
        let profile = MotionProfile::Open;
        let pk = author();
        let world = MotionWorld::new(7351);
        let mut game = open_game();
        let mut state = spawn_anchor_state();
        let move_intent = SpatialIntent {
            realm: "haven".into(),
            start_revision: 0,
            route: Route::single(Direction::E, 2).unwrap(),
            action: SpatialAction::Move,
        };
        let applied =
            apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "m1", &move_intent).unwrap();
        assert_eq!(applied.anchor.tile, Tile { x: 2, z: 8 });
        assert_eq!(applied.movement_cost, 200);
        assert_eq!(applied.action_cost, 0);
        let next_move = SpatialIntent {
            realm: "haven".into(),
            start_revision: 1,
            route: Route::single(Direction::E, 1).unwrap(),
            action: SpatialAction::Move,
        };
        assert!(apply_spatial_intent(profile, &world, &mut game, &mut state, &pk, "m2", &next_move).is_ok());
        assert_eq!(state.player(&pk).unwrap().anchor.tile, Tile { x: 3, z: 8 });

        let unsupported = SpatialIntent {
            realm: "haven".into(),
            start_revision: 2,
            route: Route::default(),
            action: SpatialAction::Move,
        };
        assert_eq!(
            validate_spatial_intent(
                MotionProfile::Stewarded { p05_enabled: false },
                &world,
                &game,
                &state,
                &pk,
                &unsupported,
            ),
            Err(MotionError::StewardedUnsupported)
        );
    }

    #[test]
    fn octile_astar_tie_break_and_unreachable() {
        let world = MotionWorld::new(7351);
        let plan = find_route(&world, SPAWN_TILE, Tile { x: 2, z: 8 }).unwrap();
        assert_eq!(plan.steps, 2);
        assert_eq!(plan.cost, 200);
        assert_eq!(plan.end, Tile { x: 2, z: 8 });
        let diag = find_route(&world, Tile { x: 0, z: 8 }, Tile { x: 1, z: 7 }).unwrap();
        assert_eq!(diag.steps, 1);
        assert_eq!(diag.cost, 142);
        // Goal is enclosed by solid cells (and is itself passable inside).
        let mut walled = MotionWorld::new(7351);
        walled.set_override(Tile { x: 1, z: 0 }, OverrideKind::Solid);
        walled.set_override(Tile { x: 0, z: 1 }, OverrideKind::Solid);
        walled.set_override(Tile { x: 1, z: 1 }, OverrideKind::Solid);
        assert_eq!(
            find_route(&walled, Tile { x: 0, z: 0 }, Tile { x: 1, z: 0 }),
            Err(MotionError::BlockedTile)
        );
        // Unreachable passable goal: surround it completely.
        for dz in -1..=1 {
            for dx in -1..=1 {
                if dx == 0 && dz == 0 {
                    continue;
                }
                walled.set_override(Tile { x: 5 + dx, z: 5 + dz }, OverrideKind::Solid);
            }
        }
        assert_eq!(
            find_route(&walled, Tile { x: 0, z: 0 }, Tile { x: 5, z: 5 }),
            Err(MotionError::Unreachable)
        );
    }
}
