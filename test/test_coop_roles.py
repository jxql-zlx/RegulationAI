import unittest
from unittest.mock import patch

from training.envs import ACTION_COUNT, OBS_SIZE, CoopEnv, coop_reward, terminal_reward


class CoopRoleTests(unittest.TestCase):
    @patch("training.envs.Bridge")
    def test_team_info_is_separate_from_existing_observation(self, bridge):
        env = CoopEnv(encore_coop=True)
        team = {"round": 11, "outlook": {"mode": "defend"}, "allies": [{"seat": i} for i in [1, 2, 3]]}
        bridge.return_value.request.return_value = {
            "done": False, "seat": 0, "observation": [0] * OBS_SIZE, "mask": [1] * ACTION_COUNT, "team": team,
        }
        env.reset(seed=618771)
        self.assertEqual(env.infos["seat_0"]["team"], team)
        self.assertTrue(env.observation_space("seat_0").contains(env.observe("seat_0")))
        self.assertEqual(env.infos["seat_1"], {})

    def test_cover_credit_is_individual_and_does_not_replace_team_reward(self):
        result = {"roundsPassed": 13, "victory": True, "cover": {
            "seat_1": {"points": 4}, "seat_2": {"points": 2}}}
        base = terminal_reward(result)
        self.assertEqual(coop_reward(result, "seat_0"), base)
        self.assertAlmostEqual(coop_reward(result, "seat_1"), base + 0.04)
        self.assertAlmostEqual(coop_reward(result, "seat_2"), base + 0.02)

    @patch("training.envs.Bridge")
    def test_four_seats_have_three_local_agents_without_running_a_game(self, bridge):
        env = CoopEnv(encore_coop=True)
        self.assertEqual([s["profile"] for s in env.seats], [
            "dur-nar-courtyard", "stalwart-victoria", "quintus-egir", "encore"])
        self.assertEqual(env.possible_agents, ["seat_0", "seat_1", "seat_2"])
        self.assertEqual(len(CoopEnv().seats), 3)
        bridge.return_value.request.assert_not_called()
