//! Tiny synchronous JSON ABI. No imported JS or ambient entropy.
use super::*;
use serde_json::{json, Value};
use std::cell::RefCell;
thread_local! {
 static LOG:RefCell<Log>=RefCell::new(Log::default());
 static OUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}
#[derive(Deserialize)]
struct Request {
    domain: String,
    op: String,
    seed: Option<u32>,
    events: Option<Vec<Packet>>,
    x: Option<i32>,
    z: Option<i32>,
    cx: Option<i32>,
    cz: Option<i32>,
    r: Option<i32>,
}
fn dispatch(r: Request) -> Result<Value> {
    match r.op.as_str() {
        "grid" => Ok(json!(terrain::grid(r.seed.ok_or("Seed required")?))),
        "tile" => {
            let profile = profile::parse(&r.domain)?;
            let x = r.x.ok_or("Missing x")?;
            let z = r.z.ok_or("Missing z")?;
            let rule = if profile.canonical {
                if !canonical::in_bounds(x, z) {
                    return Err("Outside the map");
                }
                #[cfg(not(terrace_profile))]
                {
                    canonical::tile_rule(x, z)
                }
                #[cfg(terrace_profile)]
                {
                    canonical::tile_rule_profile(profile.terrain_profile, x, z)
                }
            } else {
                if !(-terrain::R..=terrain::R).contains(&x)
                    || !(-terrain::R..=terrain::R).contains(&z)
                {
                    return Err("Outside the map");
                }
                let (height, resource) = terrain::tile(profile.seed, x, z);
                canonical::TileRule {
                    height,
                    water: height <= 0,
                    resource,
                    structure: false,
                }
            };
            Ok(json!({
                "height": rule.height,
                "water": rule.water,
                "resource": rule.resource,
                "structure": rule.structure,
            }))
        }
        "resources" => {
            let profile = profile::parse(&r.domain)?;
            let cx = r.cx.ok_or("Missing cx")?;
            let cz = r.cz.ok_or("Missing cz")?;
            #[cfg(not(terrace_profile))]
            let resources: Vec<Value> = if profile.canonical {
                canonical::chunk_resources(cx, cz)
                    .into_iter()
                    .map(|(id, template, x, z, resource)| {
                        json!({"id": id, "template": template, "x": x, "z": z, "resource": resource})
                    })
                    .collect()
            } else {
                Vec::new()
            };
            #[cfg(terrace_profile)]
            let resources: Vec<Value> = if profile.canonical {
                canonical::chunk_resources_profile(profile.terrain_profile, cx, cz)
                    .into_iter()
                    .map(|(id, template, x, z, resource)| {
                        json!({"id": id, "template": template, "x": x, "z": z, "resource": resource})
                    })
                    .collect()
            } else {
                Vec::new()
            };
            Ok(json!({"resources": resources}))
        }
        "sites" => {
            let profile = profile::parse(&r.domain)?;
            let x = r.x.ok_or("Missing x")?;
            let z = r.z.ok_or("Missing z")?;
            #[cfg(not(terrace_profile))]
            let sites: Vec<Value> = if profile.canonical {
                canonical::sites_near(x, z, r.r.unwrap_or(64).clamp(0, 1024))
                    .into_iter()
                    .map(|s| serde_json::to_value(s).unwrap_or(Value::Null))
                    .collect()
            } else {
                Vec::new()
            };
            #[cfg(terrace_profile)]
            let sites: Vec<Value> = if profile.canonical {
                canonical::sites_near_profile(
                    profile.terrain_profile,
                    x,
                    z,
                    r.r.unwrap_or(64).clamp(0, 1024),
                )
                .into_iter()
                .map(|s| serde_json::to_value(s).unwrap_or(Value::Null))
                .collect()
            } else {
                Vec::new()
            };
            Ok(json!({"sites": sites}))
        }
        "wildlife" => {
            let profile = profile::parse(&r.domain)?;
            let cx = r.cx.ok_or("Missing cx")?;
            let cz = r.cz.ok_or("Missing cz")?;
            #[cfg(not(terrace_profile))]
            let wildlife: Vec<Value> = if profile.canonical {
                canonical::wildlife_in_chunk(cx, cz)
                    .into_iter()
                    .map(|w| serde_json::to_value(w).unwrap_or(Value::Null))
                    .collect()
            } else {
                Vec::new()
            };
            #[cfg(terrace_profile)]
            let wildlife: Vec<Value> = if profile.canonical {
                canonical::wildlife_in_chunk_profile(profile.terrain_profile, cx, cz)
                    .into_iter()
                    .map(|w| serde_json::to_value(w).unwrap_or(Value::Null))
                    .collect()
            } else {
                Vec::new()
            };
            Ok(json!({"wildlife": wildlife}))
        }
        "book" => {
            let xp_thresholds: Vec<u32> = std::iter::once(0)
                .chain(progression::XP_THRESHOLDS)
                .collect();
            let skill_ids: Vec<&str> = progression::SKILL_IDS.iter().map(|s| s.id()).collect();
            Ok(json!({
                "craft": game::recipes(),
                "build": game::costs(),
                "quests": progression::quest_registry(),
                "skills": {
                    "maxLevel": progression::MAX_LEVEL,
                    "xpThresholds": xp_thresholds,
                    "ids": skill_ids,
                    "milestones": progression::milestone_registry(),
                }
            }))
        }
        "merge" | "try" | "reset" => LOG.with(|l| {
            let mut log = if r.op == "reset" {
                Log::default()
            } else {
                l.borrow().clone()
            };
            let batch = r.events.unwrap_or_default();
            let check = if r.op == "try" {
                batch.first().map(Packet::id)
            } else {
                None
            };
            log.append(&r.domain, batch, true)?;
            let view = log.view(&r.domain)?;
            if let Some(id) = check {
                if let Some(reason) = view.rejected.get(&id) {
                    return Ok(json!({"error":reason}));
                }
                if !view.game.history.iter().any(|e| e.0 == id) {
                    return Err("Waiting for a previous action");
                }
            }
            let result = json!({"view":view,"events":log.events()});
            *l.borrow_mut() = log;
            Ok(result)
        }),
        _ => Err("Bad operation"),
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn book_includes_authoritative_quests_and_skills() {
        let value = dispatch(Request {
            domain: "freeworld/v1/ws1-0123456789abcdef-e3".into(),
            op: "book".into(),
            seed: None,
            events: None,
            x: None,
            z: None,
            cx: None,
            cz: None,
            r: None,
        })
        .unwrap();
        let quests = value["quests"].as_array().expect("quests");
        assert_eq!(quests.len(), progression::quest_registry().len());
        assert!(quests.iter().any(|q| q["id"] == "neighbor_in_need"));
        let skills = &value["skills"];
        assert_eq!(skills["maxLevel"], progression::MAX_LEVEL);
        let thresholds = skills["xpThresholds"].as_array().expect("xpThresholds");
        let expected: Vec<Value> = std::iter::once(0u32)
            .chain(progression::XP_THRESHOLDS)
            .map(Value::from)
            .collect();
        assert_eq!(thresholds, &expected);
        assert_eq!(thresholds.len(), 10);
        assert_eq!(
            skills["ids"].as_array().expect("ids").len(),
            progression::SKILL_IDS.len()
        );
        assert!(!skills["milestones"]
            .as_array()
            .expect("milestones")
            .is_empty());
        assert!(value["craft"]["axe"].is_array());
        assert!(value["build"]["campfire"].is_array());
        assert!(value["build"]["workbench"].is_array());
    }
}

#[no_mangle]
pub extern "C" fn reserve(n: usize) -> *mut u8 {
    let b = vec![0u8; n].into_boxed_slice();
    Box::into_raw(b) as *mut u8
}
#[no_mangle]
pub unsafe extern "C" fn run(ptr: *mut u8, n: usize) -> *const u8 {
    let bytes = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, n));
    let result = serde_json::from_slice(&bytes)
        .map_err(|_| "Bad request")
        .and_then(dispatch)
        .unwrap_or_else(|e| json!({"error":e}));
    OUT.with(|out| {
        *out.borrow_mut() = json(&result);
        out.borrow().as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn size() -> usize {
    OUT.with(|o| o.borrow().len())
}
