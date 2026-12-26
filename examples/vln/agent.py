"""A small RGB-D example for EvoTerra. Copy this single file to algorithms/vln/.

A and B share vision, obstacle memory and control. The example honors a named gate.
The direct baseline only uses the destination. Neither sees world coordinates.
"""
import heapq
import math
import re


PALETTE = {
    "blue": (35, 123, 249),
    "orange": (255, 103, 25),
    "green": (39, 216, 99),
    "purple": (186, 66, 235),
    "yellow": (255, 220, 21),
}
GRID = 0.5


def wrap(x):
    return math.atan2(math.sin(x), math.cos(x))


def cell(p):
    return round(p[0] / GRID), round(p[1] / GRID)


def project(x, y, heading, left, ahead):
    c, s = math.cos(heading), math.sin(heading)
    return x + c * left + s * ahead, y - s * left + c * ahead


def marker(obs, color, focal):
    """Estimate a colored panel center and its normal from RGB and aligned depth."""
    rgb, depth, w, h = obs["rgb"], obs["depth_mm"], obs["width"], obs["height"]
    r, g, b = PALETTE[color]
    peak = max(r, g, b)
    target = (r / peak, g / peak, b / peak)
    columns = {}
    for v in range(0, h * 3 // 4):
        for i in range(v * w, (v + 1) * w):
            a, c, d = rgb[3*i], rgb[3*i+1], rgb[3*i+2]
            if max(a,c,d) - min(a,c,d) < 65:
                continue
            scale = max(a,c,d)
            if (abs(a/scale - target[0]) < .046 and abs(c/scale - target[1]) < .046
                    and abs(d/scale - target[2]) < .046 and depth[i]):
                columns.setdefault(i % w, depth[i] / 1000)
    if len(columns) < 3:
        return None
    first, last = min(columns), max(columns)
    def point(u):
        return ((w-1)/2-u)*columns[u]/focal, columns[u]
    a, b = point(first), point(last)
    # Normal facing towards the wall, in a frame whose first axis points left.
    theta = math.atan2(b[1]-a[1], a[0]-b[0])
    return ((a[0]+b[0])/2, (a[1]+b[1])/2, theta, first == 0 or last == w-1)


def route(start, target, blocked):
    """Short local search in the observed obstacle memory. Unseen cells are provisional."""
    a, dest = cell(start), cell(target)
    todo = [(0, 0, a)]
    cost, prev = {a: 0}, {}
    best, closest = a, math.dist(a,dest)
    while todo and len(cost) < 2300:
        _, travelled, p = heapq.heappop(todo)
        if travelled != cost[p]:
            continue
        left = math.dist(p,dest)
        if left < closest:
            best, closest = p, left
        if not left:
            break
        for dx,dy in [(1,0),(-1,0),(0,1),(0,-1),(1,1),(-1,-1),(1,-1),(-1,1)]:
            nxt = p[0]+dx, p[1]+dy
            if nxt in blocked:
                continue
            if dx and dy and ((p[0],nxt[1]) in blocked or (nxt[0],p[1]) in blocked):
                continue
            total = travelled + (1.4142 if dx and dy else 1)
            if total < cost.get(nxt, math.inf):
                prev[nxt], cost[nxt] = p, total
                heapq.heappush(todo, (total + math.dist(nxt,dest), total, nxt))
    result = []
    while best != a:
        result.append((best[0]*GRID, best[1]*GRID))
        best = prev[best]
    return result[::-1]


class Agent:
    def __init__(self, follow_gate=True):
        self.follow_gate = follow_gate
        self.reset()

    def reset(self):
        self.x = self.y = self.heading = self.speed = 0.
        self.memory, self.blocked = set(), set()
        self.gate = self.goal = None
        self.passed = False

    def act(self, obs):
        colors = [s for s in re.findall(r"[a-z]+", obs["instruction"].lower()) if s in PALETTE]
        gate = colors[0] if len(colors) > 1 and self.follow_gate else None
        heading, speed, dt = obs["heading"], obs["speed"], obs["dt"]
        rotation = wrap(heading - self.heading)
        self.x, self.y = project(self.x, self.y, self.heading + rotation/2, 0, dt*(speed+self.speed)/2)
        self.heading, self.speed = heading, speed
        w, h = obs["width"], obs["height"]
        focal = w / (2*math.tan(math.radians(obs["hfov_deg"])/2))
        # Project the center strip and samples above the floor. No privileged obstacle list.
        for v in (h//2, h//2+8, h//2+18):
            for u in range(0,w,2):
                z = obs["depth_mm"][v*w+u] / 1000
                if z <= 0 or z*(v+.5-h/2)/focal > 1.22:
                    continue
                left = ((w-1)/2-u)*z/focal
                key = cell(project(self.x, self.y, heading, left, z))
                if key in self.memory:
                    continue
                self.memory.add(key)
                for dx in range(-3,4):
                    for dy in range(-3,4):
                        if dx*dx+dy*dy <= 10:
                            self.blocked.add((key[0]+dx,key[1]+dy))

        for name in ([gate] if gate and not self.passed else []) + [colors[-1]]:
            seen = marker(obs, name, focal)
            if not seen:
                continue
            left, ahead, normal, clipped = seen
            x, y = project(self.x,self.y,heading,left,ahead)
            normal += heading
            if name == gate:
                if not clipped or self.gate is None:
                    self.gate = (x,y,normal)
            elif not clipped or self.goal is None:
                # The marked parking position is 2.4 metres in front of a door.
                self.goal = project(x,y,normal,0,-2.4)

        here = self.x, self.y
        waypoint = self.goal
        if gate and not self.passed:
            waypoint = None
            if self.gate:
                x,y,normal = self.gate
                remaining = (x-self.x)*math.sin(normal)+(y-self.y)*math.cos(normal)
                if remaining < -2.3:
                    self.passed, waypoint = True, self.goal
                else:
                    waypoint = project(x,y,normal,0,-2.1 if remaining>3.7 else 3.6)
        if waypoint is None:
            # Explore beyond an occlusion, then scan when a portal is out of view.
            if self.y > 13 or gate and not self.passed:
                return {"speed":0, "turn":.85}
            waypoint = (0, self.y+9)
        distance = math.dist(here,waypoint)
        if waypoint == self.goal and distance < .90:
            return "STOP"
        plan = route(here,waypoint,self.blocked)
        aim = plan[3] if len(plan)>4 else waypoint
        error = wrap(math.atan2(aim[0]-self.x,aim[1]-self.y)-heading)
        turn = max(-1.45,min(1.45,2.3*error-.42*rotation/dt))
        drive = min(2.35, distance) * max(0.,1-abs(error)/1.1)
        if obs["collision"]:
            drive = -1.
        return {"speed":drive, "turn":turn}
