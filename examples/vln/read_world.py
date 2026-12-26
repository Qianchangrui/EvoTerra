"""Inspect an EvoTerra VLN Drive run directory or exported all.zip.

The summary uses only the Python standard library. Add --frames to decode
the exact captured sensor inputs with NumPy and Pillow.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile


def load(path):
    """Return the run record and its compressed decision inputs."""
    path = Path(path)
    container = None
    if path.is_dir():
        def read(name):
            return (path / name).read_bytes()
    else:
        container = ZipFile(path)
        read = container.read
    try:
        receipt = json.loads(read("complete.json"))
        if receipt["protocol"] != "evoterra-world-v1":
            raise ValueError("Expected an EvoTerra world run")
        payloads = {}
        for name in ("world.json", "frames.zip"):
            data = read(name)
            if hashlib.sha256(data).hexdigest() != receipt["files"][name]:
                raise ValueError("Checksum mismatch for " + name)
            payloads[name] = data
        result = json.loads(payloads["world.json"])
        if result["id"] != receipt["round"]["id"]:
            raise ValueError("Mismatched run identifier")
        return result, payloads["frames.zip"]
    finally:
        if container:
            container.close()


def decisions(result, frames):
    """Yield role, observation, action. No referee positions enter obs."""
    import numpy as np
    from PIL import Image

    with ZipFile(io.BytesIO(frames)) as inputs:
        for role in ("baseline", "candidate"):
            if role not in result:
                continue
            side = result[role]
            sensors = side["controller"]["sensors"]
            for step, prediction in enumerate(side["predictions"]):
                name = f"{role}/{step:04d}"
                obs = json.loads(inputs.read(name + ".json"))
                if obs["step"] != step or obs["instruction"] != result["mission"]["instruction"]:
                    raise ValueError("Unexpected task metadata")
                for channel, suffix, dtype, key in (
                    ("rgb", "-rgb.png", np.uint8, "rgbHash"),
                    ("depth_mm", "-depth.png", np.dtype("<u2"), "depthHash"),
                ):
                    if channel not in sensors:
                        continue
                    with Image.open(io.BytesIO(inputs.read(name + suffix))) as image:
                        data = np.array(image, dtype=dtype)
                    if data.shape[:2] != (obs["height"], obs["width"]):
                        raise ValueError("Invalid sensor dimensions")
                    if hashlib.sha256(data.tobytes()).hexdigest() != prediction[key]:
                        raise ValueError("Pixel checksum mismatch for " + name)
                    obs[channel] = data
                if "lidar" in sensors:
                    if obs["lidar"] != prediction["laser"]["lidar"]:
                        raise ValueError("Laser ranges changed")
                    if len(obs["lidar_angles"]) != len(obs["lidar"]):
                        raise ValueError("Invalid laser bearings")
                yield role, obs, prediction["action"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--frames", action="store_true")
    args = parser.parse_args()
    result, frames = load(args.run)
    print(result["id"], result["setting"], result["biome"], result["seed"])
    print("Instruction", result["mission"]["instruction"])
    for role in ("baseline", "candidate"):
        if role not in result:
            continue
        side = result[role]
        print(role, side["controller"]["name"], side["controller"]["sensors"])
        print("Outcome", side["grade"]["outcome"], "SPL", side["grade"]["spl"])
        print("Final error (m)", side["grade"]["error"], "travel (m)", side["trip"]["travel"])
    if args.frames:
        count = 0
        for role, obs, command in decisions(result, frames):
            count += 1
            if obs["step"] == 0:
                print(role, "first inputs", list(obs), "action", command)
        print("Verified decisions", count)


if __name__ == "__main__":
    main()
