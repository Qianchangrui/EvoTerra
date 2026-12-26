"""Same RGB-D pilot, ignoring intermediate gate language for a matched baseline."""
from agent import Agent as VisualAgent


class Agent(VisualAgent):
    def __init__(self):
        super().__init__(follow_gate=False)
