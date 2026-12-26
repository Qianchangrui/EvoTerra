"""Read the RGB-D ZIP exported from a paired replay. Optional Pillow and NumPy."""
import argparse
from io import BytesIO
import json
from zipfile import ZipFile


def records(path):
    """Yield (track, observation, action) with independent uint8 RGB and uint16 depth arrays."""
    import numpy as np
    from PIL import Image

    with ZipFile(path) as archive:
        manifest = json.loads(archive.read("metadata.json"))
        n = 0
        for line in archive.open("steps.jsonl"):
            row = json.loads(line)
            obs = row["observation"]
            for channel in ("rgb", "depth_mm"):
                if channel not in obs:
                    continue
                with Image.open(BytesIO(archive.read(obs[channel]))) as image:
                    modes = {"RGB"} if channel == "rgb" else {"I", "I;16", "I;16B"}
                    if image.mode not in modes or image.size != (obs["width"], obs["height"]):
                        raise ValueError("Invalid " + channel + " frame")
                    dtype = np.uint8 if channel == "rgb" else np.uint16
                    obs[channel] = np.array(image, dtype=dtype)
            n += 1
            yield row["track"], obs, row["action"]
        if n != manifest["observations"]:
            raise ValueError("Incomplete recording")


if __name__ == "__main__":
    import numpy as np
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("trace", help="The *-rgbd.zip from VLN Lab")
    args = p.parse_args()
    counts = {}
    for track, obs, action in records(args.trace):
        if track not in counts:
            print(track, obs["instruction"])
            for name in ("rgb", "depth_mm", "lidar"):
                if name in obs:
                    frame = np.asarray(obs[name])
                    print(name, frame.shape, frame.dtype)
            print("First command", action)
        counts[track] = counts.get(track, 0) + 1
    print("Decisions", counts)
