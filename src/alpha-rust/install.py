"""Build a separate local source tree for the RegulationAI commander extension."""
from argparse import ArgumentParser
from pathlib import Path
import json
import os
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REV = "832e8b46e581e0ad26911746934d6c0d6ba3df75"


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
    selected = dest / "guards-diy.json"
    encoded = json.dumps(table, ensure_ascii=False)
    sim = dest / "guards-sim.json"
    if not selected.exists() or selected.read_text(encoding="utf8") != encoded or not sim.exists():
        selected.write_text(encoded, encoding="utf8")
        version = "act3autochess@V3_1_1"
        subprocess.run(["node", "tools/gen_simdata.mjs", str(sim), "--version", version,
                        "--diy", str(selected), "--potential", "1", "--mode", "mode_multi_abyss"],
                       cwd=engine, check=True, env={**os.environ, "SP_REPO": str(host), "ECON_VERSION": version},
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    defs = json.loads(sim.read_text(encoding="utf8"))["diy"]
    for operator, skill in picks.values():
        if not any(f"|diy|{operator}|{skill}|" in key for key in defs):
            raise ValueError(f"Missing combat data for {operator}")


def install(runtime, host):
    base = runtime / ("alpha-ark-v0.3.0-" + REV[:8])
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

    edit("lib.rs", "pub mod livefix;", "pub mod livefix;\npub mod guards;")
    edit("sim/content/kits/mod.rs", "pub mod morphs;", "pub mod morphs;\npub mod wisdel;")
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
    edit("coop.rs", "fn band_draft(c: &mut Coop) -> Vec<Value> {",
         """fn band_draft(c: &mut Coop) -> Vec<Value> {
    draft_selected(c, crate::guards::enabled())
}
pub(crate) fn draft_selected(c: &mut Coop, guards: bool) -> Vec<Value> {""")
    edit("coop.rs", "filter(|b| PORTED_BANDS.contains(&b.as_str())).collect();",
         """filter(|b| {
        if guards || coop_bands().is_some() { PORTED_BANDS.contains(&b.as_str()) }
        else { crate::guards::ORIGINAL.contains(&b.as_str()) }
    }).collect();
    let requested = guards.then(|| crate::guards::requests(c.take(0), &offered));""")
    edit("coop.rs", "let want = coop_bands().as_ref().and_then(|v| v.get(i).cloned());",
         """let want = match &requested {
            Some(names) => Some(names[i].clone()),
            None => coop_bands().as_ref().and_then(|v| v.get(i).cloned()),
        };""")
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
    // Apply local defaults before any threads or game data are initialized.
    if stronghold_rs::guards::enabled() && std::env::var("ECON_MODE").as_deref() == Ok("mode_multi_abyss") {
        for (key, val) in [
            ("ECON_VERSION", "act3autochess@V3_1_1"),
            ("ECON_DIY", "1"),
            ("ECON_DIY_POOL", "regulation-guards.json"),
            ("ECON_POTENTIAL", "1"),
            ("SH_DIY", concat!(env!("CARGO_MANIFEST_DIR"), "/guards-diy.json")),
            ("SH_SIMDATA", concat!(env!("CARGO_MANIFEST_DIR"), "/guards-sim.json")),
            ("SH_TABLES", concat!(env!("CARGO_MANIFEST_DIR"), "/tables_v3_1_1.json")),
        ] {
            if std::env::var_os(key).is_none() { std::env::set_var(key, val); }
        }
    }""")

    dest.mkdir(exist_ok=True)
    marker.write_text(REV, encoding="ascii")
    for path in engine.iterdir():
        if path.name in ("Cargo.toml", "Cargo.lock") or path.suffix == ".json":
            shutil.copyfile(path, dest / path.name)
    shutil.copytree(engine / "src", dest / "src", dirs_exist_ok=True)
    for name, text in patches.items():
        (dest / "src" / name).write_text(text, encoding="utf8")
    for name in ["guards.rs", "guard_tests.rs"]:
        shutil.copyfile(HERE / name, dest / "src" / name)
    shutil.copyfile(HERE / "wisdel.rs", dest / "src/sim/content/kits/wisdel.rs")
    roster(engine, dest, host)
    return dest


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, default=ROOT / "runtime")
    parser.add_argument("--host", type=Path, default=ROOT / "runtime/Stronghold-Protocol-0.4.2")
    args = parser.parse_args()
    print(install(args.runtime.resolve(), args.host.resolve()))
