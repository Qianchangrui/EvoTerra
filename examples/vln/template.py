"""Copy to algorithms/vln/my_model/agent.py. Replace act with your model's inference."""
from pathlib import Path


class Agent:
    def __init__(self):
        self.model_dir = Path(__file__).resolve().parent
        # Load your architecture and trusted checkpoint from self.model_dir here.
        self.reset()

    def reset(self):
        # Called before each instruction. Clear recurrent state here.
        self.actions = []

    def act(self, obs):
        instruction = obs["instruction"]
        w, h = obs["width"], obs["height"]
        rgb = obs["rgb"]              # bytes, shape (h, w, 3), RGB
        depth = obs["depth_mm"]       # unsigned 16-bit, shape (h, w)
        # With NumPy use np.frombuffer(rgb, np.uint8).reshape(h, w, 3).
        # This runnable smoke controller only checks the front depth. It ignores language.
        assert instruction and len(rgb) == h * w * 3
        front = depth[(h//2)*w + w//2]
        action = "STOP" if 0 < front < 3250 else "MOVE_FORWARD"
        self.actions.append(action)
        return action
