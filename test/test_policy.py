"""Run with python -m unittest discover -s test -p test_policy.py in the training environment."""
from pathlib import Path
import tempfile
import unittest

import numpy as np
import torch

from training.envs import ACTION_COUNT, ROOT, Bridge
from training.experts import BLOCKS, seeds
from training.policy import Controller, GLOBAL, PrepNet, SCHEMA, WIDTH, export, load, masked, save, unpack


def observation():
    row = [0.] * WIDTH
    row[1] = 1.
    other = [0.] * WIDTH
    other[0], other[5] = 2, 1
    return dict(schema=SCHEMA, mask=[1, 1] + [0] * 94, observation=[0.] * GLOBAL + row + other)


class PrepTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(1)

    def test_shape_mask_and_permutation(self):
        obs, mask = unpack(observation())
        net = PrepNet().eval()
        self.assertEqual(net.count, 372658)
        x = torch.tensor(obs)[None]
        logits, v = net(x)
        self.assertEqual(tuple(v.shape), (1, 1))
        self.assertEqual(tuple(logits.shape), (1, ACTION_COUNT))
        logits[0, -1] = 1000.
        p = masked(logits[0], torch.tensor(mask)).softmax(-1)
        self.assertAlmostEqual(float(p.detach().sum()), 1., places=6)
        self.assertEqual(int(p[2:].count_nonzero()), 0)
        x[:, GLOBAL:GLOBAL + 2 * WIDTH] = x[:, GLOBAL:GLOBAL + 2 * WIDTH].view(1, 2, WIDTH).flip(1).flatten(1)
        swapped, swapped_v = net(x)
        torch.testing.assert_close(swapped_v, v)
        torch.testing.assert_close(swapped[:, :2], logits[:, :2].flip(1))

    @torch.inference_mode()
    def test_small_transfer_and_padding(self):
        tiny, small = PrepNet().eval(), PrepNet("small").eval()
        self.assertEqual(small.count, 1023314)
        small.initialize_from(tiny)
        x = torch.tensor(unpack(observation())[0])
        batch = torch.stack([x, torch.zeros_like(x)])
        old, v = tiny(batch)
        new, new_v = small(batch)
        self.assertTrue(torch.isfinite(new).all())
        torch.testing.assert_close(new_v, v)
        torch.testing.assert_close(new[0, :2], old[0, :2])
        with self.assertRaises(ValueError):
            tiny.initialize_from(small)

    def test_export_immutable_and_detect_corruption(self):
        with tempfile.TemporaryDirectory() as folder:
            source, target = (Path(folder) / name for name in ("train.pt", "deploy.pt"))
            net = PrepNet()
            save(source, net, torch.optim.AdamW(net.parameters()), config={"method": "bc"}, epoch=1)
            self.assertGreater(export(source, target), 0)
            ctrl = Controller(target)
            self.assertIsNone(ctrl.error)
            self.assertNotIn("optimizer", load(target)[1])
            self.assertEqual(ctrl.decide(observation()), Controller(source).decide(observation()))
            with self.assertRaises(FileExistsError):
                export(source, target)
            raw = bytearray(target.read_bytes())
            raw[len(raw) // 2] ^= 1
            target.write_bytes(raw)
            self.assertIsNotNone(Controller(target).error)

    def test_invalid_mask_and_nan_delegate(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "model.pt"
            path.write_bytes(b"invalid")
            bad = Controller(path)
            self.assertIsNone(bad.decide(observation())[0])
            self.assertIn("checkpoint", bad.error)
            net = PrepNet()
            opt = torch.optim.AdamW(net.parameters())
            save(path, net, opt, epoch=2)
            loaded, state = load(path)
            self.assertEqual(state["metadata"]["epoch"], 2)
            torch.testing.assert_close(loaded.state_dict(), net.state_dict())
            ctrl = Controller(path)
            self.assertIn(ctrl.decide(observation())[0], [0, 1])
            empty = dict(observation(), mask=[0] * ACTION_COUNT)
            self.assertIsNone(ctrl.decide(empty)[0])
            with torch.no_grad():
                ctrl.net.actor[-1].bias.fill_(float("nan"))
            index, reason = ctrl.decide(observation())
            self.assertIsNone(index)
            self.assertIn("Non-finite", reason)
            with self.assertRaises(FloatingPointError):
                save(path, ctrl.net, opt)
            self.assertIsNone(Controller(path).error)

    def test_separate_whole_games(self):
        seen = set(range(200000, 200020))
        for block in BLOCKS:
            batch = seeds(block, 10000)
            self.assertTrue(seen.isdisjoint(batch))
            seen.update(batch)
        with self.assertRaises(ValueError):
            seeds("train", 2, offset=9999)
        with self.assertRaises(ValueError):
            seeds("test", 2, offset=-1)

    def test_summary_counts_absent_layers_as_zero(self):
        from training.evaluate_policy import stats
        game = dict(victory=True, roundsPassed=14, lp=9, spent=10, funds=0,
                    decisions=1, actions={1: 1}, inference_ms=1., seconds=5.)
        stats_pair = stats([dict(game, layers={"preciShip": 16}, errors=[]),
                            dict(game, layers={}, errors=["error", "error"])])
        self.assertEqual(stats_pair["mean_layers"]["preciShip"], 8)
        self.assertEqual(stats_pair["games_with_errors"], 1)
        self.assertEqual(stats_pair["errors"], 2)

    def test_rewards(self):
        from training.reinforce import rewards
        start = dict(round=1, lp=20)
        middle = dict(round=2, lp=18, done=False)
        end = dict(roundsPassed=1, victory=False, lp=0, done=True)
        self.assertEqual(sum(rewards(start, middle, False, False).values()), 0)
        self.assertEqual(rewards(start, middle, False, True)["progress"], .03)
        self.assertLess(sum(rewards(middle, middle, True, True).values()), 0)
        self.assertLessEqual(sum(rewards(middle, end, False, True).values()), -1)

    def test_new_shaping_is_bounded_and_old_runs_keep_original_scale(self):
        from training.reinforce import rewards
        before = dict(round=7, lp=25, targetLayers=10)
        after = dict(round=8, lp=21, done=False, targetLayers=49)
        parts = rewards(before, after, False, True)
        self.assertEqual(parts["loss"], -.01)
        self.assertAlmostEqual(parts["layers"], .0195)
        self.assertEqual(rewards(after, after, False, True)["layers"], 0.)
        self.assertAlmostEqual(rewards(after, dict(after, targetLayers=9000), False, True)["layers"], .2755)
        self.assertEqual(rewards(before, after, False, False), {"terminal": 0.})
        old = rewards(before, after, False, True, version=1)
        self.assertEqual(old["loss"], -.02)
        self.assertNotIn("layers", old)

    @unittest.skipUnless((ROOT / "runtime/Stronghold-Protocol-0.4.2/package.json").exists(), "run setup first")
    def test_simulator_observation_and_handoff(self):
        with Bridge() as engine:
            config = dict(seats=[{"profile": "encore"}], seed=261000, level=1)
            legacy = engine.request("reset", **config)
            self.assertEqual(len(legacy["observation"]), 396)
            state = engine.request("reset", **config, neural="play")
            obs, mask = unpack(state)
            self.assertEqual(int(mask.sum()), sum(legacy["mask"]))
            self.assertTrue(np.isfinite(obs).all())
            after = engine.request("handoff")
            self.assertGreater(after["round"], state["round"])
            self.assertNotIn("targetLayers", state)
            scored = engine.request("reset", **config, neural="play", scoreLayers=True)
            self.assertEqual(scored["observation"], state["observation"])
            while not scored["done"]:
                previous = scored["targetLayers"]
                scored = engine.request("handoff")
                self.assertGreaterEqual(scored["targetLayers"], previous)
            self.assertGreater(scored["targetLayers"], 0)


if __name__ == "__main__":
    unittest.main()
