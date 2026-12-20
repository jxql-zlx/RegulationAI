//! Skills selected by the local four-seat bots outside AlphaArk's default loadout.
use super::{chess3::allies_in_grid, num};
use crate::sim::content::ProfileOv;
use crate::sim::professions::BoomCtx;
use crate::sim::projectiles::{speed_of, ProjSpec};
use crate::sim::skills::SkillSpec;
use crate::sim::unit::{BuffSpec, UId};
use crate::sim::Battle;
use serde_json::Value;
use std::rc::Rc;

pub(super) fn warfarin(bb: &Value) -> SkillSpec {
    let attack = num(bb.get("atk"), 0.);
    let loss = num(bb.get("hp_ratio"), 0.03);
    let duration = num(bb.get("duration"), 15.);
    let interval = num(bb.get("interval"), 1.).max(0.1);
    SkillSpec {
        kind: Some("instant".into()),
        heal: Some(true),
        on_start: Some(Rc::new(move |b, ctx| {
            let src = ctx.unit;
            let apply = |b: &mut Battle, dst| {
                let mut buff = BuffSpec::new("bldsk:plasma");
                buff.source = Some(src);
                buff.duration = Some(duration + 1e-6);
                buff.mods = Some(vec![("atkPct".into(), attack)]);
                buff.visible = true;
                buff.interval = interval;
                buff.on_tick = Some(Rc::new(move |b, target, _, _| {
                    let amount = b.units[target].s().max_hp * loss;
                    b.deal_hp_lose(
                        target,
                        amount,
                        None,
                        vec!["skill".into(), "plasma".into()],
                        false,
                    );
                }));
                b.add_buff(dst, buff);
            };
            apply(b, src);
            let mut others = allies_in_grid(b, src);
            others.retain(|&id| id != src);
            if let Some(i) = b.rng.pick_idx(others.len()) {
                apply(b, others[i]);
            }
        })),
        ..Default::default()
    }
}

pub(super) fn brigid(bb: &Value) -> SkillSpec {
    let jumps = num(bb.get("times"), 0.).floor() as usize;
    SkillSpec {
        kind: Some("instant".into()),
        attack: Some(ProfileOv {
            atk_scale: Some(num(bb.get("atk_scale"), 1.)),
            boomerang_onward: Some(Rc::new(move |b, c| {
                let ctx = Rc::new(BoomCtx {
                    unit: c.unit,
                    target: c.target,
                    x: c.x,
                    y: c.y,
                    attack_id: c.attack_id,
                    is_skill: c.is_skill,
                    home: c.home.clone(),
                    come_back: c.come_back.clone(),
                    hit: c.hit.clone(),
                    profile: c.profile.clone(),
                });
                let hit = c.target.into_iter().collect();
                bounce(b, ctx, c.target, c.x, c.y, jumps, hit)
            })),
            ..Default::default()
        }),
        ..Default::default()
    }
}

// Prefer a new target, then the nearest, then the earlier spawn. Retain the
// original attack's hit callback, so later jumps don't create new attacks.
fn bounce(
    b: &mut Battle,
    ctx: Rc<BoomCtx>,
    prev: Option<UId>,
    x: f64,
    y: f64,
    left: usize,
    hit: Vec<UId>,
) {
    if left == 0 || !(ctx.home)(b) {
        return (ctx.come_back)(b, x, y);
    }
    let mut near = b.foes_in_radius(x, y, 1.5, false);
    near.retain(|&e| {
        Some(e) != prev && b.can_target_enemy(Some(ctx.unit), e, Some(ctx.profile.rule()))
    });
    let rank = |&id: &UId| {
        let e = &b.units[id];
        (
            hit.contains(&id),
            (e.x - x).powi(2) + (e.y - y).powi(2),
            e.spawn_seq,
        )
    };
    let Some(&target) = near
        .iter()
        .min_by(|a, b| rank(a).partial_cmp(&rank(b)).unwrap())
    else {
        return (ctx.come_back)(b, x, y);
    };
    b.add_projectile(ProjSpec {
        from: ctx.unit,
        from_xy: Some((x, y)),
        target,
        speed: speed_of("boomerang"),
        source: Some(ctx.unit),
        visual: "boomerang",
        hit_dead: true,
        on_hit: Rc::new(move |b, t, tx, ty| {
            let mut seen = hit.clone();
            if let Some(id) = t {
                seen.push(id);
                (ctx.hit)(b, t, tx, ty);
            }
            bounce(b, ctx.clone(), t, tx, ty, left - 1, seen)
        }),
    });
}
