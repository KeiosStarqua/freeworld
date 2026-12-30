use std::collections::{BTreeMap, BTreeSet};

use freeworld_world_spatial::floor_div;
use freeworld_world_types::Hash32;
use freeworld_worldgen::entities::structure_at;
use freeworld_worldgen::sites::{
    content_biome_at, site_at, site_for_chunk, site_template, site_template_by_id, site_templates,
    sites_in_region, sites_near, wildlife_at, wildlife_in_chunk, wildlife_in_region,
    wildlife_template_by_id, wildlife_templates, within_discovery, SiteDescriptor,
    WildlifeDescriptor,
};
use freeworld_worldgen::terrain::sample_tile;
use freeworld_worldgen::world::World;
use freeworld_worldgen::generate_base_chunk_at;

fn world() -> World {
    World::new(
        Hash32([0xaa; 32]),
        1,
        [
            0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab,
            0xcd, 0xef,
        ],
    )
}

const REGIONS: [(i32, i32); 3] = [(0, 0), (-1, -1), (0, 1)];

fn check_hex_id(id: &str) {
    assert_eq!(id.len(), 32);
    assert!(id.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
}

fn collect_sites(w: &World) -> Vec<SiteDescriptor> {
    let mut out = Vec::new();
    for (rx, rz) in REGIONS {
        out.extend(sites_in_region(w, rx, rz));
    }
    out
}

fn collect_wildlife(w: &World) -> Vec<WildlifeDescriptor> {
    let mut out = Vec::new();
    for (rx, rz) in REGIONS {
        out.extend(wildlife_in_region(w, rx, rz));
    }
    out
}

#[test]
fn site_and_wildlife_templates_match_content_registry() {
    let ids: Vec<_> = site_templates().iter().map(|t| t.id).collect();
    assert_eq!(
        ids,
        vec![
            "village",
            "abandoned_camp",
            "ore_deposit",
            "ruins",
            "scenic_viewpoint",
            "forest_grove"
        ]
    );
    let village = site_template("village").unwrap();
    assert_eq!(village.min_distance, 64);
    assert_eq!(village.discovery_radius, 10);
    assert!(village.safe_zone);
    assert_eq!(village.service_npc_templates.len(), 3);
    assert_eq!(village.resource_spawns.len(), 2);
    assert_eq!(village.encounter_template_id, None);
    let ruins = site_template("ruins").unwrap();
    assert_eq!(ruins.encounter_template_id, Some("ruin_guardian"));
    assert!(!ruins.safe_zone);
    for t in site_templates() {
        assert_eq!(site_template_by_id(t.template).unwrap().id, t.id);
        assert!(t.min_distance >= 16);
        assert!(t.discovery_radius >= 1);
        if t.safe_zone {
            assert!(t.encounter_template_id.is_none());
        }
    }

    let wildlife_ids: Vec<_> = wildlife_templates().iter().map(|t| t.id).collect();
    assert_eq!(
        wildlife_ids,
        vec!["rabbit", "deer", "boar", "stone_guardian"]
    );
    for t in wildlife_templates() {
        assert_eq!(wildlife_template_by_id(t.template).unwrap().id, t.id);
        assert!(t.max_per_region >= t.max_per_chunk);
        assert!(t.max_per_chunk >= 1);
        assert!(!t.biomes.is_empty());
    }
}

#[test]
fn sites_deterministic_stable_ids_and_negative_coordinates() {
    let w = world();
    let same = world();
    for (rx, rz) in REGIONS {
        let a = sites_in_region(&w, rx, rz);
        let b = sites_in_region(&w, rx, rz);
        let c = sites_in_region(&same, rx, rz);
        assert_eq!(a, b);
        assert_eq!(a, c);
        let mut sorted = a.clone();
        sorted.sort_by(|x, y| x.id.cmp(&y.id));
        assert_eq!(a, sorted, "sites sorted by stable id");
        let mut seen = BTreeSet::new();
        for s in &a {
            check_hex_id(&s.id);
            assert!(seen.insert(s.id.clone()), "duplicate site id in region");
        }
    }
    let negative = sites_in_region(&w, -1, -1);
    assert!(!negative.is_empty());
    assert!(negative.iter().any(|s| s.x < 0 || s.z < 0));
    // Distinct epoch/world id changes stable IDs.
    let other_epoch = World::new(w.world_id, 2, w.seed);
    let mut epoch_changed = false;
    for (rx, rz) in REGIONS {
        for (a, b) in sites_in_region(&w, rx, rz)
            .iter()
            .zip(sites_in_region(&other_epoch, rx, rz).iter())
        {
            if a.template == b.template && a.anchor_ax == b.anchor_ax && a.anchor_az == b.anchor_az {
                assert_ne!(a.id, b.id);
                epoch_changed = true;
            }
        }
    }
    assert!(epoch_changed);
}

#[test]
fn sites_valid_biomes_footprints_and_spacing() {
    let w = world();
    let all = collect_sites(&w);
    assert!(!all.is_empty());
    let distinct: BTreeSet<_> = all.iter().map(|s| s.template_id.as_str()).collect();
    assert!(distinct.len() >= 3, "sample regions expose multiple POI types");
    for s in &all {
        let t = site_template_by_id(s.template).unwrap();
        assert_eq!(t.id, s.template_id);
        assert_eq!(t.name, s.name);
        assert_eq!(t.min_distance, s.min_distance);
        assert_eq!(t.footprint_radius(), s.footprint_radius);
        assert_eq!(t.discovery_radius, s.discovery_radius);
        assert_eq!(t.safe_zone, s.safe_zone);
        assert_eq!(s.biome, *content_biome_at(&w, s.x, s.z).unwrap());
        assert!(t.biomes.contains(&s.biome.as_str()));
        assert!(w.bounds.contains(s.x, s.z));
        let (h, water) = sample_tile(&w, s.x, s.z);
        assert!(water.is_none());
        assert!(h > w.sea_level);
        assert_eq!(h, s.y);
        let r = s.footprint_radius;
        for dx in -r..=r {
            for dz in -r..=r {
                let (fh, fw) = sample_tile(&w, s.x + dx, s.z + dz);
                assert!(fw.is_none(), "footprint must be dry at {dx},{dz}");
                assert!(fh > w.sea_level);
                assert!(s.footprint_contains(s.x + dx, s.z + dz));
            }
        }
    }
    for i in 0..all.len() {
        for j in (i + 1)..all.len() {
            let a = &all[i];
            let b = &all[j];
            let required = a
                .min_distance
                .max(b.min_distance)
                .max(a.footprint_radius + b.footprint_radius) as i64;
            let dx = a.x as i64 - b.x as i64;
            let dz = a.z as i64 - b.z as i64;
            assert!(
                dx * dx + dz * dz >= required * required,
                "sites {} and {} too close",
                a.id,
                b.id
            );
        }
    }
}

#[test]
fn site_queries_agree_without_duplicates() {
    let w = world();
    let all = collect_sites(&w);
    for s in &all {
        assert!(within_discovery(s, s.x, s.z));
        assert!(within_discovery(s, s.x + s.discovery_radius, s.z));
        assert!(!within_discovery(s, s.x + s.discovery_radius + 1, s.z));
        assert!(!within_discovery(s, s.x, s.z + s.discovery_radius + 1));

        let cx = floor_div(s.x, 32);
        let cz = floor_div(s.z, 32);
        let hit = site_at(&w, s.x, s.z).expect("anchor tile has a site");
        assert_eq!(hit.id, s.id);

        let mut chunk_ids = BTreeSet::new();
        for dz in -1..=1 {
            for dx in -1..=1 {
                let sites = site_for_chunk(&w, cx + dx, cz + dz);
                let mut sorted = sites.clone();
                sorted.sort_by(|a, b| a.id.cmp(&b.id));
                assert_eq!(sites, sorted);
                let ids: BTreeSet<_> = sites.iter().map(|x| x.id.clone()).collect();
                assert_eq!(ids.len(), sites.len());
                chunk_ids.extend(ids);
                // Each returned site's footprint intersects the queried chunk.
                let min_x = (cx + dx) * 32;
                let min_z = (cz + dz) * 32;
                for item in &sites {
                    let r = item.footprint_radius;
                    assert!(item.x + r >= min_x && item.x - r <= min_x + 31);
                    assert!(item.z + r >= min_z && item.z - r <= min_z + 31);
                }
            }
        }
        assert!(chunk_ids.contains(&s.id));

        let near = sites_near(&w, s.x, s.z, 0);
        assert!(near.iter().any(|x| x.id == s.id));
        let near_wide = sites_near(&w, s.x, s.z, 256);
        assert_eq!(
            near_wide.len(),
            near_wide.iter().map(|s| s.id.clone()).collect::<BTreeSet<_>>().len()
        );
        assert!(near_wide.len() <= 64);
        for item in &near_wide {
            let dx = item.x as i64 - s.x as i64;
            let dz = item.z as i64 - s.z as i64;
            assert!(dx * dx + dz * dz <= 256 * 256);
        }
    }
    // site_for_chunk is deterministic across calls and equal in neighbors only once.
    let cx = floor_div(all[0].x, 32);
    let cz = floor_div(all[0].z, 32);
    assert_eq!(
        site_for_chunk(&w, cx, cz),
        site_for_chunk(&w, cx, cz)
    );
}

#[test]
fn wildlife_deterministic_bounded_valid_and_stable_ids() {
    let w = world();
    let same = world();
    let all = collect_wildlife(&w);
    assert!(!all.is_empty());
    assert_eq!(all, collect_wildlife(&same));
    let species: BTreeSet<_> = all.iter().map(|d| d.wildlife_id.as_str()).collect();
    assert!(species.len() >= 3);

    let mut global_ids = BTreeSet::new();
    for (rx, rz) in REGIONS {
        let region = wildlife_in_region(&w, rx, rz);
        assert_eq!(region, wildlife_in_region(&w, rx, rz));
        let mut sorted = region.clone();
        sorted.sort_by(|a, b| a.id.cmp(&b.id));
        assert_eq!(region, sorted);
        assert!(region.len() <= 18);

        let mut per_template: BTreeMap<String, usize> = BTreeMap::new();
        let mut per_chunk: BTreeMap<(i32, i32, String), usize> = BTreeMap::new();
        let min_x = rx * 1024;
        let min_z = rz * 1024;
        for d in &region {
            check_hex_id(&d.id);
            assert!(global_ids.insert(d.id.clone()), "duplicate wildlife ID");
            let t = wildlife_template_by_id(d.template).unwrap();
            assert_eq!(t.id, d.wildlife_id);
            assert_eq!(t.species, d.species);
            assert_eq!(t.behavior, d.behavior);
            assert_eq!(t.hp, d.hp);
            assert_eq!(t.encounter_template_id.map(str::to_string), d.encounter_template_id);
            let cx = floor_div(d.x, 32);
            let cz = floor_div(d.z, 32);
            assert_eq!(d.chunk_x, cx);
            assert_eq!(d.chunk_z, cz);
            assert!(d.x >= min_x && d.x < min_x + 1024);
            assert!(d.z >= min_z && d.z < min_z + 1024);
            assert!(w.bounds.contains(d.x, d.z));
            let (h, water) = sample_tile(&w, d.x, d.z);
            assert!(water.is_none());
            assert!(h > w.sea_level + 2);
            assert_eq!(h, d.y);
            let biome = content_biome_at(&w, d.x, d.z).unwrap();
            assert!(t.biomes.contains(&biome));
            assert!(!structure_at(&w, d.x, d.z));
            assert!(site_at(&w, d.x, d.z).is_none());
            *per_template.entry(d.wildlife_id.clone()).or_insert(0) += 1;
            *per_chunk
                .entry((d.chunk_x, d.chunk_z, d.wildlife_id.clone()))
                .or_insert(0) += 1;
        }
        for (id, count) in per_template {
            let t = freeworld_worldgen::sites::wildlife_template(&id).unwrap();
            assert!(count <= t.max_per_region as usize);
        }
        for ((_, _, id), count) in per_chunk {
            let t = freeworld_worldgen::sites::wildlife_template(&id).unwrap();
            assert!(count <= t.max_per_chunk as usize);
        }
    }
}

#[test]
fn wildlife_chunk_and_at_queries_are_consistent() {
    let w = world();
    let all = collect_wildlife(&w);
    for d in all.iter().take(24) {
        let chunk = wildlife_in_chunk(&w, d.chunk_x, d.chunk_z);
        assert!(chunk.iter().any(|x| x.id == d.id));
        assert_eq!(wildlife_at(&w, d.x, d.z).as_ref(), Some(d));
        let again = wildlife_in_chunk(&w, d.chunk_x, d.chunk_z);
        assert_eq!(chunk, again);
    }
}

#[test]
fn site_and_wildlife_queries_do_not_change_base_chunk() {
    let w = world();
    let before = generate_base_chunk_at(&w, 0, 0).unwrap();
    let before_neg = generate_base_chunk_at(&w, -1, -1).unwrap();
    let _ = collect_sites(&w);
    let _ = collect_wildlife(&w);
    let after = generate_base_chunk_at(&w, 0, 0).unwrap();
    let after_neg = generate_base_chunk_at(&w, -1, -1).unwrap();
    assert_eq!(before, after);
    assert_eq!(before_neg, after_neg);
}
