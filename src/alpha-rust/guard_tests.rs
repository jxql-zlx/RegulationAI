use super::*;
use crate::ev::{Ev, Hook};
use crate::game::Phase;

fn data() -> &'static Data {
    static TABLES: std::sync::OnceLock<Data> = std::sync::OnceLock::new();
    TABLES.get_or_init(|| Data::load(&crate::data::version_dir(), "mode_multi_abyss"))
}

fn prep(band: &str, round: i64) -> Game<'static> {
    let mut g = Game::new(data(), 618771);
    g.phase = Phase::Prep;
    g.round = round;
    g.alive = true;
    g.ready = false;
    g.bond_choice = None;
    g.band_id = Some(band.into());
    g.begin_command_prep();
    g
}

#[test]
fn original_slots_preserved() {
    assert_eq!(PORTED[..4], ORIGINAL);
    assert_eq!(PORTED.len(), crate::econ::team::TM_BAND_SLOTS);
    assert_eq!(PORTED, crate::env::PORTED_BANDS);
    assert_eq!(PORTED, crate::econ::team::TM_BANDS);
    let ids = data().band_ids();
    for name in PORTED {
        assert!(ids.iter().any(|s| s == name), "{name}");
    }
}

#[test]
fn grant_schedule() {
    let mut g = prep("band_jesica", 1);
    let mut rounds = vec![];
    for r in 1..=14 {
        g.round = r;
        g.begin_command_prep();
        let mut ev = Ev {
            round: Some(r),
            ..Default::default()
        };
        for _ in 0..2 {
            g.dispatch(Hook::PrepStart, &mut ev);
        }
        if g.item_cards().len() > rounds.len() {
            rounds.push(r);
        }
    }
    assert_eq!(rounds, [4, 7, 10, 13]);
    assert_eq!(g.item_cards().len(), 4);
    assert!(g
        .item_cards()
        .iter()
        .all(|p| g.d.it(p.id).id == "chess_item_4_01_e_a"));
}

fn board(g: &mut Game, id: &str, tile: (i32, i32)) -> u32 {
    let mut p = g.new_piece(Kind::Chess, g.d.cid(id).unwrap());
    p.dir = Some(Dir::Down);
    let uid = p.uid;
    g.board.v.push((tile, p));
    uid
}

#[test]
fn dur_nar_marks_one_unit_until_the_next_prep() {
    let mut g = prep("band_limit", 8);
    let first = board(&mut g, "chess_char_3_16_a", (10, 5));
    let second = board(&mut g, "chess_char_4_18_a", (10, 6));
    g.guard_command(false);
    assert_eq!(g.guard_cap(first), 8);
    assert_eq!(g.guard_cap(second), 0);
    assert!(g.use_operator_command(second).is_err());
    let seat = crate::teach::SeatTables {
        loadout: Default::default(),
        cultivation: Default::default(),
        diy: Default::default(),
        stand_ins: Default::default(),
    };
    let input = crate::teach::battle_input(&g, &seat, &g.board, &g.bonds);
    let units = input["units"].as_array().unwrap();
    assert_eq!(units.len(), 2);
    for u in units {
        if u["uid"] == first {
            assert_eq!(u["commandLayerCapBonus"], 8);
        } else {
            assert!(u.get("commandLayerCapBonus").is_none());
        }
    }
    g.round = 12;
    g.begin_command_prep();
    assert_eq!(g.guard_cap(first), 0);
    g.guard_command(false);
    assert_eq!(g.guard_cap(second), 12);
}

#[test]
fn quintus_unlocks_at_four_and_returns_equipment() {
    let mut g = prep("band_mess", 3);
    let pc = board(&mut g, "chess_char_1_06_a", (10, 5));
    let hammer = g.new_piece(Kind::Item, g.d.iid("chess_item_1_01_e_a").unwrap());
    let item = hammer.uid;
    g.piece_mut(pc).unwrap().items.push(hammer);
    assert!(g.use_operator_command(pc).is_err());
    assert!(g.piece(pc).is_some());
    g.round = 4;
    g.begin_command_prep();
    assert!(g.use_operator_command(999999).is_err());
    g.use_operator_command(pc).unwrap();
    assert!(g.piece(pc).is_none());
    assert!(g.item_cards().iter().any(|i| i.uid == item));
    let replacement = g.all_chess()[0];
    assert_eq!(g.d.chess_tier(g.piece(replacement).unwrap().id), 2);
    assert!(g.use_operator_command(replacement).is_err());
    g.round = 5;
    g.begin_command_prep();
    g.use_operator_command(replacement).unwrap();
    assert_eq!(g.d.chess_tier(g.piece(g.all_chess()[0]).unwrap().id), 3);
}

#[test]
fn harold_begins_at_four_and_skips_odd_rounds() {
    let mut g = prep("band_harold", 1);
    g.shop.level = 3;
    for r in 1..=9 {
        g.round = r;
        g.sync_command();
        g.dispatch(
            Hook::RoundStart,
            &mut Ev {
                round: Some(r),
                ..Default::default()
            },
        );
        assert_eq!(
            g.all_chess().len(),
            (r / 2 - 1).max(0) as usize,
            "round {r}"
        );
        for u in g.all_chess() {
            let c = g.piece(u).unwrap().id;
            assert!(g.d.ch(c).bonds.contains(&g.d.bid("victoriaShip").unwrap()));
            assert!(g.d.chess_tier(c) <= g.shop.level);
        }
    }
}

#[test]
fn draft_preselects_eligible_builds_without_duplicates() {
    let mut found = false;
    for seed in 618771..618875 {
        let mut c = crate::coop::Coop::new(data(), seed);
        let available = PARTY.map(|s| eligible(c.take(0), s));
        crate::coop::draft_selected(&mut c, true);
        let picks: Vec<_> = c
            .seats
            .iter()
            .map(|s| s.band_id.as_deref().unwrap())
            .collect();
        assert_eq!(
            picks.iter().collect::<std::collections::HashSet<_>>().len(),
            4
        );
        for i in 0..3 {
            if available[i] {
                assert_eq!(picks[i], PARTY[i]);
            } else {
                assert_ne!(picks[i], PARTY[i]);
            }
        }
        if available.iter().all(|x| *x) {
            assert_eq!(picks, PARTY);
            found = true;
            break;
        }
    }
    assert!(found);
}

#[test]
fn pager_waits_for_victoria_and_presents_an_offer() {
    let mut g = prep("band_jesica", 4);
    g.shop.level = 4;
    board(&mut g, "chess_char_5_17_a", (10, 5));
    g.dispatch(
        Hook::PrepStart,
        &mut Ev {
            round: Some(4),
            ..Default::default()
        },
    );
    g.guard_command(true);
    assert_eq!(g.item_cards().len(), 1);
    assert!(g.offers.is_empty());
    board(&mut g, "chess_char_4_14_a", (10, 6));
    g.victoria_pager();
    assert!(g.item_cards().is_empty());
    let offer = &g.offers[0];
    assert!((1..=3).contains(&offer.slots.len()));
    for slot in &offer.slots {
        assert!(g
            .d
            .ch(slot.id)
            .bonds
            .contains(&g.d.bid("victoriaShip").unwrap()));
        assert!(g.d.chess_tier(slot.id) <= g.shop.level);
    }
}

#[test]
fn stainless_upgrades_and_passes_the_hammer() {
    let mut g = prep("band_jesica", 8);
    let smith = board(&mut g, "chess_char_4_15_a", (10, 7));
    let j = board(&mut g, "chess_char_4_14_a", (10, 6));
    let item = g.d.iid("chess_item_1_01_e_a").unwrap();
    g.grant_item(item, false, "test");
    g.guard_command(false);
    assert_eq!(g.piece(smith).unwrap().items[0].id, item);
    g.round = 9;
    g.begin_command_prep();
    g.dispatch(
        Hook::PrepStart,
        &mut Ev {
            round: Some(9),
            ..Default::default()
        },
    );
    g.guard_command(false);
    assert!(g.d.it(g.piece(j).unwrap().items[0].id).is_golden);
}

fn layers(gold: bool, turn: bool, spread: bool) -> [f64; 2] {
    let mut g = prep("band_jesica", 8);
    board(
        &mut g,
        if gold {
            "chess_char_4_14_b"
        } else {
            "chess_char_4_14_a"
        },
        (10, 6),
    );
    let s = board(&mut g, "chess_char_5_17_a", (10, 5));
    let tank = board(&mut g, "chess_char_1_06_a", (9, 3));
    board(&mut g, "chess_char_4_15_a", (10, 7));
    board(&mut g, "chess_char_1_05_a", (9, 4));
    for (i, id) in ["chess_item_1_01_e_b", "chess_item_2_03_e_b"]
        .iter()
        .enumerate()
    {
        let hammer = g.new_piece(Kind::Item, g.d.iid(id).unwrap());
        let uid = if spread && i == 1 { s } else { tank };
        g.piece_mut(uid).unwrap().items.push(hammer);
    }
    g.recompute();
    if turn {
        g.guard_command(false);
        assert_eq!(g.piece(s).unwrap().dir, Some(Dir::Right));
    }
    g.dispatch(
        Hook::PrepEnd,
        &mut Ev {
            round: Some(8),
            ..Default::default()
        },
    );
    ["victoriaShip", "steadShip"].map(|id| g.layers_of(g.d.bid(id).unwrap()))
}

#[test]
fn saria_copies_jessica_per_equipped_carrier() {
    for (gold, extra) in [(false, 2.), (true, 4.)] {
        let control = layers(gold, false, false);
        let facing = layers(gold, true, false);
        let spread = layers(gold, true, true);
        for i in 0..2 {
            assert_eq!(facing[i] - control[i], extra);
            assert_eq!(spread[i] - facing[i], 2. * extra);
        }
    }
}

fn candidate(act: Act) -> Cand {
    Cand {
        t: 0,
        a: 0,
        b: 0,
        i: 0,
        y: 0,
        dy: [0.; crate::econ::cands::DYN_MAX],
        act,
    }
}

#[test]
fn catherine_repeat_for_hammers_requires_both_bonds() {
    use crate::game::Slot;
    let mut g = prep("band_jesica", 8);
    g.shop.level = 5;
    g.funds = 6.;
    for (id, pos) in [
        ("chess_char_4_14_a", (10, 6)),
        ("chess_char_4_15_a", (10, 7)),
        ("chess_char_5_17_a", (10, 5)),
        ("chess_char_1_06_a", (9, 3)),
        ("chess_char_1_05_a", (9, 4)),
        ("chess_char_3_21_b", (9, 5)),
        ("chess_char_5_14_a", (9, 6)),
    ] {
        board(&mut g, id, pos);
    }
    let id = g.d.cid("chess_char_3_21_a").unwrap();
    g.shop.slots = vec![Some(Slot {
        kind: Kind::Chess,
        id,
        base_price: 3.,
        frozen: false,
        sold: false,
    })];
    let options = [candidate(Act::End), candidate(Act::Buy(0))];
    g.recompute();
    assert_eq!(g.guard_choice(&options), None);
    board(&mut g, "chess_char_6_07_a", (9, 7));
    g.recompute();
    assert_eq!(g.guard_choice(&options), Some(1));
    assert_eq!(g.guard_choice(&options[..1]), None);
    g.buy(0).unwrap();
    assert!(g
        .item_cards()
        .iter()
        .any(|it| g.d.it(it.id).name.contains("维式重锤")));
}

#[test]
fn original_draft_and_top_tier_transform() {
    let mut c = crate::coop::Coop::new(data(), 618771);
    crate::coop::draft_selected(&mut c, false);
    for g in &c.seats {
        assert!(ORIGINAL.contains(&g.band_id.as_deref().unwrap()));
    }
    let mut g = prep("band_mess", 8);
    let pc = board(&mut g, "chess_char_6_07_a", (10, 5));
    g.use_operator_command(pc).unwrap();
    let new = g.all_chess()[0];
    assert_ne!(new, pc);
    assert_eq!(g.d.chess_tier(g.piece(new).unwrap().id), 6);
}

#[test]
fn ban_excludes_guard_but_amiya_is_optional() {
    let mut g = (618771..618875)
        .map(|seed| Game::new(data(), seed))
        .find(|g| PARTY.iter().all(|s| eligible(g, s)))
        .unwrap();
    let offered = PORTED.map(str::to_owned);
    let no_jessica: Vec<_> = offered
        .iter()
        .filter(|s| s.as_str() != "band_jesica")
        .cloned()
        .collect();
    assert_eq!(requests(&g, &no_jessica)[1], "band_harold");
    g.disabled_bonds.push(g.d.bid("egirShip").unwrap());
    assert_ne!(requests(&g, &offered)[2], "band_mess");
    g.disabled_bonds.push(g.d.bid("victoriaShip").unwrap());
    assert!(!eligible(&g, "band_jesica") && !eligible(&g, "band_harold"));
    let amiya = g.d.cid("chess_char_5_26_a").unwrap();
    g.pool.entries[amiya as usize] = None;
    assert!(eligible(&g, "band_limit"));
}

#[test]
fn team_diy_keeps_only_wisdel_s2_and_morphs_s3() {
    let mut d = Data::load(&crate::data::version_dir(), "mode_multi_abyss");
    let tab = Box::leak(Box::new(crate::diy::DiyTable::load(&mut d)));
    let ti = tab.tiers.iter().position(|t| t.tier == 5).unwrap();
    let ci = tab.tiers[ti]
        .cands
        .iter()
        .position(|op| op.char_id == "char_4152_morphs" && op.skill_index == 2)
        .unwrap();
    let options = [candidate(Act::DiyStop), candidate(Act::Diy(ti, ci))];
    let st = crate::diy::BringSt {
        tier: 5,
        tab,
        picks: vec![],
        used_owned: vec![],
        off: vec![],
    };
    for band in PARTY {
        let g = prep(band, 1);
        assert_eq!(
            g.team_diy(&st, &options),
            usize::from(band == "band_jesica")
        );
        assert_eq!(g.team_diy(&st, &options[..1]), 0);
    }
    let tier6 = st.tab.tiers.iter().position(|t| t.tier == 6).unwrap();
    let skill2 = st.tab.tiers[tier6]
        .cands
        .iter()
        .position(|op| op.char_id == "char_1035_wisdel" && op.skill_index == 1)
        .unwrap();
    let options = [candidate(Act::DiyStop), candidate(Act::Diy(tier6, skill2))];
    let st = crate::diy::BringSt { tier: 6, ..st };
    for band in PARTY {
        let g = prep(band, 1);
        assert_eq!(g.team_diy(&st, &options), usize::from(band == "band_limit"));
        assert_eq!(g.team_diy(&st, &options[..1]), 0);
    }
}
