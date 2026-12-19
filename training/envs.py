"""Local Gymnasium and PettingZoo adapters for the same simulator process."""

from pathlib import Path
import os
import json
import subprocess

import gymnasium as gym
from gymnasium import spaces
import numpy as np
from pettingzoo import AECEnv

ROOT = Path(__file__).resolve().parents[1]
ACTION_COUNT = 96
OBS_SIZE = 12 + 4 * ACTION_COUNT
COOP_ROUTES = ("dur-nar-courtyard", "stalwart-victoria", "raid-kazimierz")
ROUTES = ("encore", "morph-trio", *COOP_ROUTES)


class MatchError(RuntimeError):
    pass


class Bridge:
    def __init__(self, host="", version=""):
        env = os.environ.copy()
        for key in ("NODE_OPTIONS", "NODE_PATH", "REGULATION_AI_TRACE", "REGULATION_DACHOU_OPENINGS",
                    "REGULATION_AI_PROFILE", "REGULATION_DACHOU_MODEL", "REGULATION_USE_EXTERNAL",
                    "REGULATION_ARCHIVED_MECH"):
            env.pop(key, None)
        for key in list(env):
            if key.startswith("SP_"):
                env.pop(key)
        self.process = subprocess.Popen(
            ["node", str(ROOT / "training" / "bridge.mjs"), host, version],
            cwd=ROOT, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

    def request(self, op, **payload):
        child = self.process
        child.stdin.write(json.dumps({"op": op, **payload}) + "\n")
        child.stdin.flush()
        line = child.stdout.readline()
        if not line:
            raise RuntimeError("本地模拟器提前退出")
        state = json.loads(line)
        if "error" in state:
            raise MatchError(state["error"])
        return state

    def close(self):
        if self.process.stdin.closed:
            return
        self.process.stdin.close()
        try:
            self.process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        finally:
            self.process.stdout.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def seats_for(routes, models):
    if not models:
        return [{"profile": route} for route in routes]
    seats = []
    for route in routes:
        profile = route + "-lane"
        path = Path(models).resolve() / profile / "model.json"
        if not path.is_file():
            raise FileNotFoundError(path)
        seats.append({"profile": profile, "model": str(path)})
    return seats


def episode_seed(random, seed):
    if seed is not None:
        return int(seed)
    candidate = int(random.integers(1, 0x7fffffff))
    while 200000 <= candidate <= 200019:
        candidate = int(random.integers(1, 0x7fffffff))
    return candidate


def observation(state):
    return (np.asarray(state["observation"], dtype=np.float32) if not state["done"]
            else np.zeros(OBS_SIZE, dtype=np.float32))


def terminal_reward(state):
    return float(state["roundsPassed"] / 20 + (1 if state["victory"] else -1))


class SoloEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, host="", version="", route="encore", models=None, level=1):
        self.seats = seats_for([route], models)
        self.bridge = Bridge(host, version)
        self.level = level
        self.observation_space = spaces.Box(0, 1, (OBS_SIZE,), dtype=np.float32)
        self.action_space = spaces.Discrete(ACTION_COUNT)
        self.state = None

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        self.state = self.bridge.request("reset", seed=episode_seed(self.np_random, seed),
                                         level=self.level, seats=self.seats)
        return observation(self.state), {}

    def action_masks(self):
        return np.asarray(self.state["mask"], dtype=bool)

    def step(self, action):
        self.state = self.bridge.request("step", index=int(action))
        done = self.state["done"]
        return observation(self.state), terminal_reward(self.state) if done else 0.0, done, False, (
            dict(self.state) if done else {})

    def close(self):
        self.bridge.close()


def coop_reward(state, agent):
    # At most 0.52 for 13 perfect carry saves. The team result stays primary.
    points = state.get("cover", {}).get(agent, {}).get("points", 0)
    return terminal_reward(state) + 0.01 * points


class CoopEnv(AECEnv):
    metadata = {"name": "regulation_coop_v1", "render_modes": [], "is_parallelizable": False}

    def __init__(self, host="", version="", models=None, difficulty="FUNNY", encore_coop=False):
        super().__init__()
        if encore_coop:
            self.seats = seats_for(COOP_ROUTES[:2], models) + [
                {"profile": "quintus-egir"}, {"profile": "encore"}
            ]
        else:
            self.seats = seats_for(COOP_ROUTES, models)
        self.bridge = Bridge(host, version)
        self.difficulty = difficulty
        self.possible_agents = [f"seat_{index}" for index in range(3 if encore_coop else len(self.seats))]
        self.agents = []
        self.observations = {}
        self.np_random = np.random.default_rng()
        self._observation_space = spaces.Dict({
            "observations": spaces.Box(0, 1, (OBS_SIZE,), dtype=np.float32),
            "action_mask": spaces.Box(0, 1, (ACTION_COUNT,), dtype=np.int8),
        })
        self._action_space = spaces.Discrete(ACTION_COUNT)

    def observation_space(self, agent):
        return self._observation_space

    def action_space(self, agent):
        return self._action_space

    def observe(self, agent):
        return self.observations[agent]

    def _publish(self, state):
        self.agent_selection = self.possible_agents[state["seat"]]
        if "team" in state:
            self.infos[self.agent_selection] = {"team": state["team"]}
        self.observations[self.agent_selection] = {
            "observations": observation(state), "action_mask": np.asarray(state["mask"], dtype=np.int8),
        }

    def reset(self, seed=None, options=None):
        if seed is not None:
            self.np_random = np.random.default_rng(seed)
        state = self.bridge.request("reset", seed=episode_seed(self.np_random, seed),
                                    seats=self.seats, difficulty=self.difficulty)
        self.agents = self.possible_agents[:]
        self.rewards = dict.fromkeys(self.agents, 0.0)
        self._cumulative_rewards = dict.fromkeys(self.agents, 0.0)
        self.terminations = dict.fromkeys(self.agents, False)
        self.truncations = dict.fromkeys(self.agents, False)
        self.infos = {agent: {} for agent in self.agents}
        self.observations = {
            agent: {"observations": np.zeros(OBS_SIZE, dtype=np.float32),
                    "action_mask": np.zeros(ACTION_COUNT, dtype=np.int8)}
            for agent in self.agents
        }
        self._skip_agent_selection = None
        self._publish(state)

    def step(self, action):
        actor = self.agent_selection
        if self.terminations[actor] or self.truncations[actor]:
            self._was_dead_step(action)
            return
        self._cumulative_rewards[actor] = 0.0
        self._clear_rewards()
        state = self.bridge.request("step", index=int(action))
        if state["done"]:
            for agent in self.agents:
                self.terminations[agent] = True
                self.rewards[agent] = coop_reward(state, agent)
                self.infos[agent] = dict(state)
            self._deads_step_first()
        else:
            self._publish(state)
        self._accumulate_rewards()

    def close(self):
        self.bridge.close()
