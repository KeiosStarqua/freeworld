//! Game projection. Every failed command must leave the economy unchanged.
use super::canonical::{self, TileRule};
use super::progression::{
    self, CharacterProgress, EffectApplication, ProgressError, Reward, SkillId,
};
use super::survival::{EffortAction, Food, SpawnAnchor, Survival, SurvivalError, SurvivalStatus};
use super::terrain::{tile, R};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap as Map, BTreeSet as Set};
type Bag = Map<String, u32>;
type Check = Result<(), &'static str>;
fn require(ok: bool, msg: &'static str) -> Check {
    if ok {
        Ok(())
    } else {
        Err(msg)
    }
}
fn survival_err(err: SurvivalError) -> &'static str {
    match err {
        SurvivalError::Downed => "Traveler is downed",
        SurvivalError::NotDowned => "Traveler is not downed",
        SurvivalError::NotEnoughStamina { .. } => "Not enough stamina",
        SurvivalError::AlreadyFull => "Hunger is already full",
        SurvivalError::NoCamp => "Rest requires your own camp or bed",
        SurvivalError::MissingRation => "Need food to rest",
        SurvivalError::NotTired => "Stamina is already full",
        SurvivalError::InvalidAmount => "Invalid amount",
        SurvivalError::Overflow => "Effort counter overflow",
        SurvivalError::Invariant(_) => "Invalid survival state",
    }
}
fn progress_err(err: ProgressError) -> &'static str {
    match err {
        ProgressError::InvalidEffectId
        | ProgressError::EmptyEffect
        | ProgressError::InvalidXp
        | ProgressError::InvalidAmount
        | ProgressError::Overflow => "Invalid progression effect",
        ProgressError::InvalidQuestDef(_)
        | ProgressError::QuestVersionMismatch
        | ProgressError::UnsupportedRepeatPolicy
        | ProgressError::InvalidProgress(_) => "Invalid quest",
        ProgressError::PrerequisiteMissing(_) => "Quest prerequisite not completed",
        ProgressError::QuestAlreadyActive(_) => "Quest already active",
        ProgressError::QuestAlreadyCompleted(_) => "Quest already completed",
        ProgressError::QuestNotActive(_) => "Quest is not active",
        ProgressError::QuestAlreadyClaimed(_) => "Quest already claimed",
        ProgressError::UnknownObjective(_) => "Unknown quest objective",
        ProgressError::QuestIncomplete(_) => "Quest is not complete",
    }
}
fn consume_one(b: &mut Bag, k: &str, missing: &'static str) -> Check {
    let n = b.get(k).copied().unwrap_or(0);
    require(n > 0, missing)?;
    let slot = b.get_mut(k).unwrap();
    *slot -= 1;
    if *slot == 0 {
        b.remove(k);
    }
    Ok(())
}
/// Apply one accepted action's XP and matching active-quest objective ticks.
/// The effect id is derived from the applied packet id, so replayed packets
/// can never award twice. Events for inactive quests are skipped.
fn apply_effects(
    p: &mut Player,
    packet_id: &str,
    xp: Option<(SkillId, u32)>,
    events: &[String],
) -> Check {
    let mut effect = EffectApplication::new(format!("action:{packet_id}"));
    if let Some((skill, amount)) = xp {
        effect = effect.with_xp(skill, amount);
    }
    let active: Vec<(String, u16, bool)> = p
        .progress
        .active_quests
        .iter()
        .map(|(quest_id, state)| (quest_id.clone(), state.version, state.completed))
        .collect();
    for (quest_id, version, completed) in active {
        if completed {
            continue;
        }
        let Some(def) = progression::quest_def(&quest_id) else {
            continue;
        };
        if def.version != version {
            continue;
        }
        for objective in &def.objectives {
            if events.iter().any(|event| event == &objective.event) {
                effect = effect.with_quest_event(quest_id.clone(), objective.id.clone(), 1);
            }
        }
    }
    if effect.xp.is_empty() && effect.quest_events.is_empty() {
        return Ok(());
    }
    p.progress.apply_effect(&effect).map_err(progress_err)?;
    Ok(())
}
fn text(v: &str, max: usize) -> Check {
    require(
        !v.trim().is_empty()
            && v.chars().count() <= max
            && v.chars()
                .all(|c| c.is_alphanumeric() || " ,.'!?-+&()".contains(c)),
        "Use letters, numbers and simple punctuation",
    )
}
fn add(b: &mut Bag, k: &str, n: u32) {
    *b.entry(k.to_string()).or_default() += n;
}
fn pay(b: &mut Bag, cost: &[(&str, u32)]) -> Check {
    // Aggregate first so repeated ingredients can never overdraw.
    let mut bill = Bag::new();
    for (k, n) in cost {
        add(&mut bill, k, *n)
    }
    require(
        bill.iter()
            .all(|(k, n)| b.get(k).copied().unwrap_or(0) >= *n),
        "Gather more materials first",
    )?;
    for (k, n) in bill {
        *b.get_mut(&k).unwrap() -= n;
    }
    Ok(())
}
#[derive(Serialize, Deserialize, Debug, Clone)]
pub enum Action {
    Name(String),
    Gather(i32, i32),
    Craft(String),
    Build(i32, i32, String, String),
    Remove(i32, i32),
    Tend(i32, i32),
    Reap(i32, i32),
    Home(i32, i32),
    Nation(String),
    Join(String),
    Law(bool),
    Leave,
    Offer(String, u32, String, u32, String),
    Buy(String),
    Cancel(String),
    Realm(String, u32, u8, u8, bool),
    Travel(i32, i32),
    Return,
    Design(String, u8, String, u8),
    Note(i32, i32, String),
    Here(i32, i32, i32),
    Eat(String),
    Rest(i32, i32),
    QuestAccept(String),
    QuestClaim(String),
}
fn default_survival() -> Survival {
    Survival::new(SpawnAnchor {
        realm: "haven".into(),
        x: 0,
        z: 8,
    })
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct Player {
    pub name: String,
    pub realm: String,
    pub bag: Bag,
    pub homes: Map<String, (i32, i32)>,
    pub memberships: Map<String, String>,
    #[serde(default = "default_survival")]
    pub survival: Survival,
    #[serde(default)]
    pub progress: CharacterProgress,
}
impl Default for Player {
    fn default() -> Self {
        Self {
            name: String::new(),
            realm: String::new(),
            bag: Bag::new(),
            homes: Map::new(),
            memberships: Map::new(),
            survival: default_survival(),
            progress: CharacterProgress::new(),
        }
    }
}
impl Player {
    fn new(pk: &str) -> Self {
        Self {
            name: format!("Scout {}", &pk[..5]),
            realm: "haven".into(),
            ..Default::default()
        }
    }
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Building {
    pub kind: String,
    pub by: String,
    pub label: String,
    pub growth: u8,
    pub x: i32,
    pub z: i32,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Nation {
    pub name: String,
    pub closed: bool,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Trade {
    pub by: String,
    pub give: String,
    pub n: u32,
    pub want: String,
    pub count: u32,
    pub title: String,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Design {
    pub by: String,
    pub name: String,
    pub style: u8,
    pub material: String,
    pub amount: u8,
}
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Realm {
    pub name: String,
    pub seed: u32,
    pub yield_rate: u8,
    pub grow: u8,
    pub commons: bool,
    pub by: String,
    pub buildings: Map<String, Building>,
    pub cleared: Set<String>,
    pub nations: Map<String, Nation>,
    pub trades: Map<String, Trade>,
    pub notes: Map<String, (String, String)>,
}
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Game {
    pub players: Map<String, Player>,
    pub realms: Map<String, Realm>,
    pub designs: Map<String, Design>,
    pub history: Vec<(String, String, String, String)>,
    #[serde(skip)]
    pub canonical: bool,
}
pub fn pos(x: i32, z: i32) -> Result<String, &'static str> {
    require(
        (-R..=R).contains(&x) && (-R..=R).contains(&z),
        "Outside the map",
    )?;
    Ok(format!("{x},{z}"))
}
fn pos_for(canonical: bool, x: i32, z: i32) -> Result<String, &'static str> {
    require(
        if canonical {
            canonical::in_bounds(x, z)
        } else {
            (-R..=R).contains(&x) && (-R..=R).contains(&z)
        },
        "Outside the map",
    )?;
    Ok(format!("{x},{z}"))
}
fn rule_at(canonical: bool, seed: u32, x: i32, z: i32) -> TileRule {
    if canonical {
        canonical::tile_rule(x, z)
    } else {
        let (height, resource) = tile(seed, x, z);
        TileRule {
            height,
            water: height <= 0,
            resource,
            structure: false,
        }
    }
}
impl Realm {
    fn claim(&self, x: i32, z: i32) -> Option<&str> {
        self.buildings
            .values()
            .find(|b| b.kind == "hall" && (b.x - x).abs() <= 4 && (b.z - z).abs() <= 4)
            .map(|b| b.by.as_str())
    }
    fn access(&self, x: i32, z: i32, member: &str) -> Check {
        if let Some(owner) = self.claim(x, z) {
            let closed = self.nations.get(owner).map(|n| n.closed).unwrap_or(true);
            require(
                !closed || member == owner,
                "This village reserves land for members",
            )?;
        }
        Ok(())
    }
}
pub fn recipes() -> Map<&'static str, Vec<(&'static str, u32)>> {
    Map::from([
        ("axe", vec![("wood", 2), ("stone", 2)]),
        ("plank", vec![("wood", 2)]),
        ("cloth", vec![("fiber", 2)]),
        ("lantern", vec![("crystal", 1), ("wood", 1)]),
        ("bread", vec![("grain", 2)]),
        ("pick", vec![("stone", 3), ("wood", 1)]),
    ])
}
pub fn costs() -> Map<&'static str, Vec<(&'static str, u32)>> {
    Map::from([
        ("hut", vec![("plank", 2), ("stone", 2)]),
        ("hall", vec![("plank", 3), ("stone", 3), ("cloth", 1)]),
        ("farm", vec![("wood", 1), ("seed", 1)]),
        ("grove", vec![("seed", 1)]),
        ("bridge", vec![("wood", 2)]),
        ("portal", vec![("stone", 2), ("crystal", 1)]),
        ("beacon", vec![("lantern", 1)]),
        ("fence", vec![("wood", 1)]),
        ("path", vec![("stone", 1)]),
        ("mill", vec![("plank", 2), ("cloth", 1)]),
        ("tent", vec![("cloth", 1), ("wood", 1)]),
    ])
}
fn known(k: &str, designs: &Map<String, Design>) -> bool {
    ["wood", "fiber", "stone", "seed", "grain", "crystal"].contains(&k)
        || recipes().contains_key(k)
        || designs.contains_key(k)
}
impl Game {
    pub fn new(profile: super::profile::Profile) -> Self {
        let mut g = Self {
            canonical: profile.canonical,
            ..Self::default()
        };
        for (id, name, seed, yield_rate, grow) in [
            (
                "haven",
                "Haven",
                profile.seed,
                profile.yield_rate,
                profile.grow,
            ),
            ("ember", "Ember Reach", 81924, 2, 3),
        ] {
            g.realms.insert(
                id.into(),
                Realm {
                    name: name.into(),
                    commons: id == "haven" && profile.commons,
                    seed,
                    yield_rate,
                    grow,
                    ..Default::default()
                },
            );
        }
        g
    }
    pub fn apply(&mut self, id: &str, pk: &str, world: &str, action: &Action) -> Check {
        let canonical = self.canonical;
        let mut p = self
            .players
            .get(pk)
            .cloned()
            .unwrap_or_else(|| Player::new(pk));
        require(p.realm == world, "Player is in a different realm")?;
        let w = self.realms.get(world).ok_or("Unknown realm")?;
        let member = p.memberships.get(world).cloned().unwrap_or_default();
        let label = match action {
            Action::Name(name) => {
                text(name, 20)?;
                p.name = name.clone();
                format!("now travels as {name}")
            }
            Action::Gather(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                w.access(*x, *z, &member)?;
                require(
                    !w.cleared.contains(&key) && !w.buildings.contains_key(&key),
                    "Already gathered",
                )?;
                let res = rule_at(canonical, w.seed, *x, *z).resource;
                let (k, n, tool, effort, skill) = match res {
                    1 | 5 => ("wood", 3, "axe", EffortAction::Gather, SkillId::Woodcutting),
                    2 => ("stone", 3, "pick", EffortAction::Mining, SkillId::Mining),
                    3 => ("fiber", 2, "", EffortAction::Gather, SkillId::Farming),
                    4 => ("crystal", 1, "pick", EffortAction::Mining, SkillId::Mining),
                    _ => return Err("No resource on this tile"),
                };
                let amount = (n + if p.bag.get(tool).copied().unwrap_or(0) > 0 {
                    2
                } else {
                    0
                }) * w.yield_rate as u32;
                p.survival.spend_effort(effort).map_err(survival_err)?;
                add(&mut p.bag, k, amount);
                if matches!(res, 1 | 3 | 5) {
                    add(&mut p.bag, "seed", 1);
                }
                let events = vec![
                    "move:resource".to_string(),
                    format!("gather:{k}"),
                ];
                apply_effects(&mut p, id, Some((skill, 1)), &events)?;
                self.realms.get_mut(world).unwrap().cleared.insert(key);
                format!("gathered {amount} {k}")
            }
            Action::Craft(k) => {
                let (name, q) = if let Some(d) = self.designs.get(k) {
                    pay(&mut p.bag, &[(&d.material, d.amount as u32)])?;
                    (d.name.clone(), 1)
                } else {
                    let r = recipes();
                    let cost = r.get(k.as_str()).ok_or("Unknown recipe")?;
                    pay(&mut p.bag, cost)?;
                    (k.clone(), if k == "plank" { 2 } else { 1 })
                };
                p.survival
                    .spend_effort(EffortAction::Craft)
                    .map_err(survival_err)?;
                add(&mut p.bag, k, q);
                let mut events = vec![format!("craft:{k}")];
                if matches!(k.as_str(), "axe" | "pick") {
                    events.push("craft:tool".into());
                }
                if k == "bread" {
                    events.push("cook:bread".into());
                }
                apply_effects(&mut p, id, Some((SkillId::Crafting, 3)), &events)?;
                format!("crafted {name}")
            }
            Action::Build(x, z, kind, label) => {
                let key = pos_for(canonical, *x, *z)?;
                require(!w.buildings.contains_key(&key), "Tile already built on")?;
                let rule = rule_at(canonical, w.seed, *x, *z);
                require(
                    !rule.water || kind == "bridge",
                    "Build on dry land or use a bridge",
                )?;
                require(rule.height < 64, "Summit is too steep")?;
                require(!rule.structure, "Something is already here")?;
                require(
                    rule.resource == 0 || w.cleared.contains(&key),
                    "Gather the resource first",
                )?;
                w.access(*x, *z, &member)?;
                match kind.as_str() {
                    "portal" => require(
                        label != world && self.realms.contains_key(label),
                        "Select another realm",
                    )?,
                    "hall" => {
                        text(label, 24)?;
                        require(!w.commons, "This world is common land")?;
                        require(member.is_empty(), "Leave your current nation first")?;
                        require(
                            !w.buildings.values().any(|b| {
                                b.kind == "hall"
                                    && (b.by == pk
                                        || ((b.x - *x).abs() <= 8 && (b.z - *z).abs() <= 8))
                            }),
                            "One hall each, at least nine tiles apart",
                        )?;
                    }
                    _ => require(label.is_empty(), "Unexpected building label")?,
                }
                let name = if let Some(d) = self.designs.get(kind) {
                    pay(&mut p.bag, &[(kind, 1)])?;
                    d.name.clone()
                } else {
                    let c = costs();
                    pay(&mut p.bag, c.get(kind.as_str()).ok_or("Unknown building")?)?;
                    kind.clone()
                };
                p.survival
                    .spend_effort(EffortAction::Build)
                    .map_err(survival_err)?;
                let mut events = vec![format!("build:{kind}")];
                match kind.as_str() {
                    "hut" | "tent" => events.push("build:hut".into()),
                    "campfire" => events.push("build:campfire".into()),
                    "farm" => events.push("plant:seed".into()),
                    _ => {}
                }
                apply_effects(&mut p, id, Some((SkillId::Construction, 5)), &events)?;
                if kind == "hall" {
                    p.memberships.insert(world.into(), pk.into());
                }
                if kind == "hut" {
                    p.homes.insert(world.into(), (*x, *z));
                }
                self.realms.get_mut(world).unwrap().buildings.insert(
                    key,
                    Building {
                        kind: kind.clone(),
                        by: pk.into(),
                        x: *x,
                        z: *z,
                        label: label.clone(),
                        growth: 0,
                    },
                );
                if kind == "hall" {
                    format!("founded {label} at {x}, {z}")
                } else {
                    format!("built {name} at {x}, {z}")
                }
            }
            Action::Remove(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                let b = w.buildings.get(&key).ok_or("No building")?;
                require(
                    b.by == pk && b.kind != "hall",
                    "Only owners can remove structures. Halls are permanent",
                )?;
                let name = b.kind.clone();
                self.realms.get_mut(world).unwrap().buildings.remove(&key);
                format!("removed {name}")
            }
            Action::Tend(x, z) | Action::Reap(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                let b = w.buildings.get(&key).ok_or("No planting here")?;
                require(
                    b.by == pk && matches!(b.kind.as_str(), "farm" | "grove"),
                    "Choose your own farm or grove",
                )?;
                let need = w.grow;
                let kind = b.kind.clone();
                let tending = matches!(action, Action::Tend(..));
                if tending {
                    require(b.growth < need, "Ready for harvest")?;
                } else {
                    require(b.growth >= need, "Water the planting first")?;
                }
                p.survival
                    .spend_effort(EffortAction::Tend)
                    .map_err(survival_err)?;
                if tending {
                    let events = vec!["tend:crop".to_string(), format!("tend:{kind}")];
                    apply_effects(&mut p, id, Some((SkillId::Farming, 3)), &events)?;
                    self.realms
                        .get_mut(world)
                        .unwrap()
                        .buildings
                        .get_mut(&key)
                        .unwrap()
                        .growth += 1;
                    "watered a planting".into()
                } else {
                    let k = if kind == "grove" { "wood" } else { "grain" };
                    let bonus =
                        if w.buildings.values().any(|b| {
                            b.kind == "mill" && (b.x - *x).abs() <= 4 && (b.z - *z).abs() <= 4
                        }) {
                            2
                        } else {
                            0
                        };
                    let events = vec![
                        "harvest:crop".to_string(),
                        format!("harvest:{k}"),
                    ];
                    apply_effects(&mut p, id, Some((SkillId::Farming, 3)), &events)?;
                    add(&mut p.bag, k, 3 + bonus);
                    add(&mut p.bag, "seed", 1);
                    self.realms
                        .get_mut(world)
                        .unwrap()
                        .buildings
                        .get_mut(&key)
                        .unwrap()
                        .growth = 0;
                    format!("harvested {k}")
                }
            }
            Action::Home(x, z) => {
                pos_for(canonical, *x, *z)?;
                let rule = rule_at(canonical, w.seed, *x, *z);
                require(!rule.water && rule.height > 0, "Mark dry land")?;
                p.homes.insert(world.into(), (*x, *z));
                "marked home".into()
            }
            Action::Nation(name) => {
                text(name, 24)?;
                require(
                    member == pk && !w.nations.contains_key(pk),
                    "Found a village first",
                )?;
                self.realms.get_mut(world).unwrap().nations.insert(
                    pk.into(),
                    Nation {
                        name: name.clone(),
                        closed: true,
                    },
                );
                format!("proclaimed {name}")
            }
            Action::Join(owner) => {
                require(member.is_empty(), "Already a member")?;
                let n = w.nations.get(owner).ok_or("Unknown nation")?;
                p.memberships.insert(world.into(), owner.clone());
                format!("joined {}", n.name)
            }
            Action::Leave => {
                require(
                    !member.is_empty() && member != pk,
                    "Founders stay with their village",
                )?;
                p.memberships.remove(world);
                "left a nation".into()
            }
            Action::Law(closed) => {
                self.realms
                    .get_mut(world)
                    .unwrap()
                    .nations
                    .get_mut(pk)
                    .ok_or("Only founders set laws")?
                    .closed = *closed;
                if *closed {
                    "reserved village land for members".into()
                } else {
                    "opened village land to visitors".into()
                }
            }
            Action::Offer(give, n, want, count, title) => {
                require(
                    *n > 0
                        && *n <= 999
                        && *count > 0
                        && *count <= 999
                        && give != want
                        && known(give, &self.designs)
                        && known(want, &self.designs),
                    "Choose two different goods and quantities 1–999",
                )?;
                if !title.is_empty() {
                    text(title, 48)?;
                }
                pay(&mut p.bag, &[(give, *n)])?;
                self.realms.get_mut(world).unwrap().trades.insert(
                    id.into(),
                    Trade {
                        by: pk.into(),
                        give: give.clone(),
                        n: *n,
                        want: want.clone(),
                        count: *count,
                        title: title.clone(),
                    },
                );
                if title.is_empty() {
                    "listed a trade".into()
                } else {
                    format!("posted a quest · {title}")
                }
            }
            Action::Buy(order) => {
                let t = w.trades.get(order).ok_or("Listing already closed")?;
                require(t.by != pk, "This is your listing")?;
                pay(&mut p.bag, &[(&t.want, t.count)])?;
                add(&mut p.bag, &t.give, t.n);
                add(
                    &mut self.players.get_mut(&t.by).unwrap().bag,
                    &t.want,
                    t.count,
                );
                self.realms.get_mut(world).unwrap().trades.remove(order);
                "completed an exchange".into()
            }
            Action::Cancel(order) => {
                let t = w.trades.get(order).ok_or("Listing already closed")?;
                require(t.by == pk, "Only the seller can cancel")?;
                add(&mut p.bag, &t.give, t.n);
                self.realms.get_mut(world).unwrap().trades.remove(order);
                "withdrew a listing".into()
            }
            Action::Realm(name, seed, y, g, c) => {
                text(name, 28)?;
                require(
                    (1..=4).contains(y) && (1..=6).contains(g),
                    "Yield 1–4 and growth 1–6",
                )?;
                self.realms.insert(
                    id.into(),
                    Realm {
                        name: name.clone(),
                        seed: *seed,
                        yield_rate: *y,
                        grow: *g,
                        commons: *c,
                        by: pk.into(),
                        ..Default::default()
                    },
                );
                format!("charted {name}")
            }
            Action::Travel(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                let b = w.buildings.get(&key).ok_or("No gateway here")?;
                require(b.kind == "portal", "Choose a gateway")?;
                p.realm = b.label.clone();
                format!("entered {}", self.realms[&p.realm].name)
            }
            Action::Return => {
                require(world != "haven", "Already in Haven")?;
                p.realm = "haven".into();
                "returned to Haven".into()
            }
            Action::Design(name, style, material, amount) => {
                text(name, 22)?;
                require(
                    *style < 6
                        && [
                            "wood", "stone", "crystal", "grain", "cloth", "bread", "plank", "fiber",
                        ]
                        .contains(&material.as_str())
                        && (1..=24).contains(amount),
                    "Invalid design",
                )?;
                self.designs.insert(
                    id.into(),
                    Design {
                        by: pk.into(),
                        name: name.clone(),
                        style: *style,
                        material: material.clone(),
                        amount: *amount,
                    },
                );
                format!("published the {name} recipe")
            }
            Action::Note(x, z, msg) => {
                text(msg, 80)?;
                let key = pos_for(canonical, *x, *z)?;
                w.access(*x, *z, &member)?;
                require(
                    w.notes.get(&key).is_none_or(|n| n.0 == pk),
                    "A traveler has left a note here",
                )?;
                self.realms
                    .get_mut(world)
                    .unwrap()
                    .notes
                    .insert(key, (pk.into(), msg.clone()));
                format!("left a field note at {x}, {z}")
            }
            Action::Eat(item) => {
                let food = match item.as_str() {
                    "berries" => Food::Berries,
                    "bread" => Food::Bread,
                    "stew" => Food::Stew,
                    _ => return Err("Unknown food"),
                };
                require(
                    p.bag.get(item).copied().unwrap_or(0) > 0,
                    "Missing food",
                )?;
                p.survival.eat(food).map_err(survival_err)?;
                consume_one(&mut p.bag, item, "Missing food")?;
                let events = vec![format!("eat:{item}")];
                apply_effects(&mut p, id, None, &events)?;
                format!("ate {item}")
            }
            Action::Rest(x, z) => {
                let key = pos_for(canonical, *x, *z)?;
                let b = w
                    .buildings
                    .get(&key)
                    .ok_or("Rest requires your own camp or bed")?;
                require(
                    b.by == pk && matches!(b.kind.as_str(), "hut" | "tent" | "hall"),
                    "Rest requires your own camp or bed",
                )?;
                require(
                    p.survival.status != SurvivalStatus::Downed,
                    "Traveler is downed",
                )?;
                let ration = ["bread", "berries", "stew"]
                    .into_iter()
                    .find(|item| p.bag.get(*item).copied().unwrap_or(0) > 0)
                    .ok_or("Need food to rest")?;
                p.survival.rest(true, true).map_err(survival_err)?;
                consume_one(&mut p.bag, ration, "Need food to rest")?;
                let events = vec!["rest".to_string()];
                apply_effects(&mut p, id, None, &events)?;
                "rested".into()
            }
            Action::QuestAccept(quest_id) => {
                let def = progression::quest_def(quest_id).ok_or("Unknown quest")?;
                p.progress.accept_quest(&def).map_err(progress_err)?;
                format!("accepted {}", def.id)
            }
            Action::QuestClaim(quest_id) => {
                let def = progression::quest_def(quest_id).ok_or("Unknown quest")?;
                let claim = p.progress.claim_quest(&def).map_err(progress_err)?;
                for reward in &claim.rewards {
                    if let Reward::Item { item_id, qty } = reward {
                        let entry = p.bag.entry(item_id.clone()).or_insert(0);
                        *entry = entry.checked_add(*qty).ok_or("Too many items")?;
                    }
                }
                format!("claimed {}", def.id)
            }
            Action::Here(..) => return Err("Presence is separate"),
        };
        self.history
            .push((id.into(), pk.into(), world.into(), label));
        self.players.insert(pk.into(), p);
        Ok(())
    }
}
