//! Game projection. Every failed command must leave the economy unchanged.
use super::canonical::{self, TileRule};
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
}
#[derive(Serialize, Clone, Default)]
pub struct Player {
    pub name: String,
    pub realm: String,
    pub bag: Bag,
    pub homes: Map<String, (i32, i32)>,
    pub memberships: Map<String, String>,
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
#[derive(Serialize, Clone)]
pub struct Building {
    pub kind: String,
    pub by: String,
    pub label: String,
    pub growth: u8,
    pub x: i32,
    pub z: i32,
}
#[derive(Serialize, Clone)]
pub struct Nation {
    pub name: String,
    pub closed: bool,
}
#[derive(Serialize, Clone)]
pub struct Trade {
    pub by: String,
    pub give: String,
    pub n: u32,
    pub want: String,
    pub count: u32,
    pub title: String,
}
#[derive(Serialize, Clone)]
pub struct Design {
    pub by: String,
    pub name: String,
    pub style: u8,
    pub material: String,
    pub amount: u8,
}
#[derive(Serialize, Clone, Default)]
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
#[derive(Serialize, Clone, Default)]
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
                let (k, n, tool) = match res {
                    1 | 5 => ("wood", 3, "axe"),
                    2 => ("stone", 3, "pick"),
                    3 => ("fiber", 2, ""),
                    4 => ("crystal", 1, "pick"),
                    _ => return Err("No resource on this tile"),
                };
                let amount = (n + if p.bag.get(tool).copied().unwrap_or(0) > 0 {
                    2
                } else {
                    0
                }) * w.yield_rate as u32;
                add(&mut p.bag, k, amount);
                if matches!(res, 1 | 3 | 5) {
                    add(&mut p.bag, "seed", 1);
                }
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
                add(&mut p.bag, k, q);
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
                if matches!(action, Action::Tend(..)) {
                    require(b.growth < need, "Ready for harvest")?;
                    self.realms
                        .get_mut(world)
                        .unwrap()
                        .buildings
                        .get_mut(&key)
                        .unwrap()
                        .growth += 1;
                    "watered a planting".into()
                } else {
                    require(b.growth >= need, "Water the planting first")?;
                    let k = if b.kind == "grove" { "wood" } else { "grain" };
                    let bonus =
                        if w.buildings.values().any(|b| {
                            b.kind == "mill" && (b.x - *x).abs() <= 4 && (b.z - *z).abs() <= 4
                        }) {
                            2
                        } else {
                            0
                        };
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
            Action::Here(..) => return Err("Presence is separate"),
        };
        self.history
            .push((id.into(), pk.into(), world.into(), label));
        self.players.insert(pk.into(), p);
        Ok(())
    }
}
