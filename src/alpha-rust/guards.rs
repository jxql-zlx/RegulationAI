//! Local V3_1_1 strategy rules. No additional network inputs or trainable weights.
use crate::data::{CId, Data};
use crate::econ::cands::{Act, Cand};
use crate::game::{Game, Kind, Loc, R};
use serde_json::{json, Value};

pub const ORIGINAL: [&str; 4] = ["band_bonus", "band_amiya", "band_takecare", "band_fund"];
pub const PARTY: [&str; 4] = ["band_limit", "band_jesica", "band_mess", "band_bonus"];
pub const PORTED: [&str; 8] = [
    "band_bonus",
    "band_amiya",
    "band_takecare",
    "band_fund",
    "band_limit",
    "band_jesica",
    "band_mess",
    "band_harold",
];
pub fn enabled() -> bool {
    std::env::var("REGULATION_GUARDS").as_deref() == Ok("1")
}

pub fn eligible(g: &Game, band: &str) -> bool {
    let (bonds, cards): (&[&str], &[&str]) = match band {
        "band_limit" => (
            &["skillfulShip", "preciShip", "visiShip"],
            &["chess_char_3_16_a", "chess_char_4_26_a"],
        ),
        "band_jesica" | "band_harold" => (&["victoriaShip", "steadShip"], &["chess_char_4_14_a"]),
        "band_mess" => (&["egirShip"], &[]),
        "band_bonus" => (&["skillfulShip", "preciShip", "arcaneShip"], &[]),
        _ => return true,
    };
    let off = g.diy_off();
    bonds.iter().all(|id| {
        g.d.bid(id)
            .is_some_and(|b| !off[b as usize] && !g.bot_bond_unavailable(b))
    }) && cards
        .iter()
        .all(|id| g.d.cid(id).is_some_and(|c| g.pool_has(c)))
}

// Reserve each eligible player's preferred band before the shuffled draft.
// A banned build must not take the commander of another eligible player.
pub fn requests(g: &Game, offered: &[String]) -> [String; 4] {
    let mut assigned: [String; 4] = Default::default();
    for (seat, name) in PARTY.iter().enumerate() {
        let available = |id: &str| offered.iter().any(|x| x == id) && eligible(g, id);
        if available(name) {
            assigned[seat] = name.to_string();
        } else if seat == 1 && available("band_harold") {
            assigned[seat] = "band_harold".into();
        }
    }
    for i in 0..4 {
        if !assigned[i].is_empty() {
            continue;
        }
        if let Some(free) = ORIGINAL.iter().find(|&&id| {
            !assigned.iter().any(|b| b == id) && offered.iter().any(|b| b == id) && eligible(g, id)
        }) {
            assigned[i] = free.to_string();
        }
    }
    // If none of the four preferred builds can be fielded, retain a
    // complete legal commander draft without enabling a banned build.
    for i in 0..4 {
        if assigned[i].is_empty() {
            if let Some(id) = offered
                .iter()
                .find(|id| ORIGINAL.contains(&id.as_str()) && !assigned.contains(id))
            {
                assigned[i] = id.clone();
            }
        }
    }
    assigned
}

fn name(d: &Data, c: CId) -> &str {
    &d.ch(d.base_chess(c)).id
}

impl Game<'_> {
    // These events are independent of the network's action space.
    pub(crate) fn guard_grant(&mut self, prep: bool) {
        let key = match (self.band_id.as_deref(), prep) {
            (Some("band_jesica"), true) => "preparation_start_gain_chess_from_round",
            (Some("band_harold"), false) => "gain_bond_char_per_round",
            _ => return,
        };
        let counter = format!("guards:last:{}", key);
        if self.round < 1 || self.counter(&counter) == self.round as f64 {
            return;
        }
        for rule in self.band_meta_params(key) {
            let Some(start) = rule.get("round").and_then(Value::as_i64) else {
                continue;
            };
            let period = rule
                .get("preround")
                .and_then(Value::as_i64)
                .unwrap_or(1)
                .max(1);
            if self.round < start
                || (if prep {
                    self.round != start
                } else {
                    (self.round - start) % period != 0
                })
            {
                continue;
            }
            self.set_counter(&counter, self.round as f64);
            if prep {
                if let Some(item) = rule
                    .get("chess")
                    .and_then(Value::as_str)
                    .and_then(|s| self.d.iid(s))
                {
                    self.grant_item(item, false, "band");
                }
            } else if let Some(bond) = rule
                .get("bond")
                .and_then(Value::as_str)
                .and_then(|s| self.d.bid(s))
            {
                if let Some(id) =
                    self.roll_chess(self.shop.level, None, Some(bond), None, false, &[])
                {
                    self.grant_chess(id, false, true, "band");
                }
            }
            break;
        }
    }

    /// Both targeted commands cost zero and reset once per preparation.
    pub fn use_operator_command(&mut self, uid: u32) -> R {
        self.gate()?;
        self.sync_command();
        let s = self.command_skill().ok_or("BAD_TARGET")?;
        if self.command_reason(s).is_some()
            || s["targetType"] != "COMMON_CHESS"
            || s["availType"] != "ROUND_RESET"
            || s["cost"] != 0
        {
            return Err("BAD_TARGET");
        }
        let loc = self.find(uid).ok_or("BAD_TARGET")?;
        let pc = self.piece(uid).ok_or("BAD_TARGET")?;
        if !matches!(loc, Loc::Board(_) | Loc::Hand(_)) || pc.kind != Kind::Chess {
            return Err("BAD_TARGET");
        }
        let tier = (self.d.chess_tier(pc.id) + 1).min(6);
        let effect = s["effectId"].as_str().ok_or("BAD_TARGET")?;
        let action = s["buffs"][0]["key"].as_str().ok_or("BAD_TARGET")?;
        let replacement = match action {
            "skill_layer_limit_grow_round" => None,
            "skill_transform_char_up_tier" => {
                let id = self
                    .roll_chess(6, Some(tier), None, None, false, &[])
                    .ok_or("NO_TARGET_IN_POOL")?;
                if self.chess_excluded(id) || self.diy_unfilled(id) {
                    return Err("BAD_TARGET");
                }
                Some(id)
            }
            _ => return Err("COMMAND_NOT_PORTED"),
        };
        let state = self
            .command
            .as_mut()
            .and_then(|c| c.records.iter_mut().find(|x| x.effect_id == effect))
            .ok_or("BAD_TARGET")?;
        state.round = self.round;
        state.used = 1;
        state.total_used += 1;
        if let Some(id) = replacement {
            let mut old = self.detach(loc);
            self.remove_tokens_of(uid);
            let items = std::mem::take(&mut old.items);
            self.return_copies(&mut old);
            for item in items {
                self.stow(item, true, None);
            }
            self.check_item_merges(false);
            self.acquire_chess(id, "transform", true, false)
                .ok_or("TRANSFORM_FAILED")?;
        } else {
            self.command_marks
                .push(json!({"uid":uid,"round":self.round,"layerCapBonus":self.round}));
        }
        self.recompute();
        Ok(())
    }

    pub(crate) fn guard_cap(&self, uid: u32) -> i64 {
        self.command_marks
            .iter()
            .filter(|m| m["uid"] == uid && m["round"] == self.round)
            .filter_map(|m| m["layerCapBonus"].as_i64())
            .sum()
    }

    pub(crate) fn guard_command(&mut self, before_shop: bool) {
        if self.victoria_seat() {
            if before_shop {
                self.victoria_pager();
            } else {
                self.victoria_finish();
            }
            return;
        }
        let target = match (self.band_id.as_deref(), before_shop) {
            (Some("band_limit"), false) => {
                let ids = if self.round >= self.d.boss_round() {
                    [
                        "chess_char_6_diy1_a",
                        "chess_char_6_08_a",
                        "chess_char_4_18_a",
                    ]
                } else if self.round >= 12 {
                    [
                        "chess_char_4_18_a",
                        "chess_char_3_16_a",
                        "chess_char_4_26_a",
                    ]
                } else {
                    [
                        "chess_char_3_16_a",
                        "chess_char_4_18_a",
                        "chess_char_4_26_a",
                    ]
                };
                ids.iter().find_map(|id| {
                    self.board
                        .v
                        .iter()
                        .map(|x| &x.1)
                        .filter(|p| p.kind == Kind::Chess && name(self.d, p.id) == *id)
                        .max_by_key(|p| self.d.ch(p.id).is_golden)
                        .map(|p| p.uid)
                })
            }
            (Some("band_mess"), _) if self.round >= 4 => self
                .hand
                .iter()
                .flatten()
                .filter(|p| {
                    if p.kind != Kind::Chess {
                        return false;
                    }
                    let ch = self.d.ch(p.id);
                    !ch.is_golden
                        && !ch.is_diy
                        && self.d.chess_tier(p.id) < 6
                        && !ch.bonds.iter().any(|b| {
                            matches!(self.d.bond(*b).id.as_str(), "egirShip" | "skillfulShip")
                        })
                        && p.items.is_empty()
                })
                .max_by_key(|p| self.d.chess_tier(p.id))
                .map(|p| p.uid),
            _ => None,
        };
        if let Some(uid) = target {
            let _ = self.use_operator_command(uid);
        }
    }
}

use crate::game::Dir;

impl Game<'_> {
    fn victoria_seat(&self) -> bool {
        matches!(self.band_id.as_deref(), Some("band_jesica" | "band_harold"))
    }

    // Only choose actions already authorized by the engine, including hand
    // space, offer locks and the shared stock. No synthetic reward or purchase.
    pub(crate) fn guard_choice(&self, candidates: &[Cand]) -> Option<usize> {
        if !self.victoria_seat() {
            return None;
        }
        let count = |key: &str| {
            self.d
                .bid(key)
                .and_then(|b| self.bonds[b as usize])
                .filter(|s| s.active)
                .map_or(0., |s| s.count)
        };
        let ready = count("victoriaShip") >= 6. && count("steadShip") >= 3.;
        let owned = self.all_chess();
        let rank = |id| {
            let base = name(self.d, id);
            let missing = !owned
                .iter()
                .filter_map(|&uid| self.piece(uid))
                .any(|p| name(self.d, p.id) == base);
            match base {
                "chess_char_4_14_a" if missing => 4,
                "chess_char_4_15_a" if missing => 3,
                "chess_char_5_17_a" if missing => 2,
                "chess_char_3_21_a" if ready => 1,
                _ => 0,
            }
        };
        candidates
            .iter()
            .enumerate()
            .filter_map(|(i, c)| {
                let score = match c.act {
                    Act::Buy(k) => {
                        let slot = self.shop.slots.get(k)?.as_ref()?;
                        if slot.kind != Kind::Chess || slot.sold {
                            return None;
                        }
                        rank(slot.id)
                    }
                    Act::Offer(k) => {
                        let slot = self.offers.first()?.slots.get(k)?;
                        if slot.kind != Kind::Chess || slot.sold {
                            return None;
                        }
                        rank(slot.id)
                    }
                    _ => 0,
                };
                (score > 0).then_some((score, i))
            })
            .max()
            .map(|(_, i)| i)
    }

    pub(crate) fn guard_diy(&self, st: &crate::diy::BringSt, candidates: &[Cand]) -> Option<usize> {
        if !enabled() {
            return None;
        }
        Some(self.team_diy(st, candidates))
    }

    pub(crate) fn team_diy(&self, st: &crate::diy::BringSt, candidates: &[Cand]) -> usize {
        let desired = match (self.band_id.as_deref(), st.tier) {
            (Some("band_limit"), 6) => Some(("char_1035_wisdel", 1)),
            (Some("band_jesica" | "band_harold"), 5) => Some(("char_4152_morphs", 2)),
            _ => None,
        };
        if desired.is_some() && st.picks.is_empty() {
            for (i, c) in candidates.iter().enumerate() {
                if let Act::Diy(t, k) = c.act {
                    let op = &st.tab.tiers[t].cands[k];
                    if desired == Some((op.char_id.as_str(), op.skill_index)) {
                        return i;
                    }
                }
            }
        }
        candidates
            .iter()
            .position(|c| matches!(c.act, Act::DiyStop))
            .expect("a DIY tier must provide the stop action")
    }

    pub(crate) fn victoria_target(&self, iid: u16, target: u32) -> bool {
        if !self.victoria_seat() {
            return true;
        }
        if self.d.it(iid).id == "chess_item_4_01_e_a" {
            return self.offers.is_empty()
                && self.piece(target).is_some_and(|p| {
                    p.kind == Kind::Chess
                        && self
                            .d
                            .ch(p.id)
                            .bonds
                            .first()
                            .is_some_and(|b| self.d.bond(*b).id == "victoriaShip")
                });
        }
        self.victoria_gear(iid).is_none_or(|uid| uid == target)
    }

    pub(crate) fn victoria_pager(&mut self) {
        if !self.victoria_seat() || !self.offers.is_empty() {
            return;
        }
        let Some((item, id)) = self
            .item_cards()
            .iter()
            .find(|p| self.d.it(p.id).id == "chess_item_4_01_e_a")
            .map(|p| (p.uid, p.id))
        else {
            return;
        };
        if let Some(target) = self
            .all_chess()
            .into_iter()
            .find(|&uid| self.victoria_target(id, uid))
        {
            let _ = self.equip(item, target);
        }
    }

    fn victoria_gear(&self, iid: u16) -> Option<u32> {
        let rec = self.d.it(iid);
        if rec.item_type != "EQUIP"
            || rec
                .kind
                .as_deref()
                .is_some_and(|k| k.starts_with("consume_on_equip"))
            || rec.raw["canGiveBond"] == true
        {
            return None;
        }
        if !rec.is_golden && rec.golden.is_none() && !rec.raw["upgradeChessId"].is_string() {
            return None;
        }
        let smith = "chess_char_4_15_a";
        let room = || {
            self.board.v.iter().map(|(_, p)| p).filter(|p| {
                p.kind == Kind::Chess
                    && p.items.len() < self.d.equip_slots(p.id) as usize
                    && !(self.d.item_forbids_diy(iid) && self.d.ch(p.id).is_diy)
            })
        };
        if !rec.is_golden && self.round < self.d.boss_round() {
            if let Some(p) = room().find(|p| name(self.d, p.id) == smith) {
                return Some(p.uid);
            }
        }
        room()
            .filter(|p| name(self.d, p.id) != smith)
            .max_by_key(|p| {
                (
                    p.items.is_empty(),
                    self.d.chess_tier(p.id),
                    self.d.ch(p.id).is_golden,
                )
            })
            .map(|p| p.uid)
    }

    fn victoria_finish(&mut self) {
        let items: Vec<_> = self.item_cards().iter().map(|p| (p.uid, p.id)).collect();
        for (item, id) in items {
            if let Some(target) = self.victoria_gear(id) {
                let _ = self.equip(item, target);
            }
        }
        self.face_jessica();
    }

    fn face_jessica(&mut self) {
        let locate = |id: &str| {
            self.board
                .v
                .iter()
                .filter(|(_, p)| p.kind == Kind::Chess && name(self.d, p.id) == id)
                .max_by_key(|(_, p)| self.d.ch(p.id).is_golden)
                .map(|(k, p)| (*k, p.uid))
        };
        let (Some(((r, c), _)), Some((here, uid))) =
            (locate("chess_char_4_14_a"), locate("chess_char_5_17_a"))
        else {
            return;
        };
        let mut spots = [
            (r, c - 1, Dir::Right),
            (r, c + 1, Dir::Left),
            (r - 1, c, Dir::Up),
            (r + 1, c, Dir::Down),
        ];
        spots.sort_by_key(|&(x, y, _)| (x, y) != here);
        for (x, y, dir) in spots {
            if (x, y) != here && self.board.get((x, y)).is_some() {
                continue;
            }
            if self.move_to_board(uid, x, y, dir).is_ok() {
                return;
            }
        }
    }
}

#[cfg(test)]
#[path = "guard_tests.rs"]
mod guard_tests;
