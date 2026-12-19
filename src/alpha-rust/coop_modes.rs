//! Mode-specific extensions to the four-seat sh_env entry point.
use crate::{coop, env, guards, teach};
use serde_json::{json, Value};
use std::{env as vars, fs, path::Path};

const ROOT: &str = env!("CARGO_MANIFEST_DIR");
const HARD: &str = "mode_multi_hard";
const ABYSS: &str = "mode_multi_abyss";

pub fn supported(mode: &str) -> bool {
    matches!(mode, HARD | ABYSS)
}

fn default(key: &str, value: &str) {
    if vars::var_os(key).is_none_or(|v| v.is_empty()) {
        vars::set_var(key, value);
    }
}

fn validate_rules(mode: &str, br: &Value) -> Result<(), String> {
    let difficulty = match mode {
        HARD => "HARD",
        ABYSS => "ABYSS",
        _ => return Err(format!("ECON_MODE={mode} is not ported for co-op")),
    };
    if br["modeId"] != mode || br["difficulty"] != difficulty || br["isSolo"] != false {
        return Err(format!(
            "SH_BOSSRULES must match {mode} ({difficulty}), got {}",
            br["modeId"]
        ));
    }
    let pools = br["poolHpN"]
        .as_object()
        .ok_or("missing co-op boss pools")?;
    if pools.is_empty()
        || pools.values().any(|v| {
            v.as_array().is_none_or(|a| {
                a.len() != coop::SEATS || a.iter().any(|hp| hp.as_f64().is_none_or(|n| n <= 0.))
            })
        })
    {
        return Err(format!("missing boss HP for 1–4 survivors in {mode}"));
    }
    Ok(())
}

/// Run only at process entry, before initialization of worker threads or tables.
pub fn configure(mode: &str) -> Result<(), String> {
    if !supported(mode) {
        return Err(format!(
            "ECON_MODE={mode} is not ported for co-op (use {HARD} or {ABYSS})"
        ));
    }
    default("ECON_VERSION", "act3autochess@V3_1_1");
    default(
        "SP_REPO",
        &format!("{ROOT}/../../Stronghold-Protocol-0.4.2"),
    );
    default("SH_TABLES", &format!("{ROOT}/tables_v3_1_1.json"));
    default("SH_SIMDATA", &format!("{ROOT}/guards-sim.json"));
    default("SH_BOSSRULES", &format!("{ROOT}/bossrules_{mode}.json"));
    default("ECON_POTENTIAL", "6");
    if vars::var("ECON_POTENTIAL").as_deref() != Ok("6") {
        return Err("four-seat play uses ECON_POTENTIAL=6 to match the local simulator".into());
    }
    if guards::enabled() {
        default("ECON_DIY", "1");
        default("ECON_DIY_POOL", "regulation-guards.json");
        default("SH_DIY", &format!("{ROOT}/guards-diy.json"));
    }
    let file = vars::var_os("SH_BOSSRULES").unwrap();
    let rules = fs::read(Path::new(&file)).map_err(|e| format!("SH_BOSSRULES: {e}"))?;
    let br: Value = serde_json::from_slice(&rules).map_err(|e| format!("SH_BOSSRULES: {e}"))?;
    validate_rules(mode, &br)
}

/// Also check the resolved table when a library caller bypasses sh_env.
pub(crate) fn sim_for(d: &crate::data::Data) -> std::rc::Rc<teach::SimCtx> {
    let sim = env::sim_ctx();
    let doc = &sim.data.raw;
    assert_eq!(
        doc["game"]["bossRules"]["modeId"], d.mode_id,
        "wrong co-op boss table"
    );
    assert_eq!(
        doc["potential"].as_i64().unwrap_or(6),
        6,
        "co-op needs potential 6"
    );
    sim
}

/// Resolve the same raw data, shared economy and sim overlay as sh_env policy.
/// Never request a network, advance a wave or run a battle.
pub fn inspect(mode: &str) -> Value {
    let sh = env::Shared::load_mode(None, mode);
    let d = &sh.d;
    let sim = sim_for(d);
    let br = &sim.data.raw["game"]["bossRules"];
    let mut c = coop::Coop::new(d, 618771);
    coop::draft_selected(&mut c, guards::enabled());
    c.pool_check().expect("inconsistent shared stock");
    let scale: Vec<_> = (1..=d.hidden_round().unwrap_or(d.boss_round()))
        .map(|round| teach::enemy_scale(d, round))
        .collect();
    let picks: Vec<_> = sh
        .diy
        .iter()
        .flat_map(|t| &t.tiers)
        .flat_map(|t| &t.cands)
        .map(|op| json!([op.char_id, op.skill_index, op.uni_equip_id]))
        .collect();
    json!({
        "modeId": d.mode_id, "difficulty": d.difficulty(), "seats": c.seats.len(),
        "draft": c.seats.iter().map(|g| &g.band_id).collect::<Vec<_>>(),
        "potential": sim.data.raw["potential"], "picks": picks, "enemyScale": scale,
        "bossRules": br, "bossRound": d.boss_round(), "hiddenRound": d.hidden_round(),
        "lpCapPerRound": d.lp_cap_per_round(),
    })
}
