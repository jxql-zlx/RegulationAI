"""Build a separate local source tree for the RegulationAI commander extension."""
from argparse import ArgumentParser
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REV = "48cda56acf9d1679130f1b853212dd436e85515c"
MODES = {"mode_multi_abyss": "ABYSS", "mode_multi_hard": "HARD"}
POTENTIAL = 6


def roster(engine, dest, host):
    """Export the two authorized loadouts from the local game data, without an episode."""
    picks = {"5": ("char_4152_morphs", 2), "6": ("char_1035_wisdel", 1)}
    table = json.loads((engine / "diy_v3_1_1_all.json").read_text(encoding="utf8"))
    table["pool"] = "regulation-guards.json"
    for tier, (operator, skill) in picks.items():
        spec = table["tiers"][tier]
        spec["cands"] = [op for op in spec["cands"]
                         if op["charId"] == operator and op["skillIndex"] == skill]
        if len(spec["cands"]) != 1:
            raise ValueError(f"Missing or ambiguous loadout: {operator} skill {skill + 1}")
    if table["tiers"]["6"]["cands"][0].get("uniEquipId") != "uniequip_002_wisdel":
        raise ValueError("Unexpected Wis'adel module")
    # Regenerate even when the roster hasn't changed: older installations used P1.
    # The engine loads one set of definitions and overlays SH_BOSSRULES per mode.
    version = "act3autochess@V3_1_1"
    with TemporaryDirectory(dir=dest) as tmp:
        out = Path(tmp)
        selected = out / "guards-diy.json"
        selected.write_text(json.dumps(table, ensure_ascii=False), encoding="utf8")
        common = None
        for mode, difficulty in MODES.items():
            sim = out / ("guards-sim.json" if common is None else "comparison.json")
            subprocess.run(["node", "tools/gen_simdata.mjs", str(sim), "--version", version,
                            "--diy", str(selected), "--potential", str(POTENTIAL), "--mode", mode],
                           cwd=engine, check=True, env={**os.environ, "SP_REPO": str(host), "ECON_VERSION": version},
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            data = json.loads(sim.read_text(encoding="utf8"))
            rules = data["game"].pop("bossRules")
            if rules["modeId"] != mode or rules["difficulty"] != difficulty or rules["isSolo"]:
                raise ValueError(f"Wrong rules for {mode}")
            if not rules["poolHpN"] or any(len(hp) != 4 for hp in rules["poolHpN"].values()):
                raise ValueError(f"Missing four-seat boss pools for {mode}")
            if common is None:
                common = data
            elif data != common:
                raise ValueError(f"{mode} requires separate combat definitions")
            (out / f"bossrules_{mode}.json").write_text(json.dumps(rules), encoding="utf8")
        if common["potential"] != POTENTIAL or any(
                cv and cv[0] != POTENTIAL for cv in common["cultivation"].values()):
            raise ValueError("Wrong potential for owned operators")
        for operator, skill in picks.values():
            if not any(f"|diy|{operator}|{skill}|" in key for key in common["diy"]):
                raise ValueError(f"Missing combat data for {operator}")
        for group in ("diy", "diyTokens"):
            if not common[group] or any(not key.endswith(f"|p{POTENTIAL}") for key in common[group]):
                raise ValueError(f"Wrong potential in {group}")
        subprocess.run(["node", str(HERE / "extra-loadouts.mjs"), str(out / "guards-sim.json"),
                        str(host), version], cwd=engine, check=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        for name in ["guards-diy.json", "guards-sim.json", *(f"bossrules_{m}.json" for m in MODES)]:
            (out / name).replace(dest / name)


def install(runtime, host):
    base = runtime / ("alpha-ark-v0.3.1-" + REV[:8])
    if json.loads((base / "local.json").read_text(encoding="utf8"))["source"] != REV:
        raise ValueError("Unexpected AlphaArk revision")
    engine = base / "engine"
    dest = base / "regulation-engine"
    marker = dest / ".regulation-source"
    if dest.exists() and (not marker.is_file() or marker.read_text("ascii") != REV):
        raise ValueError(f"Unrecognized output directory: {dest}")
    patches = {}

    def edit(file, before, after):
        text = patches.get(file) or (engine / "src" / file).read_text(encoding="utf8")
        if text.count(before) != 1:
            raise ValueError(f"{file}: expected one occurrence of {before[:64]!r}")
        patches[file] = text.replace(before, after)

    edit("lib.rs", "pub mod livefix;", "pub mod livefix;\npub mod guards;\npub mod coop_modes;")
    edit("teach.rs", "fn enemy_scale(d: &Data, r: i64)", "pub(crate) fn enemy_scale(d: &Data, r: i64)")
    edit("coop.rs", "pub const SEATS: usize = 4;", """pub const SEATS: usize = 4;
#[cfg(test)]
#[path = "coop_tests.rs"]
mod coop_tests;""")
    edit("coop.rs", "let sim = crate::env::sim_ctx();",
         "let sim = crate::coop_modes::sim_for(d);")
    edit("sim/content/kits/mod.rs", "pub mod morphs;", "pub mod morphs;\npub mod wisdel;\nmod coop_skills;")
    kits = "sim/content/kits/"
    edit(kits + "chess3.rs", '    if sel.as_deref() == Some("skchr_bldsk_2") { todo!("bldsk S2 (plasma)"); }\n', '')
    edit(kits + "chess3.rs", """let skill = select_spec(b, u, Some(sk), vec![]);
    let (sp_self, sp_rand)""", """let skill = select_spec(b, u, Some(sk),
        vec![("skchr_bldsk_2", super::coop_skills::warfarin(&bb))]);
    let (sp_self, sp_rand)""")
    edit(kits + "brigid.rs", 'if sid.as_deref() != Some("skchr_brigid_2")',
         'if !matches!(sid.as_deref(), Some("skchr_brigid_1") | Some("skchr_brigid_2"))')
    edit(kits + "brigid.rs", 'let skill = super::select_spec(b, u, Some(s2), vec![]);',
         """let first = skill_rec(&chess, "skchr_brigid_1");
    let skill = super::select_spec(b, u, Some(s2),
        vec![("skchr_brigid_1", super::coop_skills::brigid(&rec_bb(first.as_ref())))]);""")
    skadi = kits + "batch_b/skadi2.rs"
    edit(skadi, 'if sid.as_deref() == Some(S1) || sid.as_deref() == Some(S2) { todo!("skadi2 skill {:?}", sid); }',
         'if sid.as_deref() == Some(S1) { todo!("skadi2 skill {:?}", sid); }')
    edit(skadi, 'skill.map(|s| (*s).clone()), vec![]);',
         '''skill.map(|s| (*s).clone()), vec![(S2, SkillSpec {
        kind: Some("toggle".into()), trigger_rule: Some("SP_FULL".into()), ..Default::default() })]);
    let s2_def = num6(bb.get("def"), 0.0);''')
    edit(skadi, 'if on && is_def {', 'if on && is_def && !sid_s2(b2, unit) {')
    edit(skadi, 'if on && sid_s2(b2, unit) { todo!("skadi2 S2 inspire"); }',
         """if on && sid_s2(b2, unit) {
                let atk = b2.units[unit].s().atk * s3_atk;
                let def = b2.units[unit].s().def * s2_def;
                for &a in &allies {
                    if a != unit { inspire(b2, a, atk, unit, false); inspire(b2, a, def, unit, true); }
                }
            }""")
    # The local Victoria controller switches Jessica to S1 on some boards.
    # The shield already implements its duration extension and adjacent DEF aura.
    supports = "sim/content/kits/batch_a/supports.rs"
    edit(supports, 'if sid.as_deref() != Some(S3) { todo!("jesca2 skill {:?}", sid); }',
         'if !matches!(sid.as_deref(), Some(JESCA_S1) | Some(S3)) { todo!("jesca2 skill {:?}", sid); }')
    edit(supports, """let skill = select_spec(b, u, None, vec![(S3, s3)]);
    let s1_ext = num(b1.get("duration"), 0.0);""",
         """let s1 = SkillSpec { kind: Some("toggle".into()), trigger_rule: Some("SP_FULL".into()),
        mods: Some(vec![("atkPct".into(), num(b1.get("atk"), 0.0)), ("defPct".into(), num(b1.get("def"), 0.0))]),
        ..Default::default() };
    let skill = select_spec(b, u, None, vec![(JESCA_S1, s1), (S3, s3)]);
    let s1_ext = num(b1.get("duration"), 0.0);""")
    edit("sim/content/kits/mod.rs", '"char_4152_morphs" => morphs::morphs(b, u),',
         '"char_4152_morphs" => morphs::morphs(b, u),\n        "char_1035_wisdel" => wisdel::wisdel(b, u),')
    edit("sim/ai.rs", "    let prof: &Profile = owned.as_ref().unwrap_or(prof);",
         """    if is_skill {
        if let Some(shot) = super::content::kits::wisdel::overload(b, u, owned.as_ref().unwrap_or(prof), &mut targets) {
            owned = Some(shot);
        }
    }
    let prof: &Profile = owned.as_ref().unwrap_or(prof);""")
    for file, key in [("env.rs", "PORTED_BANDS"), ("econ/team.rs", "TM_BANDS")]:
        edit(file, f'pub const {key}: [&str; 4] = ["band_bonus", "band_amiya", "band_takecare", "band_fund"];',
             f'pub const {key}: [&str; 8] = crate::guards::PORTED;')
    edit("effects.rs", "Hook::PrepEnd => self.band_prep_end(),",
         """Hook::PrepStart => self.guard_grant(true),
            Hook::RoundStart => self.guard_grant(false),
            Hook::PrepEnd => self.band_prep_end(),""")
    edit("teach.rs", "    seat.loadout_fields(g, p.id, &mut u);\n    Value::Object(u)",
         """    let bonus = g.guard_cap(p.uid);
    if bonus > 0 { u.insert("commandLayerCapBonus".into(), json!(bonus)); }
    seat.loadout_fields(g, p.id, &mut u);
    Value::Object(u)""")
    edit("teach.rs", 'if !marks.is_empty() { todo!("battleInput command marks"); }',
         'if marks.iter().any(|m| m.get("layerCapBonus").is_none()) { todo!("battleInput command marks"); }')
    edit("econ/cands.rs", "let mut c = cand(T_EQUIP, Act::Equip(it.uid, p.uid));",
         """if !self.victoria_target(it.id, p.uid) { continue; }
                let mut c = cand(T_EQUIP, Act::Equip(it.uid, p.uid));""")
    edit("coop.rs", "if ps.done || ps.steps_n >= 160 { ps.done = true; return; }",
         """if ps.done || ps.steps_n >= 160 { ps.done = true; return; }
    g.victoria_pager();""")

    # Keep forced choices out of the policy's recorded probability stream.
    for phase, selector in [('phase', 'g.guard_choice(&cands)'), ('"diy"', 'g.guard_diy(&bst, &cands)')]:
        start = 'let k = decide(g, sh, cfg, &ctx, ' + phase + ', &cands,'
        candidates = [line.strip() for line in patches["coop.rs"].splitlines() if line.strip().startswith(start)]
        if len(candidates) != 1 or not candidates[0].endswith(");"):
            raise ValueError(f"Unexpected co-op decision code for {phase}")
        call = candidates[0][len('let k = '):-1]
        edit("coop.rs", candidates[0], f"let k = {selector}.unwrap_or_else(|| {call});")

    # Keep the upstream four-band random pool when the extension is not selected.
    # v0.3.1 also accepts an explicit four-seat rotation. Keep it independent
    # of the automatic lineup, and keep its default base at four entries.
    edit("coop.rs", "|| PORTED_BANDS.iter().map(|s| s.to_string()).collect()",
         "|| crate::guards::ORIGINAL.iter().map(|s| s.to_string()).collect()")
    draft = "fn band_draft(c: &mut Coop, dup: Option<&[String]>) -> Vec<Value> {"
    edit("coop.rs", draft, draft + """
    draft_impl(c, crate::guards::enabled() && dup.is_none(), dup)
}
pub(crate) fn draft_selected(c: &mut Coop, guards: bool) -> Vec<Value> {
    draft_impl(c, guards, None)
}
fn draft_impl(c: &mut Coop, guards: bool, dup: Option<&[String]>) -> Vec<Value> {""")
    edit("coop.rs", "filter(|b| PORTED_BANDS.contains(&b.as_str())).collect();",
         """filter(|b| {
        if guards || dup.is_some() || coop_bands().is_some() { PORTED_BANDS.contains(&b.as_str()) }
        else { crate::guards::ORIGINAL.contains(&b.as_str()) }
    }).collect();
    let requested = guards.then(|| crate::guards::requests(c.take(0), &offered));""")
    edit("coop.rs", "let want = match dup {",
         "let want = match dup.or_else(|| requested.as_ref().map(|bands| bands.as_slice())) {")
    for file, spaces in [("env.rs", 8), ("coop.rs", 12)]:
        pad = " " * spaces
        anchor = pad + "g.dispatch(Hook::PrepStart, &mut ev);"
        edit(file, anchor, anchor + "\n" + pad + "g.guard_command(true);")
    for file, line in [("env.rs", "        let _ = g.set_ready(true);"),
                       ("coop.rs", "    if g.hand.iter().all(|x| x.is_some()) {")]:
        anchor = "\n" + line
        edit(file, anchor, "\n" + line[:len(line) - len(line.lstrip())] + "g.guard_command(false);" + anchor)
    edit("bin/sh_env.rs", "fn main() {", """fn main() {
    if std::env::args().nth(1).as_deref() == Some("--list-strategies") {
        println!("{}", stronghold_rs::env::PORTED_BANDS.join(","));
        return;
    }
    let mode = std::env::var("ECON_MODE").unwrap_or_default();
    let check = std::env::args().nth(1).as_deref() == Some("--check-coop");
    if check || mode.starts_with("mode_multi_") {
        if let Err(message) = stronghold_rs::coop_modes::configure(&mode) {
            eprintln!("{}", message);
            std::process::exit(2);
        }
        if check {
            println!("{}", stronghold_rs::coop_modes::inspect(&mode));
            return;
        }
    }""")
    edit("bin/sh_env.rs", 'econ_mode != "mode_single_20" && econ_mode != "mode_multi_abyss"',
         'econ_mode != "mode_single_20" && !stronghold_rs::coop_modes::supported(&econ_mode)')
    edit("bin/sh_env.rs", "not ported (mode_single_20, mode_multi_abyss)",
         "not ported (mode_single_20, mode_multi_hard, mode_multi_abyss)")

    dest.mkdir(exist_ok=True)
    marker.write_text(REV, encoding="ascii")
    for path in engine.iterdir():
        if path.name in ("Cargo.toml", "Cargo.lock") or path.suffix == ".json":
            shutil.copyfile(path, dest / path.name)
    shutil.copytree(engine / "src", dest / "src", dirs_exist_ok=True)
    for name, text in patches.items():
        (dest / "src" / name).write_text(text, encoding="utf8")
    for name in ["guards.rs", "guard_tests.rs", "coop_modes.rs", "coop_tests.rs"]:
        shutil.copyfile(HERE / name, dest / "src" / name)
    for name in ["wisdel.rs", "coop_skills.rs"]:
        shutil.copyfile(HERE / name, dest / "src/sim/content/kits" / name)
    roster(engine, dest, host)
    return dest


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, default=ROOT / "runtime")
    parser.add_argument("--host", type=Path, default=ROOT / "runtime/Stronghold-Protocol-0.4.2")
    args = parser.parse_args()
    print(install(args.runtime.resolve(), args.host.resolve()))
