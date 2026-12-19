//! Wis'adel S2 for the local V3_1_1 roster. Read normal and elite stats from
//! the selected game data, including the equipped module and potential.
use super::batch_b::{ally_selectable, mods};
use super::{bat_mod, num, select_spec, talent_bb, trait_bb, up};
use crate::sim::attack::DmgOpts;
use crate::sim::content::{Kit, ProfileOv};
use crate::sim::hooks::Owner;
use crate::sim::professions::{AfterHitFn, Profile};
use crate::sim::queries::TargetRule;
use crate::sim::skills::{SkillSpec, Targeting};
use crate::sim::status::StatusOpts;
use crate::sim::summons::SpawnOpts;
use crate::sim::unit::{BuffSpec, Flags, Side, UId};
use crate::sim::{Battle, COLS};
use serde_json::Value;
use std::{cell::Cell, rc::Rc};

const S2: &str = "skchr_wisdel_2";
const SHADOW: &str = "token_10035_wisdel_wward";
const SPLASH: f64 = 0.9;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diy::{BringSt, DiyPick, DiyTable, ViewGuard};
    use crate::game::{Dir, Game, Kind, Phase};
    use crate::sim::ai::{acquire_targets, effective_profile, resolve_hit, HitInfo};

    // One stationary operator and artificial targets. No match start, wave
    // advance, policy network, training samples or end-of-game calculation.
    fn fixture(elite: bool) -> (Battle, UId) {
        let sim = crate::teach::SimCtx::load("guards-sim.json");
        let _view = ViewGuard::new();
        let mode = sim.data.raw["game"]["bossRules"]["modeId"]
            .as_str()
            .unwrap();
        let mut data = crate::data::Data::load(&crate::data::version_dir(), mode);
        let tab = Box::leak(Box::new(DiyTable::load(&mut data)));
        let tabs = crate::econ::tabs::Tabs::load(&data);
        let mut g = Game::new(&data, 618771);
        g.band_id = Some("band_limit".into());
        g.phase = Phase::CustomCheck;
        let mut state = BringSt {
            tier: 6,
            tab,
            off: g.diy_off(),
            picks: vec![],
            used_owned: vec![],
        };
        let options = g.diy_candidates(&tabs, &state);
        let crate::econ::cands::Act::Diy(ti, ci) = options[g.team_diy(&state, &options)].act else {
            panic!("expected Wis'adel in the eligible six-star pool");
        };
        let base = tab.tiers[ti].slots[0];
        let golden = data.ch_raw(base).golden.unwrap();
        state.picks.push(DiyPick {
            base,
            golden,
            ti,
            ci,
            si: 0,
            tier: 6,
        });
        g.diy_apply(&state);
        assert_eq!(g.diy.as_ref().unwrap().stock.len(), 1);
        g.phase = Phase::Prep;
        g.round = 8;
        g.begin_command_prep();
        let cid = if elite { golden } else { base };
        let id = data.ch_raw(cid).id.as_str();
        let piece = g.new_piece(Kind::Chess, cid);
        let plan = vec![(piece.uid, (10, 4), Dir::Right)];
        g.board.v.push(((10, 4), piece));
        g.recompute();
        let wave = crate::teach::normal_wave(&data, &g.setup, g.round);
        let spec = crate::teach::normal_opts(&mut g, &sim.seat, &wave, &plan, 1);
        assert_eq!(spec["players"][0]["units"][0]["potential"], 6);
        let loadout = &spec["players"][0]["units"][0]["diy"];
        assert_eq!(loadout["charId"], "char_1035_wisdel");
        assert_eq!(loadout["skillIndex"], 1);
        assert_eq!(loadout["uniEquipId"], "uniequip_002_wisdel");
        let mut b = Battle::new(sim.data.clone(), &spec, 1, "r:ai_0");
        let u = *b
            .ally_units
            .iter()
            .find(|&&i| b.units[i].def_id == id)
            .expect("EW");
        if !b.units[u].deployed {
            assert!(b.deploy(u, Default::default()));
        }
        assert_eq!(b.error_count, 0, "{:?}", b.errors);
        (b, u)
    }

    fn dummy(b: &mut Battle) -> UId {
        let mut p = b.pending.first().unwrap().clone();
        p.pos = Some((10., 5.));
        let e = b.spawn_enemy(&p.enemy_key, &p, false).expect("target");
        b.units[e].x = 5.;
        b.units[e].y = 10.;
        b.units[e].hp = 1_000_000.;
        b.build_enemy_index();
        e
    }

    #[test]
    fn s2_three_targets_then_four_draws_and_reset() {
        for elite in [false, true] {
            let (mut b, u) = fixture(elite);
            let effects = Effects::read(&b.units[u].def.op().raw);
            assert_eq!(effects.bomb, if elite { 1.85 } else { 1.6 });
            let skill = b.units[u].skill.as_ref().unwrap();
            assert_eq!(skill.id, S2);
            assert_eq!(skill.duration, 25.);
            assert_eq!(skill.base_sp_cost, if elite { 29. } else { 32. });
            let target = dummy(&mut b);
            let old = b.units[u].s().atk;
            let old_bat = b.units[u].s().bat;
            assert!(b.skill_activate(u, "DEFAULT", true));
            let stats = b.units[u].s();
            assert!(stats.atk > old && stats.bat < old_bat);
            let profile = effective_profile(&b, u);
            assert_eq!(profile.max_targets, 3.);
            let mut picks = vec![target];
            b.units[u].skill.as_mut().unwrap().time_left = 12.51;
            assert!(overload(&mut b, u, &profile, &mut picks).is_none());
            b.units[u].skill.as_mut().unwrap().time_left = 12.5;
            let shot = overload(&mut b, u, &profile, &mut picks).expect("overload");
            assert_eq!(picks, vec![target; 4]);
            assert_eq!(shot.atk_scale, Some(if elite { 0.7 } else { 0.65 }));
            assert_ne!(profile.atk_scale, shot.atk_scale);
            for _ in 0..3 {
                dummy(&mut b);
            }
            b.units[u].skill.as_mut().unwrap().time_left = 16.;
            assert_eq!(acquire_targets(&mut b, u, &profile).len(), 3);
            b.skill_end(u, "duration");
            assert!(overload(&mut b, u, &profile, &mut picks).is_none());
            assert_eq!(b.error_count, 0, "{:?}", b.errors);
        }
    }

    #[test]
    fn aftershocks_and_shadow() {
        for elite in [false, true] {
            let (mut b, u) = fixture(elite);
            let t = *b
                .ally_units
                .iter()
                .find(|&&t| b.units[t].owner_unit == Some(u) && b.units[t].def_id == SHADOW)
                .expect("shadow");
            assert!(b.units[t].s().flags.has("noHeal"));
            let e = dummy(&mut b);
            let profile = effective_profile(&b, u);
            resolve_hit(
                &mut b,
                u,
                &profile,
                Some(e),
                &HitInfo {
                    is_skill: false,
                    index: 0,
                    attack_id: 1,
                    fortress_melee: false,
                    energy: 0.,
                },
                5.,
                10.,
            );
            assert!(b.units[e].find_buff(&mark_key(u)).is_some());
            let initial = b.units[e].hp;
            b.time = 0.3;
            b.run_scheduled();
            let first = b.units[e].hp;
            assert!(first < initial);
            b.time = 0.6;
            b.run_scheduled();
            assert_eq!(b.units[e].hp < first, elite);
            assert_eq!(b.error_count, 0, "{:?}", b.errors);
        }
    }
}

#[derive(Clone, Copy)]
struct Effects {
    shocks: usize,
    shock: f64,
    primary: f64,
    probability: f64,
    bomb: f64,
    radius: f64,
    stun: f64,
}
impl Effects {
    fn read(chess: &Value) -> Self {
        let tr = trait_bb(chess);
        let talent = talent_bb(chess, 0);
        let stat = |k: &str| num(talent.get(k), 0.);
        Self {
            shocks: if num(tr.get("attack@enable_third_attack"), 0.) > 0. {
                2
            } else {
                (num(tr.get("attack@times"), 2.).floor() - 1.).clamp(1., 2.) as usize
            },
            shock: num(tr.get("attack@append_atk_scale"), 0.5),
            primary: num(talent.get("attack@main_atk_scale"), 1.),
            probability: stat("attack@prob"),
            bomb: stat("attack@bomb_atk_scale"),
            radius: num(talent.get("attack@range_radius"), 1.1),
            stun: stat("attack@stun"),
        }
    }

    fn explode(self, b: &mut Battle, u: UId, e: UId, key: &str) {
        b.remove_buff_key(e, key);
        let (x, y) = (b.units[e].x, b.units[e].y);
        for v in b.foes_in_radius(x, y, self.radius, true) {
            let stats = b.units[u].s();
            let amount = stats.atk * stats.atk_scale_mul * self.bomb;
            b.deal_damage(
                Some(u),
                v,
                DmgOpts {
                    amount,
                    typ: "phys".into(),
                    is_splash: true,
                    tags: vec!["wisdel:bomb".into()],
                    ..Default::default()
                },
            );
            if self.stun > 0. && b.has_hp(v) {
                b.apply_status(
                    v,
                    "stun",
                    StatusOpts {
                        duration: Some(self.stun),
                        source: Some(u),
                        ..Default::default()
                    },
                );
            }
        }
    }

    // The projectile keeps the multiplier it launched with even when a
    // cast crosses the overload boundary or expires before impact.
    fn after_hit(self, scale: f64, skill: bool) -> AfterHitFn {
        Rc::new(move |b, u, target, _, x, y| {
            for i in 1..=self.shocks {
                b.after(
                    0.3 * i as f64,
                    Rc::new(move |b, _| {
                        let key = mark_key(u);
                        for e in b.foes_in_radius(x, y, SPLASH, true) {
                            if b.units[e].is_flying() {
                                continue;
                            }
                            let boost = if Some(e) == target { self.primary } else { 1. };
                            let s = b.units[u].s();
                            let amount = s.atk * s.atk_scale_mul * scale * self.shock * boost;
                            b.deal_damage(
                                Some(u),
                                e,
                                DmgOpts {
                                    amount,
                                    typ: "phys".into(),
                                    is_skill: skill,
                                    is_splash: true,
                                    tags: vec!["aftershock".into(), "wisdel:shock".into()],
                                    ..Default::default()
                                },
                            );
                            if b.has_hp(e)
                                && b.units[e].find_buff(&key).is_some()
                                && self.probability > 0.
                                && (self.probability >= 1. || b.rng.chance(self.probability))
                            {
                                self.explode(b, u, e, &key);
                            }
                        }
                    }),
                    Owner::Unit(u),
                    false,
                );
            }
        })
    }
}

fn mark_key(u: UId) -> String {
    format!("wisdel:mark:{u}")
}
fn mark(b: &mut Battle, u: UId, e: UId) {
    if !up(b, u) || !b.units[e].alive || b.units[e].side != Side::Enemy {
        return;
    }
    let key = mark_key(u);
    if b.units[e].find_buff(&key).is_none() {
        let mut flag = BuffSpec::new(&key);
        flag.source = Some(u);
        flag.tags = vec!["wisdel:mark".into()];
        b.add_buff(e, flag);
    }
}

fn overloaded(active: bool, duration: f64, left: f64) -> bool {
    active && duration > 0. && left <= duration / 2. + 1e-9
}

// Called only for a skill attack. Draw from all eligible targets with
// replacement. Never mutate the cached skill profile shared by future casts.
pub(crate) fn overload(
    b: &mut Battle,
    u: UId,
    profile: &Profile,
    targets: &mut Vec<UId>,
) -> Option<Profile> {
    let s = b.units[u].skill.as_ref()?;
    if s.id != S2 || !overloaded(s.active, s.duration, s.time_left) {
        return None;
    }
    let scale = num(s.bb.get("attack@atk_scale_ol"), 1.);
    let keys = b.units[u].range_keys.clone();
    let rule = Some(profile.rule());
    let mut pool = b.enemies_in_keys(&keys, Some(u), rule);
    for e in b.blocked_targets(u, rule) {
        if !pool.contains(&e) {
            pool.push(e)
        }
    }
    if pool.is_empty() {
        return None;
    }
    *targets = (0..4)
        .map(|_| pool[b.rng.pick_idx(pool.len()).unwrap()])
        .collect();
    let mut shot = profile.clone();
    shot.atk_scale = Some(scale);
    shot.after_hit = Some(Effects::read(&b.units[u].def.op().raw).after_hit(scale, true));
    Some(shot)
}

fn shadow_kit(host: UId) -> Kit {
    let aim = Rc::new(Cell::new(None::<UId>));
    let shot = aim.clone();
    let skill = SkillSpec {
        kind: Some("instant".into()),
        trigger_rule: Some("NEVER".into()),
        on_start: Some(Rc::new(move |b, ctx| {
            let u = ctx.unit;
            let (slow, lo, hi) = {
                let bb = &b.units[u].skill.as_ref().unwrap().bb;
                (
                    num(bb.get("sluggish"), 0.),
                    num(bb.get("sp_min"), 0.).floor(),
                    num(bb.get("sp_max"), 1.).floor(),
                )
            };
            if let Some(e) = shot.take().filter(|&e| b.units[e].alive) {
                let stats = b.units[u].s();
                let amount = stats.atk * stats.atk_scale_mul;
                b.deal_damage(
                    Some(u),
                    e,
                    DmgOpts {
                        amount,
                        typ: "arts".into(),
                        is_skill: true,
                        tags: vec!["skill".into(), "wisdel:shadow".into()],
                        ..Default::default()
                    },
                );
                if b.has_hp(e) {
                    if slow > 0. {
                        b.apply_status(
                            e,
                            "sluggish",
                            StatusOpts {
                                duration: Some(slow),
                                source: Some(u),
                                ..Default::default()
                            },
                        );
                    }
                    mark(b, host, e);
                }
            }
            let gain = lo + b.rng.int((hi - lo).max(1.));
            if gain > 0. {
                b.skill_gain_sp(u, gain, "init", false, false);
            }
        })),
        ..Default::default()
    };
    Kit {
        skill: Some(Rc::new(skill)),
        trait_: Some(ProfileOv {
            no_attack: Some(true),
            ..Default::default()
        }),
        install: Some(Rc::new(move |b, t| {
            let mut curse = BuffSpec::new("trait:abnormal");
            curse.flags = Some(Flags::of(&["noHeal"]));
            curse.allow_dead = true;
            curse.persist = true;
            b.add_buff(t, curse);
            let target = aim.clone();
            b.on(
                "tick",
                Rc::new(move |b, _| {
                    if !up(b, host)
                        || !b.units[t].can_act()
                        || b.units[t].s().flags.has("silence")
                        || !b.units[t]
                            .skill
                            .as_ref()
                            .is_some_and(|s| s.ready() && !s.active)
                    {
                        return;
                    }
                    let keys = b.units[host].range_keys.clone();
                    let mut pool = b.enemies_in_keys(
                        &keys,
                        Some(t),
                        Some(TargetRule {
                            ground_only: true,
                            can_hit_fly: false,
                            hit_sleep: false,
                            doll_hits_fly: false,
                        }),
                    );
                    if pool.is_empty() {
                        return;
                    }
                    let key = mark_key(host);
                    if pool.iter().any(|&e| b.units[e].find_buff(&key).is_none()) {
                        pool.retain(|&e| b.units[e].find_buff(&key).is_none());
                    }
                    b.sort_enemy_targets(t, &mut pool, None);
                    target.set(pool.first().copied());
                    b.skill_activate(t, "DEFAULT", false);
                }),
                0.,
                Owner::Unit(t),
                false,
            );
            b.on(
                "death",
                Rc::new(move |b, ctx| {
                    if ctx.unit == Some(t) {
                        b.remove_buff_key(host, &format!("wisdel:camou:{t}"));
                    }
                }),
                0.,
                Owner::Unit(t),
                false,
            );
        })),
        ..Default::default()
    }
}

fn deploy_shadow(b: &mut Battle, host: UId) {
    if b.ally_units
        .iter()
        .filter(|&&i| {
            let t = &b.units[i];
            t.alive && t.owner_unit == Some(host) && t.def_id == SHADOW
        })
        .count()
        >= 3
    {
        return;
    }
    let h = &b.units[host];
    let (r, c) = (h.tile_r, h.tile_c);
    let tile = h
        .range_keys
        .iter()
        .map(|k| (k.div_euclid(COLS), k.rem_euclid(COLS)))
        .filter(|&(y, x)| {
            b.grid.in_rect(y, x)
                && (0..b.players.len()).any(|i| b.on_own_board(Some(i), y, x))
                && b.grid.can_stand(y, x, true)
                && !b.is_reserved_tile(y, x)
                && b.occ[(y * COLS + x) as usize].is_none_or(|p| !b.units[p].alive)
        })
        .min_by_key(|&(y, x)| ((r - y).pow(2) + (c - x).pow(2), y, x));
    let Some((y, x)) = tile else { return };
    let Some(t) = b.spawn_token_with(
        host,
        SHADOW,
        y,
        x,
        SpawnOpts {
            kit: Some(shadow_kit(host)),
            any_source: true,
            ..Default::default()
        },
    ) else {
        return;
    };
    if up(b, host) && ally_selectable(b, host, t) && (r - y).abs() + (c - x).abs() <= 1 {
        let mut camo = BuffSpec::new(&format!("wisdel:camou:{t}"));
        camo.flags = Some(Flags::of(&["camou"]));
        camo.source = Some(t);
        camo.visible = true;
        camo.tags = vec!["talent".into()];
        b.add_buff(host, camo);
    }
}

pub fn wisdel(b: &mut Battle, u: UId) -> Kit {
    let chess = &b.units[u].def.op().raw;
    let fx = Effects::read(chess);
    let bb = &chess["skill"]["bb"];
    let spec = SkillSpec {
        kind: Some("duration".into()),
        mods: Some(mods(&[
            ("atkPct", num(bb.get("atk"), 0.)),
            ("batPct", bat_mod(bb.get("base_attack_time"), chess, "")),
        ])),
        targeting: Some(Targeting {
            max_targets: Some(3.),
            ..Default::default()
        }),
        attack: Some(ProfileOv {
            after_hit: Some(fx.after_hit(1., true)),
            ..Default::default()
        }),
        ..Default::default()
    };
    Kit {
        skill: select_spec(b, u, None, vec![(S2, spec)]),
        trait_: Some(ProfileOv {
            splash_radius: Some(SPLASH),
            dmg_mul_fn: Some(Rc::new(move |_, _, _| fx.primary)),
            trait_on_each_hit: Some(Rc::new(|b, u, e, hit| {
                if hit.kind == "main" {
                    mark(b, u, e)
                }
            })),
            after_hit: Some(fx.after_hit(1., false)),
            ..Default::default()
        }),
        talents: vec![Rc::new(|b, u| {
            b.on(
                "death",
                Rc::new(move |b, ctx| {
                    if ctx.unit == Some(u) {
                        let key = mark_key(u);
                        for e in b.enemies.clone() {
                            if b.units[e].find_buff(&key).is_some() {
                                b.remove_buff_key(e, &key);
                            }
                        }
                    }
                }),
                0.,
                Owner::Unit(u),
                false,
            );
            b.on(
                "deploy",
                Rc::new(move |b, ctx| {
                    if ctx.unit == Some(u) {
                        deploy_shadow(b, u);
                    }
                }),
                0.,
                Owner::Unit(u),
                false,
            );
        })],
        ..Default::default()
    }
}
