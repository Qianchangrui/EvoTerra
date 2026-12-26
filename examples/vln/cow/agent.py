"""EvoTerra adaptation of CoW's CLIP-Patch localizer for sign search.

Only on_instruction receives the text. The rover has RGB-D and measured
motion. Search, obstacle steering and braking are local rover controls.
"""
import math
import re

from vision import Grounder, estimate_station, painted_circle, np

SENSORS = ["rgb", "depth_mm"]


def wrap(a):
    return math.atan2(math.sin(a), math.cos(a))


def signed_limit(x, limit):
    return max(-limit, min(limit, float(x)))


def commands(text):
    """A small bilingual object lexicon, not a general instruction parser."""
    text = text.lower().replace("蓝", " blue ").replace("绿", " green ").replace("橙", " orange ")
    colors = re.findall(r"\b(blue|green|orange)\b", text)
    return [c for i, c in enumerate(colors) if not i or c != colors[i-1]]


def obstacles(image, depth, f, limit):
    """Convert visible RGB-D surfaces to a local horizontal obstacle slice."""
    h, w = depth.shape
    y, x = np.mgrid[0:h:2, 0:w:2]
    z = depth[::2, ::2]
    left = (w/2 - x - .5) * z / f
    up = (h/2 - y - .5) * z / f
    tilt = math.atan(.19)
    height = 1.82 + up*math.cos(tilt) - z*math.sin(tilt)
    forward = .66 + z*math.cos(tilt) + up*math.sin(tilt)
    # On a hillside, ground pixels rise above a fixed height cutoff. A wall
    # changes depth much less along the vertical image axis than a ramp does.
    vertical = np.abs(np.gradient(z, axis=0)) * f < 1.55 * z
    keep = vertical & (z > .1) & (height > .56) & (height < 2.2) & (forward < limit)
    # Single distant grass tips and weather particles can masquerade as
    # walls. Require support for isolated green/yellow pixels even nearby.
    # Keep close neutral returns that can be the crest of a low rock.
    cells = np.pad(keep, 1)
    nearby = np.lib.stride_tricks.sliding_window_view(cells, (3, 3)).sum((2, 3))
    red, green, blue = image[::2, ::2].astype(np.float32).transpose(2, 0, 1)
    vegetation = (green > blue * 1.34) & (green > red * .87) & (height < 1.15)
    keep &= ((forward <= 4.) & ~vegetation) | (nearby >= 4) | (forward < 2.15)
    return left[keep], forward[keep]


class Agent:
    def __init__(self):
        self.vision = Grounder()
        self.reset()

    def reset(self):
        self.goals = []
        self.vision.reset()
        self.normal = self.aim = None
        self.remaining = None
        self.ring_age = 100
        self.speed = 0.
        self.side = self.back = self.lost = self.detour = 0
        self.bypass = 0.
        self.tangent = 0.
        self.sweep = 0.
        self.prev = 0.
        self.debug = {}

    def on_instruction(self, text):
        self.goals = commands(text)

    def move(self, mode, speed, turn):
        self.debug["mode"] = mode
        return {"speed": float(speed), "turn": signed_limit(turn, 1.4)}

    def act(self, obs):
        if not self.goals:
            self.debug = {"mode": "unsupported"}
            return "STOP"
        h, w = obs["height"], obs["width"]
        f = .5*w / math.tan(math.radians(obs["hfov_deg"]) / 2)
        img = np.frombuffer(obs["rgb"], dtype=np.uint8).reshape(h, w, 3)
        depth = np.asarray(obs["depth_mm"], dtype=np.float32).reshape(h, w) * .001
        yaw = obs["heading"]
        self.bypass = max(0., self.bypass-max(0.,obs["speed"])*obs["dt"])
        self.sweep += abs(wrap(yaw-self.prev))
        # Remember only what the vehicle has actually seen. Integrating
        # measured motion keeps the sign bearing usable through an occlusion.
        if self.aim is not None and self.remaining is not None:
            travel = (self.speed + obs["speed"])*.5*obs["dt"]
            middle = self.prev + .5*wrap(yaw-self.prev)
            rx = self.remaining*math.sin(self.aim) - travel*math.sin(middle)
            rz = self.remaining*math.cos(self.aim) - travel*math.cos(middle)
            self.aim, self.remaining = math.atan2(rx,rz), math.hypot(rx,rz)
        self.speed = obs["speed"]
        self.prev = yaw
        found = self.vision.localize(img, depth, self.goals[0], obs["step"])
        self.debug = dict(self.vision.match)
        self.ring_age += 1
        distance = None
        if found is not None:
            x, y = found
            bearing = math.atan((w/2 - np.median(x) - .5)/f)
            if self.normal is None:
                self.normal = wrap(yaw + bearing)
            dx, dz, bearing = estimate_station(x, y, depth, f, wrap(self.normal-yaw))
            circle = painted_circle(img, depth, f, self.vision.tracked)
            if circle is not None:
                dx,dz = circle
                self.ring_age = 0
                self.bypass = 0.
            elif self.ring_age < 5 and self.remaining is not None:
                dx = self.remaining*math.sin(self.aim-yaw)
                dz = self.remaining*math.cos(self.aim-yaw)
            self.aim = wrap(yaw + math.atan2(dx, dz))
            distance = math.hypot(dx, dz)
            self.remaining = distance
            self.lost = 0
            self.debug.update(board_xy=[float(np.median(x)), float(np.median(y))],
                              board_m=float(np.median(depth[y, x])), circle_m=distance,
                              ring_visible=circle is not None)
        else:
            self.lost += 1
            if self.ring_age < 5:
                distance = self.remaining
            elif self.remaining is not None and self.remaining < 2.0:
                self.aim = self.normal = self.remaining = None
                self.sweep = 0.
        if distance is not None and distance < (1.18 if self.ring_age < 5 else .86):
            self.goals.pop(0)
            self.vision.reset()
            self.aim = self.normal = self.remaining = None
            self.ring_age = 100
            self.bypass = self.sweep = 0.
            self.debug["mode"] = "waypoint" if self.goals else "brake"
            return "WAIT" if self.goals else "STOP"

        if obs["collision"] and not self.back:
            self.back = 4
            self.side = self.side or 1
            self.detour = 8
            self.tangent = wrap(yaw + .98*self.side)
            self.bypass = 4.0
        if self.back:
            self.back -= 1
            return self.move("recover", -1.22, .18*self.side)

        if self.aim is None or self.lost > 80:
            # If a full look-around was unsuccessful, move into free space
            # before scanning again. Never receive a bearing from the referee.
            if self.sweep < 2*math.pi:
                return self.move("scan", 0., .87)
            if self.sweep > 2*math.pi + 1.2 or self.lost % 30 == 0:
                self.sweep = 0.
            self.aim = self.normal = self.remaining = None
            err = 0.
        else:
            err = wrap(self.aim-yaw)
        # Commit to a clear tangent until the rear wheels have passed the
        # hazard. Re-aiming as soon as a rock leaves the camera cuts corners.
        if self.bypass:
            err = wrap(self.tangent-yaw)
        if abs(err) > .56:
            return self.move("face", 0., 1.65*err)

        limit = 6.0 if distance is None else min(6.0, distance + .25)
        x, z = obstacles(img, depth, f, limit)
        if x.size and limit > 1.35:
            # Check a fan of headings against a chassis-sized swept corridor.
            choices = np.linspace(-1.12, 1.12, 33)
            c, s = np.cos(choices)[:, None], np.sin(choices)[:, None]
            along, across = z*c + x*s, x*c - z*s
            blocked = (along > .3) & (np.abs(across) < 2.05)
            clearance = np.where(blocked, along, 8.).min(1)
            free = clearance >= limit
            if not free[int(np.argmin(np.abs(choices-err)))]:
                cost = np.abs(choices-err) + np.maximum(0., limit-clearance)*1.7
                if self.detour:
                    cost += (self.side * choices < 0) * 1.0
                k = int(np.argmin(cost))
                steer = float(choices[k])
                if not self.detour:
                    self.side = 1 if steer >= 0 else -1
                if not self.bypass:
                    self.tangent = wrap(yaw + steer + .13*self.side)
                    self.bypass = min(7.5, float(z.min()) + 1.55)
                self.detour = 5
                if clearance[k] < 1.75:
                    return self.move("avoid", -.35, self.side*.87)
                return self.move("avoid", .25 if abs(steer) > .32 else 1.32, 2.2*steer)
        if self.detour:
            self.detour -= 1
        speed = 1.32 if distance is None else min(2.1, max(.48, .73*distance))
        if abs(err) > .39:
            speed = .45
        mode = "bypass" if self.bypass else ("approach" if found is not None else "memory" if self.aim is not None else "explore")
        return self.move(mode, speed, 1.8*err)
