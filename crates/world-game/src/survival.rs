//! Deterministic integer-only survival rules.
//!
//! No wall-clock or random input is consulted. Effort advances a monotonic
//! counter; every ten effort units spend one hunger. At zero hunger strenuous
//! effort costs HP equal to the effort's stamina cost instead of softlocking.
use serde::{Deserialize, Serialize};
use std::fmt;

pub const MAX_STAT: u8 = 100;
pub const STARTING_HP: u8 = 100;
pub const STARTING_HUNGER: u8 = 80;
pub const STARTING_STAMINA: u8 = 100;
pub const REST_STAMINA_RECOVERY: u8 = 40;
pub const REST_HP_RECOVERY: u8 = 5;
pub const EFFORT_PER_HUNGER: u64 = 10;
pub const RESPAWN_HP: u8 = 50;
pub const RESPAWN_STAMINA: u8 = 100;
pub const REVIVE_HP: u8 = 25;
pub const REVIVE_STAMINA: u8 = 25;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpawnAnchor {
    pub realm: String,
    pub x: i32,
    pub z: i32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum SurvivalStatus {
    Alive,
    Downed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum EffortAction {
    Gather,
    Mining,
    Build,
    Craft,
    Tend,
}

impl EffortAction {
    /// Stamina cost of an accepted effort action.
    pub const fn stamina_cost(self) -> u8 {
        match self {
            EffortAction::Gather => 4,
            EffortAction::Mining => 6,
            EffortAction::Build => 8,
            EffortAction::Craft => 2,
            EffortAction::Tend => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Food {
    Berries,
    Bread,
    Stew,
}

impl Food {
    /// Hunger restored by one serving (before clamping to 100).
    pub const fn hunger(self) -> u8 {
        match self {
            Food::Berries => 8,
            Food::Bread => 20,
            Food::Stew => 35,
        }
    }

    /// Matching inventory item id.
    pub const fn item_id(self) -> &'static str {
        match self {
            Food::Berries => "berries",
            Food::Bread => "bread",
            Food::Stew => "stew",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Survival {
    pub hp: u8,
    pub hunger: u8,
    pub stamina: u8,
    pub status: SurvivalStatus,
    pub effort_counter: u64,
    pub spawn_anchor: SpawnAnchor,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SurvivalReceipt {
    pub hp: u8,
    pub hunger: u8,
    pub stamina: u8,
    pub status: SurvivalStatus,
    pub effort_counter: u64,
    pub hp_delta: i16,
    pub hunger_delta: i16,
    pub stamina_delta: i16,
    pub starvation_damage: u8,
    pub ration_consumed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SurvivalError {
    Downed,
    NotDowned,
    NotEnoughStamina { required: u8, available: u8 },
    AlreadyFull,
    AlreadyHealed,
    NoCamp,
    MissingRation,
    NotTired,
    InvalidAmount,
    Overflow,
    Invariant(&'static str),
}

impl fmt::Display for SurvivalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SurvivalError::Downed => write!(f, "traveler is downed"),
            SurvivalError::NotDowned => write!(f, "traveler is not downed"),
            SurvivalError::NotEnoughStamina { required, available } => {
                write!(f, "needs {required} stamina, has {available}")
            }
            SurvivalError::AlreadyFull => write!(f, "hunger is already full"),
            SurvivalError::AlreadyHealed => write!(f, "health is already full"),
            SurvivalError::NoCamp => write!(f, "rest requires a camp or bed"),
            SurvivalError::MissingRation => write!(f, "rest requires a ration"),
            SurvivalError::NotTired => write!(f, "stamina is already full"),
            SurvivalError::InvalidAmount => write!(f, "invalid amount"),
            SurvivalError::Overflow => write!(f, "integer overflow"),
            SurvivalError::Invariant(what) => write!(f, "survival invariant violated: {what}"),
        }
    }
}

impl std::error::Error for SurvivalError {}

impl Survival {
    /// Starting state: 100 HP, 80 hunger, 100 stamina, alive, no effort yet.
    pub fn new(spawn_anchor: SpawnAnchor) -> Self {
        Survival {
            hp: STARTING_HP,
            hunger: STARTING_HUNGER,
            stamina: STARTING_STAMINA,
            status: SurvivalStatus::Alive,
            effort_counter: 0,
            spawn_anchor,
        }
    }

    pub fn validate(&self) -> Result<(), SurvivalError> {
        if self.hp > MAX_STAT || self.hunger > MAX_STAT || self.stamina > MAX_STAT {
            return Err(SurvivalError::Invariant("stat above maximum"));
        }
        match self.status {
            SurvivalStatus::Alive if self.hp == 0 => {
                return Err(SurvivalError::Invariant("alive with zero hp"));
            }
            SurvivalStatus::Downed if self.hp != 0 => {
                return Err(SurvivalError::Invariant("downed with positive hp"));
            }
            _ => {}
        }
        Ok(())
    }

    fn receipt(
        &self,
        before: &Survival,
        starvation_damage: u8,
        ration_consumed: bool,
    ) -> SurvivalReceipt {
        SurvivalReceipt {
            hp: self.hp,
            hunger: self.hunger,
            stamina: self.stamina,
            status: self.status,
            effort_counter: self.effort_counter,
            hp_delta: self.hp as i16 - before.hp as i16,
            hunger_delta: self.hunger as i16 - before.hunger as i16,
            stamina_delta: self.stamina as i16 - before.stamina as i16,
            starvation_damage,
            ration_consumed,
        }
    }

    /// Apply one accepted effort action. Invalid or downed actions do not
    /// mutate the state. Hunger drops by one per ten total effort; at zero
    /// hunger the action costs HP equal to its stamina cost.
    pub fn spend_effort(&mut self, action: EffortAction) -> Result<SurvivalReceipt, SurvivalError> {
        self.spend_effort_cost(action, action.stamina_cost())
    }

    /// Spend effort with a cost adjusted by progression milestones (never below
    /// one). The cost is the stamina paid and the effort counted toward hunger.
    pub fn spend_effort_cost(
        &mut self,
        _action: EffortAction,
        cost: u8,
    ) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        if cost == 0 {
            return Err(SurvivalError::InvalidAmount);
        }
        if self.stamina < cost {
            return Err(SurvivalError::NotEnoughStamina {
                required: cost,
                available: self.stamina,
            });
        }
        let before = self.clone();
        let next_counter = self
            .effort_counter
            .checked_add(cost as u64)
            .ok_or(SurvivalError::Overflow)?;
        let old_units = self.effort_counter / EFFORT_PER_HUNGER;
        let new_units = next_counter / EFFORT_PER_HUNGER;
        let hunger_drop = (new_units - old_units).min(u8::MAX as u64) as u8;
        let next_hunger = self.hunger.saturating_sub(hunger_drop);
        let starvation = self.hunger == 0;
        let next_hp = if starvation {
            self.hp.saturating_sub(cost)
        } else {
            self.hp
        };
        let starvation_damage = self.hp - next_hp;
        let next_status = if next_hp == 0 {
            SurvivalStatus::Downed
        } else {
            SurvivalStatus::Alive
        };

        self.effort_counter = next_counter;
        self.hunger = next_hunger;
        self.stamina -= cost;
        self.hp = next_hp;
        self.status = next_status;
        Ok(self.receipt(&before, starvation_damage, false))
    }

    /// Eat one serving of food. Eating at full hunger is rejected unchanged.
    pub fn eat(&mut self, food: Food) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        if self.hunger >= MAX_STAT {
            return Err(SurvivalError::AlreadyFull);
        }
        let before = self.clone();
        self.hunger = self.hunger.saturating_add(food.hunger()).min(MAX_STAT);
        Ok(self.receipt(&before, 0, false))
    }

    /// Rest at an owned/shared camp with a ration, restoring 40 stamina and a
    /// small amount of HP (clamped to 100). The caller spends the ration when
    /// this succeeds. Resting is rejected when both stamina is full and HP is
    /// full.
    pub fn rest(&mut self, at_camp: bool, with_ration: bool) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        if !at_camp {
            return Err(SurvivalError::NoCamp);
        }
        if !with_ration {
            return Err(SurvivalError::MissingRation);
        }
        if self.stamina >= MAX_STAT && self.hp >= MAX_STAT {
            return Err(SurvivalError::NotTired);
        }
        let before = self.clone();
        self.stamina = self
            .stamina
            .saturating_add(REST_STAMINA_RECOVERY)
            .min(MAX_STAT);
        self.hp = self
            .hp
            .saturating_add(REST_HP_RECOVERY)
            .min(MAX_STAT);
        Ok(self.receipt(&before, 0, true))
    }

    /// Drink water: restores hunger (clamped to 100), like a small meal.
    pub fn drink(&mut self, hunger: u8) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        if hunger == 0 {
            return Err(SurvivalError::InvalidAmount);
        }
        if self.hunger >= MAX_STAT {
            return Err(SurvivalError::AlreadyFull);
        }
        let before = self.clone();
        self.hunger = self.hunger.saturating_add(hunger).min(MAX_STAT);
        Ok(self.receipt(&before, 0, false))
    }

    /// Heal with a medical item (bandage). Rejected at full HP or while downed;
    /// the caller spends the item only when this succeeds.
    pub fn heal(&mut self, amount: u8) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        if amount == 0 {
            return Err(SurvivalError::InvalidAmount);
        }
        if self.hp >= MAX_STAT {
            return Err(SurvivalError::AlreadyHealed);
        }
        let before = self.clone();
        self.hp = self.hp.saturating_add(amount).min(MAX_STAT);
        Ok(self.receipt(&before, 0, false))
    }

    /// Copy the final combat HP/stamina back into the shared survival state
    /// once an encounter settles. A downed combatant downs the traveler.
    pub fn sync_from_combat(&mut self, hp: u16, stamina: u16) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        let before = self.clone();
        let next_hp = hp.min(MAX_STAT as u16) as u8;
        self.hp = next_hp;
        self.stamina = stamina.min(MAX_STAT as u16) as u8;
        if self.hp == 0 {
            self.status = SurvivalStatus::Downed;
        }
        Ok(self.receipt(&before, 0, false))
    }

    /// Apply damage from an accepted hostile/environmental effect.
    pub fn damage(&mut self, amount: u8) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status == SurvivalStatus::Downed {
            return Err(SurvivalError::Downed);
        }
        if amount == 0 {
            return Err(SurvivalError::InvalidAmount);
        }
        let before = self.clone();
        self.hp = self.hp.saturating_sub(amount);
        if self.hp == 0 {
            self.status = SurvivalStatus::Downed;
        }
        Ok(self.receipt(&before, 0, false))
    }

    /// Respawn a downed traveler at the stored spawn anchor with 50 HP and
    /// full stamina. Only valid while downed.
    pub fn respawn(&mut self) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status != SurvivalStatus::Downed {
            return Err(SurvivalError::NotDowned);
        }
        let before = self.clone();
        self.hp = RESPAWN_HP;
        self.stamina = RESPAWN_STAMINA;
        self.status = SurvivalStatus::Alive;
        Ok(self.receipt(&before, 0, false))
    }

    /// Revive a downed traveler with 25 HP and 25 stamina. Only valid while
    /// downed; the caller enforces who is permitted to revive.
    pub fn revive(&mut self) -> Result<SurvivalReceipt, SurvivalError> {
        if self.status != SurvivalStatus::Downed {
            return Err(SurvivalError::NotDowned);
        }
        let before = self.clone();
        self.hp = REVIVE_HP;
        self.stamina = REVIVE_STAMINA;
        self.status = SurvivalStatus::Alive;
        Ok(self.receipt(&before, 0, false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn anchor() -> SpawnAnchor {
        SpawnAnchor {
            realm: "haven".into(),
            x: 3,
            z: -4,
        }
    }

    fn fresh() -> Survival {
        Survival::new(anchor())
    }

    #[test]
    fn starting_values_and_validation() {
        let s = fresh();
        assert_eq!((s.hp, s.hunger, s.stamina), (100, 80, 100));
        assert_eq!(s.status, SurvivalStatus::Alive);
        assert_eq!(s.effort_counter, 0);
        assert_eq!(s.spawn_anchor, anchor());
        assert_eq!(s.validate(), Ok(()));

        let mut bad = fresh();
        bad.hp = 101;
        assert_eq!(bad.validate(), Err(SurvivalError::Invariant("stat above maximum")));
        let mut bad = fresh();
        bad.hp = 0;
        assert!(bad.validate().is_err());
        let mut bad = fresh();
        bad.status = SurvivalStatus::Downed;
        assert!(bad.validate().is_err());
    }

    #[test]
    fn effort_costs_match_balanced_defaults() {
        assert_eq!(EffortAction::Gather.stamina_cost(), 4);
        assert_eq!(EffortAction::Mining.stamina_cost(), 6);
        assert_eq!(EffortAction::Build.stamina_cost(), 8);
        assert_eq!(EffortAction::Craft.stamina_cost(), 2);
        assert_eq!(EffortAction::Tend.stamina_cost(), 2);
    }

    #[test]
    fn effort_spends_stamina_and_hunger_per_ten_effort() {
        let mut s = fresh();
        s.spend_effort(EffortAction::Gather).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (96, 80, 4));
        s.spend_effort(EffortAction::Gather).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (92, 80, 8));
        let receipt = s.spend_effort(EffortAction::Gather).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (88, 79, 12));
        assert_eq!(receipt.hunger_delta, -1);
        assert_eq!(receipt.stamina_delta, -4);
        assert_eq!(receipt.starvation_damage, 0);

        // Build 8 then Craft 2 crosses the 10-effort threshold exactly.
        let mut s = fresh();
        s.spend_effort(EffortAction::Build).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (92, 80, 8));
        s.spend_effort(EffortAction::Craft).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (90, 79, 10));
        s.spend_effort(EffortAction::Mining).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (84, 79, 16));
        s.spend_effort(EffortAction::Tend).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (82, 79, 18));
        s.spend_effort(EffortAction::Tend).unwrap();
        assert_eq!((s.stamina, s.hunger, s.effort_counter), (80, 78, 20));
        assert_eq!(s.validate(), Ok(()));
    }

    #[test]
    fn insufficient_stamina_and_overflow_do_not_mutate() {
        let mut s = fresh();
        s.stamina = 3;
        let snapshot = s.clone();
        assert_eq!(
            s.spend_effort(EffortAction::Gather).unwrap_err(),
            SurvivalError::NotEnoughStamina {
                required: 4,
                available: 3
            }
        );
        assert_eq!(s, snapshot);
        // Zero cost is invalid and does not mutate.
        assert_eq!(
            s.spend_effort_cost(EffortAction::Gather, 0).unwrap_err(),
            SurvivalError::InvalidAmount
        );
        assert_eq!(s, snapshot);
        // A reduced cost spends and counts exactly that cost.
        let r = s.spend_effort_cost(EffortAction::Gather, 3).unwrap();
        assert_eq!((s.stamina, s.effort_counter), (0, 3));
        assert_eq!((r.stamina_delta, r.hunger_delta), (-3, 0));

        let mut s = fresh();
        s.effort_counter = u64::MAX;
        let snapshot = s.clone();
        assert_eq!(
            s.spend_effort(EffortAction::Gather).unwrap_err(),
            SurvivalError::Overflow
        );
        assert_eq!(s, snapshot);
    }

    #[test]
    fn hunger_zero_costs_hp_and_can_down() {
        let mut s = fresh();
        s.hunger = 0;
        let receipt = s.spend_effort(EffortAction::Build).unwrap();
        assert_eq!(receipt.starvation_damage, 8);
        assert_eq!((s.hp, s.stamina, s.status), (92, 92, SurvivalStatus::Alive));
        assert_eq!(s.hunger, 0);
        assert_eq!(s.effort_counter, 8);

        let mut s = fresh();
        s.hunger = 0;
        s.hp = 4;
        let receipt = s.spend_effort(EffortAction::Gather).unwrap();
        assert_eq!((s.hp, s.status), (0, SurvivalStatus::Downed));
        assert_eq!(receipt.starvation_damage, 4);
        assert_eq!(s.validate(), Ok(()));

        let snapshot = s.clone();
        assert_eq!(
            s.spend_effort(EffortAction::Gather).unwrap_err(),
            SurvivalError::Downed
        );
        assert_eq!(
            s.eat(Food::Bread).unwrap_err(),
            SurvivalError::Downed
        );
        assert_eq!(s.rest(true, true).unwrap_err(), SurvivalError::Downed);
        assert_eq!(s, snapshot);
    }

    #[test]
    fn food_values_are_exact_and_clamped() {
        assert_eq!(Food::Berries.hunger(), 8);
        assert_eq!(Food::Bread.hunger(), 20);
        assert_eq!(Food::Stew.hunger(), 35);
        assert_eq!(Food::Berries.item_id(), "berries");
        assert_eq!(Food::Bread.item_id(), "bread");
        assert_eq!(Food::Stew.item_id(), "stew");

        let mut s = fresh();
        s.hunger = 50;
        let r = s.eat(Food::Berries).unwrap();
        assert_eq!((s.hunger, r.hunger_delta), (58, 8));
        let r = s.eat(Food::Bread).unwrap();
        assert_eq!((s.hunger, r.hunger_delta), (78, 20));
        s.hunger = 50;
        let r = s.eat(Food::Stew).unwrap();
        assert_eq!((s.hunger, r.hunger_delta), (85, 35));

        let mut s = fresh();
        s.hunger = 90;
        let r = s.eat(Food::Bread).unwrap();
        assert_eq!((s.hunger, r.hunger_delta), (100, 10));
        let snapshot = s.clone();
        assert_eq!(
            s.eat(Food::Berries).unwrap_err(),
            SurvivalError::AlreadyFull
        );
        assert_eq!(s, snapshot);
        assert_eq!(s.validate(), Ok(()));
    }

    #[test]
    fn rest_requires_camp_and_ration_and_restores_forty_clamped() {
        let mut s = fresh();
        s.stamina = 30;
        let snapshot = s.clone();
        assert_eq!(s.rest(false, true).unwrap_err(), SurvivalError::NoCamp);
        assert_eq!(s, snapshot);
        assert_eq!(
            s.rest(true, false).unwrap_err(),
            SurvivalError::MissingRation
        );
        assert_eq!(s, snapshot);

        let r = s.rest(true, true).unwrap();
        assert_eq!(r.stamina_delta, 40);
        assert!(r.ration_consumed);
        assert_eq!(s.stamina, 70);

        let r = s.rest(true, true).unwrap();
        assert_eq!(r.stamina_delta, 30);
        assert_eq!(s.stamina, 100);

        let snapshot = s.clone();
        assert_eq!(
            s.rest(true, true).unwrap_err(),
            SurvivalError::NotTired
        );
        assert_eq!(s, snapshot);
        assert_eq!(s.validate(), Ok(()));
    }

    #[test]
    fn rest_also_heals_hp_and_bandage_and_water_match_content() {
        let mut s = fresh();
        s.hp = 60;
        s.stamina = 30;
        let r = s.rest(true, true).unwrap();
        assert_eq!((s.hp, s.stamina), (65, 70));
        assert_eq!(r.hp_delta, REST_HP_RECOVERY as i16);
        s.hp = 99;
        s.stamina = 100;
        s.rest(true, true).unwrap();
        assert_eq!(s.hp, 100);

        let mut s = fresh();
        s.hp = 50;
        let r = s.heal(15).unwrap();
        assert_eq!((s.hp, r.hp_delta), (65, 15));
        s.hp = 100;
        let snapshot = s.clone();
        assert_eq!(s.heal(15).unwrap_err(), SurvivalError::AlreadyHealed);
        assert_eq!(s.heal(0).unwrap_err(), SurvivalError::InvalidAmount);
        assert_eq!(s, snapshot);

        let mut s = fresh();
        s.hunger = 40;
        let r = s.drink(5).unwrap();
        assert_eq!((s.hunger, r.hunger_delta), (45, 5));
        s.hunger = 100;
        assert_eq!(s.drink(5).unwrap_err(), SurvivalError::AlreadyFull);

        let mut s = fresh();
        s.hp = 70;
        s.stamina = 50;
        let r = s.sync_from_combat(30, 12).unwrap();
        assert_eq!((s.hp, s.stamina), (30, 12));
        assert_eq!((r.hp_delta, r.stamina_delta), (-40, -38));
        s.sync_from_combat(0, 0).unwrap();
        assert_eq!((s.hp, s.stamina, s.status), (0, 0, SurvivalStatus::Downed));
        assert_eq!(s.sync_from_combat(10, 10).unwrap_err(), SurvivalError::Downed);
        assert_eq!(s.validate(), Ok(()));
    }

    #[test]
    fn damage_downed_respawn_and_revive_checks() {
        let mut s = fresh();
        assert_eq!(
            s.respawn().unwrap_err(),
            SurvivalError::NotDowned
        );
        assert_eq!(
            s.revive().unwrap_err(),
            SurvivalError::NotDowned
        );
        assert_eq!(
            s.damage(0).unwrap_err(),
            SurvivalError::InvalidAmount
        );

        let r = s.damage(30).unwrap();
        assert_eq!((s.hp, r.hp_delta), (70, -30));
        assert_eq!(s.status, SurvivalStatus::Alive);

        s.damage(100).unwrap();
        assert_eq!((s.hp, s.status), (0, SurvivalStatus::Downed));
        let snapshot = s.clone();
        assert_eq!(
            s.damage(1).unwrap_err(),
            SurvivalError::Downed
        );
        assert_eq!(s, snapshot);

        let r = s.respawn().unwrap();
        assert_eq!((s.hp, s.stamina, s.status), (50, 100, SurvivalStatus::Alive));
        assert_eq!(r.hp_delta, 50);
        let snapshot = s.clone();
        assert_eq!(s.respawn().unwrap_err(), SurvivalError::NotDowned);
        assert_eq!(s, snapshot);

        s.damage(100).unwrap();
        let r = s.revive().unwrap();
        assert_eq!((s.hp, s.stamina, s.status), (25, 25, SurvivalStatus::Alive));
        assert_eq!(r.hp_delta, 25);
        assert_eq!(s.validate(), Ok(()));
        let snapshot = s.clone();
        assert_eq!(s.revive().unwrap_err(), SurvivalError::NotDowned);
        assert_eq!(s, snapshot);
    }

    #[test]
    fn serialization_roundtrip() {
        let mut s = fresh();
        s.spend_effort(EffortAction::Mining).unwrap();
        let json = serde_json::to_string(&s).unwrap();
        let back: Survival = serde_json::from_str(&json).unwrap();
        assert_eq!(s, back);
        assert_eq!(back.validate(), Ok(()));
    }
}
