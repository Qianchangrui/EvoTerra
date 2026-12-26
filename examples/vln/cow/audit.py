"""Replay a saved CoW drive using its recorded sensor packets and verify actions.

Example: python examples/vln/cow/audit.py world-... output.json
The output contains classifications and search/steering states for the viewer.
The original trial directory is read-only.
"""
from pathlib import Path
import argparse
import hashlib
import io
import json
import math
import re
import sys
import zipfile

root = Path(__file__).resolve().parents[3]
folder = root / "algorithms/vln/CoW-Search"
sys.path.insert(0, str(folder))
from agent import Agent, np
from PIL import Image


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"world-\d{8}T\d{9}Z-[a-f0-9]{8}", args.trial):
        raise ValueError("Expected the full world trial ID.")
    base = root / "experiments/runs/world" / args.trial
    record = json.loads((base / "world.json").read_text(encoding="utf-8"))
    role = next(k for k in ("candidate", "baseline")
                if record.get(k, {}).get("controller", {}).get("name") == "CoW-Search")
    side = record[role]
    assert digest(folder / "agent.py") == side["controller"]["sha256"]
    for item in side["controller"]["assets"]:
        assert item["sha256"] == digest(folder / item["file"]), item["file"]
    agent = Agent()
    agent.on_instruction(record["mission"]["instruction"])
    trace = []
    with zipfile.ZipFile(base / "frames.zip") as frames:
        for i, prediction in enumerate(side["predictions"]):
            stem = f"{role}/{i:04d}"
            obs = json.loads(frames.read(stem + ".json"))
            assert obs.pop("instruction") == record["mission"]["instruction"]
            assert not ({"goal", "reference", "seed", "map", "x", "z"} & obs.keys())
            with Image.open(io.BytesIO(frames.read(stem+"-rgb.png"))) as rgb:
                obs["rgb"] = rgb.tobytes()
            with Image.open(io.BytesIO(frames.read(stem+"-depth.png"))) as depth:
                obs["depth_mm"] = np.asarray(depth, dtype="<u2").reshape(-1)
            assert hashlib.sha256(obs["rgb"]).hexdigest() == prediction["rgbHash"]
            assert hashlib.sha256(obs["depth_mm"].tobytes()).hexdigest() == prediction["depthHash"]
            action = agent.act(obs)
            actual = ({"speed": 0, "turn": 0, "stop": action == "STOP"}
                      if isinstance(action, str) else dict(action, stop=False))
            assert all(math.isclose(actual[k], v, abs_tol=1e-6)
                       for k, v in prediction["action"].items()), (i, actual, prediction["action"])
            trace.append({"step": i, **agent.debug})
    with args.output.open("x", encoding="utf-8") as fp:
        json.dump({"id": record["id"], "role": role, "actionsVerified": len(trace),
                   "inputCalls": 1, "trace": trace}, fp, indent=2, allow_nan=False)
    print(args.trial, role, "matched", len(trace), "actions")


if __name__ == "__main__":
    main()
