"""Language-conditioned RGB-D sign localization for the EvoTerra CoW port.

CoW's ClipPatch module is imported from the pinned, unmodified upstream tree.
It votes over nine fields. Small high-chroma regions are re-scored as crops
with the same image and text encoders. No station palette is provided.
"""
import math
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ENV = ROOT / ".local" / "vln-cow-env"
SITE = ENV / ("Lib/site-packages" if os.name == "nt" else
              f"lib/python{sys.version_info.major}.{sys.version_info.minor}/site-packages")
if SITE.is_dir() and sys.version_info[:2] == (3, 13) and not os.environ.get("EVOTERRA_PYTHON"):
    sys.path.insert(0, str(SITE))
os.environ.setdefault("MPLBACKEND", "Agg")

import numpy as np
import torch
from scipy import ndimage
from torch.nn import functional as F
from torchvision.transforms import Normalize

SOURCE = HERE / "upstream" if (HERE / "upstream").is_dir() else ROOT / ".local/vln-sources/cow"
WEIGHT = HERE / "ViT-B-32.pt" if (HERE / "ViT-B-32.pt").is_file() else ROOT / ".local/vln-sources/models/ViT-B-32.pt"
sys.path.insert(0, str(SOURCE))
from src.models.localization.clip_patch import ClipPatch
from src.simulation.constants import CLIP_MEAN, CLIP_STD


def regions(image, depth):
    """Color-agnostic region proposals, independent of the requested word."""
    # Distant signs can be only a few pixels across. Keep small components.
    h, w = depth.shape
    chroma = np.ptp(image, axis=2)
    valid = (chroma > 88) & (image.max(2) > 150) & (depth > .35)
    valid[round(h * .68):] = False
    labels, _ = ndimage.label(valid, np.ones((3, 3)))
    items = []
    for k, (rows, cols) in enumerate(ndimage.find_objects(labels), 1):
        dx, dy = cols.stop-cols.start, rows.stop-rows.start
        if dx < 2 or dy < 1 or dx > 7 * dy or dy > 2.7 * dx:
            continue
        y, x = np.nonzero(labels[rows, cols] == k)
        if len(x) < max(4, .18 * dx * dy):
            continue
        x, y = x + cols.start, y + rows.start
        z = np.median(depth[y, x])
        if z > 0 and np.median(np.abs(depth[y, x]-z)) < .6 + z * .025:
            items.append((len(x), x, y, np.median(image[y, x], axis=0)))
    return sorted(items, key=lambda obj: -obj[0])[:9]


class Grounder:
    labels = ("blue", "orange", "green", "ground", "tree", "sky")

    def __init__(self):
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        self.norm = Normalize(CLIP_MEAN, CLIP_STD)
        # TorchScript on Windows can fail to open an absolute path containing
        # non-ASCII parent directories. Host cwd is the model folder.
        self.model = ClipPatch(
            os.path.relpath(WEIGHT), self.labels,
            ["blue sign", "orange sign", "green sign", "road or grass",
             "pine tree", "sky with clouds"],
            ["a photo of a {}", "a {} in a video game", "a close-up of a {}"],
            .17, torch.device("cpu"),
        ).eval()
        self.text = torch.cat([self.model.class_to_language_feature[c] for c in self.labels], 1)
        self.reset()

    def reset(self):
        self.tracked = None
        self.last_check = -100
        self.rejected = []
        self.match = {}

    @torch.inference_mode()
    def localize(self, image, depth, word, step):
        proposals = regions(image, depth)
        self.match = {"query": word, "regions": len(proposals), "method": "scan"}
        if not proposals:
            self.tracked = None
            return None
        # Track a CLIP-confirmed region for at most seven more decisions.
        # Re-identify after an occlusion or a large color change.
        if self.tracked is not None and step-self.last_check < 8:
            choices = [r for r in proposals if np.linalg.norm(r[3]-self.tracked) < 44]
            if choices:
                self.match["method"] = "track"
                self.tracked = choices[0][3]
                return choices[0][1:3]
        self.tracked = None
        self.rejected = [(color, t) for color, t in self.rejected if step - t <= 8]
        proposals = [obj for obj in proposals if not any(
            np.linalg.norm(obj[3]-color) < 16 for color, _ in self.rejected)]
        if not proposals:
            return None
        h, w, _ = image.shape
        frame = self.norm(torch.from_numpy(image.copy()).permute(2, 0, 1).float() / 255)
        crops, votes = [], []
        for _, x, y, _ in proposals:
            cx, cy = int(np.median(x)), int(np.median(y))
            radius = max(4, int(max(np.ptp(x)+1, np.ptp(y)+1) * .84))
            crop = frame[:, max(0,cy-radius):cy+radius+1, max(0,cx-radius):cx+radius+1]
            crops.append(F.interpolate(crop[None], (224, 224), mode="bicubic", align_corners=False))
        features = F.normalize(self.model.model.encode_image(torch.cat(crops)), dim=1)
        prob = (100 * features @ self.text).softmax(dim=1).numpy()
        j = self.labels.index(word)
        for obj, distribution in zip(proposals, prob):
            if distribution[j] < .06 and distribution.max() > .70:
                self.rejected.append((obj[3],step))
        if not np.any((prob.argmax(1) == j) & (prob[:, j] >= .32)):
            self.match.update(method="CLIP", label=self.labels[int(prob.max(0).argmax())])
            return None
        mask = self.model(frame.unsqueeze(0), word).numpy()
        for _, x, y, _ in proposals:
            votes.append(float(mask[int(np.median(y)*mask.shape[0]/h), int(np.median(x)*mask.shape[1]/w)]))
        # A tile can win even on an empty image. Require the target to win
        # against the other sign colors and backgrounds on the local crop.
        score = prob[:, j] * (.72 + .28 * np.asarray(votes))
        winner = int(score.argmax())
        p = prob[winner]
        self.match.update(method="CLIP", tile=votes[winner], classes=p.tolist(),
                          label=self.labels[int(p.argmax())], score=float(score[winner]))
        if p.argmax() != j or score[winner] < .32:
            return None
        _, x, y, self.tracked = proposals[winner]
        self.last_check = step
        return x, y


def estimate_station(x, y, depth, f, facing):
    """Project the observed board relative to the axle, in metres.

    The optical mount, sign-to-circle offset and the downward pitch are
    physical calibration constants. No global vehicle/target pose is read.
    """
    h, w = depth.shape
    ax = depth[y, x]
    tilt = math.atan(.19)
    left = (w/2 - x - .5) * ax / f
    ahead = ax * (math.cos(tilt) + (h/2-y-.5)/f * math.sin(tilt)) + .66
    cx, cz = float(np.median(left)), float(np.median(ahead))
    bearing = math.atan2(cx, cz)
    # A flat panel gives its surface normal from a horizontal depth gradient.
    if len(x) >= 36 and np.ptp(left) > 1.1:
        keep = np.abs(ahead-cz) < 1.4
        if keep.sum() > 20 and np.std(left[keep]) > .25:
            slope = np.polyfit(left[keep], ahead[keep], 1)[0]
            normal = math.atan(-slope)
            if abs(normal - bearing) < .95:
                facing = .65 * normal + .35 * facing
    return cx - 2.4*math.sin(facing), cz - 2.4*math.cos(facing), bearing


def painted_circle(image, depth, f, appearance):
    """Fit a circle to observed points below the horizon in the panel hue."""
    if appearance is None:
        return None
    h, w = depth.shape
    start = round(.59*h)
    y, x = np.nonzero((np.linalg.norm(image[start:]-appearance, axis=-1) < 48)
                      & (depth[start:] > .4) & (depth[start:] < 9.))
    if len(x) < 18:
        return None
    y += start
    tilt = math.atan(.19)
    ax = depth[y,x]
    left = (w/2-x-.5) * ax/f
    ahead = .66 + ax*(math.cos(tilt)+(h/2-y-.5)*math.sin(tilt)/f)
    matrix = np.stack([2*left, 2*ahead, np.ones(len(x))], 1)
    cx, cz, _ = np.linalg.lstsq(matrix, left**2+ahead**2, rcond=None)[0]
    radii = np.hypot(left-cx, ahead-cz)
    # Reject a tiny arc, vegetation, an incomplete board edge or a mixed fit.
    if (1.32 < np.median(radii) < 1.84 and np.std(radii) < .17
            and np.ptp(left) > 1.1 and cz > 0):
        return float(cx), float(cz)
    return None
