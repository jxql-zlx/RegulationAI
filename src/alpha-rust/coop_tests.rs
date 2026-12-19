//! Static four-seat checks only. No policy, scheduler or battle is started.
use super::*;

fn hard() -> &'static Data {
    static TABLES: std::sync::OnceLock<Data> = std::sync::OnceLock::new();
    TABLES.get_or_init(|| Data::load(&crate::data::version_dir(), "mode_multi_hard"))
}

#[test]
fn hard_draft_pairs_and_waves() {
    let d = hard();
    assert_eq!(d.difficulty(), "HARD");
    assert_eq!((d.boss_round(), d.hidden_round()), (14, Some(15)));
    let mut c = Coop::new(d, 618771);
    draft_selected(&mut c, true);
    assert_eq!(c.alive(), [0, 1, 2, 3]);
    for (seat, band) in c.seats.iter().zip(crate::guards::PARTY) {
        assert_eq!(seat.band_id.as_deref(), Some(band));
    }
    c.pool_check().unwrap();
    for (round, hp) in [(11, 6.560207), (12, 7.872248), (13, 8.659473)] {
        let w = crate::teach::normal_wave(d, &c.seats[0].setup, round);
        assert!(!w.spawns.is_empty());
        for spawn in w.spawns {
            assert_eq!(spawn["mods"]["hpMul"], hp);
            assert_eq!(spawn["mods"]["roundEnemyExcludeEffect"], "aceffect_enemy_7");
        }
    }
    for n in 1..=4 {
        let alive = &c.alive()[..n];
        let groups = pair_seats(alive, 618771, "boss");
        assert_eq!(groups.len(), n.div_ceil(2));
        let mut assigned: Vec<_> = groups.into_iter().flatten().collect();
        assigned.sort();
        assert_eq!(assigned, alive);
    }
    for (round, id) in [
        (14, &c.seats[0].boss_id),
        (15, &c.seats[0].setup.hidden_boss_id),
    ] {
        let id = id.as_deref().unwrap();
        for solo in [false, true] {
            let wave = crate::teach::boss_wave_solo(d, &c.seats[0].setup, round, id, solo);
            let boss = wave.spawns.iter().find(|s| s["tag"] == "boss").unwrap();
            assert!(boss["mods"].get("hpMul").is_none());
            assert_eq!(boss["mods"]["roundEnemyExcludeEffect"], "aceffect_enemy_7");
        }
    }
}

#[test]
fn hard_unite_counts_survivors_by_owner_and_caps_loss() {
    let d = hard();
    let c = Coop::new(d, 618771);
    let w = crate::teach::normal_wave(d, &c.seats[0].setup, 11);
    let leak = json!({"enemyKey":w.spawns[0]["enemyKey"],"mods":w.spawns[0]["mods"]});
    let mut results = vec![Some(json!({"perfect":true,"leaked":[]})); SEATS];
    results[0] = Some(json!({"leaked":vec![leak.clone();12]}));
    results[2] = Some(json!({"leaked":[leak,{"counted":false}]}));
    let plan = plan_unite(&c, &results).unwrap();
    assert_eq!(plan.helpers, [1, 3]);
    assert_eq!(plan.leakers, [0, 2]);
    assert_eq!(plan.leaked.len(), 13);
    let (template, spawns, _) = build_unite_wave(d, &plan.leaked, plan.helpers.len());
    assert!(template.is_some() && !spawns.is_empty());
    let remain = unite_survivors(
        &plan,
        &json!({
            "perPlayer":{"ai_1":{"leaked":[{"sourcePlayerId":"ai_0"},{"sourcePlayerId":"ai_2","counted":false}]}},
            "unspawned":[{"sourcePlayerId":"ai_0"}]
        }),
    );
    assert_eq!(remain, [2., 0., 0., 0.]);
    let rows = unite_outcome(d, &results, Some(&plan), Some(&remain));
    assert_eq!(rows[0].as_ref().unwrap().loss, 2.);
    assert_eq!(rows[2].as_ref().unwrap().loss, 0.);
    assert_eq!(seat_out(d, &results, None, None, 0).loss, 10.);
}
