"""Drop-in VLN Drive example using only Python's standard library.

Copy as algorithms/vln/my_rover.py. Keep on_instruction and act when
replacing the local heuristic with your model. Delete unneeded inputs
from SENSORS and remove the corresponding reads from act.
"""
import math
import re

SENSORS = ["rgb", "depth_mm", "lidar"]
COLORS = {"blue": (35, 123, 249), "green": (39, 216, 99), "orange": (255, 103, 25)}


def station(obs, color):
    """Find a station panel in the upper portion of the image."""
    rgb, depth = obs["rgb"], obs["depth_mm"]
    w, h = obs["width"], obs["height"]
    red, green, blue = COLORS[color]
    samples = []
    column = 0.0
    for k in range(int(h * 0.64) * w):
        if not depth[k]:
            continue
        i = k * 3
        diff = abs(rgb[i] - red) + abs(rgb[i + 1] - green) + abs(rgb[i + 2] - blue)
        if diff <= 61:
            samples.append(depth[k])
            column += k % w + 0.5
    if len(samples) < 6:
        return None
    samples.sort()
    dx = 1 - 2 * column / len(samples) / w
    error = math.atan(dx * math.tan(math.radians(obs["hfov_deg"]) / 2))
    distance = 0.001 * samples[len(samples) // 2] / math.cos(error)
    return error, distance


class Agent:
    def __init__(self):
        # Load weights and preprocessing here, once per process.
        self.reset()

    def reset(self):
        self.prompt = ""
        self.goals = []
        self.retreat = 0
        self.turn = 1

    def on_instruction(self, text):
        # A single callback at the start. A learned policy can cache tokens here.
        self.prompt = text
        tokens = text.lower().replace("蓝色", "blue").replace("橙色", "orange").replace("绿色", "green")
        self.goals = re.findall("blue|orange|green", tokens)

    def act(self, obs):
        # Replace the implementation below with your own model inference.
        if not self.goals:
            return "STOP"
        target = station(obs, self.goals[0])
        beams = list(zip(obs["lidar_angles"], obs["lidar"]))
        front = min((r for a, r in beams if abs(a) < 0.29), default=obs["lidar_max_m"])
        if obs["collision"]:
            self.retreat = 2
        if self.retreat:
            self.retreat -= 1
            return {"speed": -1.1, "turn": 0.65 * self.turn}
        if target:
            error, distance = target
            if distance < 2.35 and abs(error) < 0.55:
                self.goals.pop(0)
                return "WAIT" if self.goals else "STOP"
        if front < 2.15:
            left = sum(r for a, r in beams if 0.3 < a < 1.35)
            right = sum(r for a, r in beams if -1.35 < a < -0.3)
            self.turn = 1 if left >= right else -1
            return {"speed": 0.0, "turn": 1.15 * self.turn}
        if target is None:
            return {"speed": 0.1, "turn": 0.85 * self.turn}
        error, distance = target
        speed = 0.3 if abs(error) > 0.5 else min(2.05, max(0.62, 0.72 * (distance - 1.6)))
        return {"speed": speed, "turn": max(-1.45, min(1.45, 1.85 * error))}
