"""Install an optional, local CoW search controller. Run with Python 3.13."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import venv

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ENV = ROOT / ".local/vln-cow-env"
CACHE = ROOT / ".local/vln-sources"
COW = CACHE / "cow"
DEST = ROOT / "algorithms/vln/CoW-Search"
REVISION = "9f218e939de186cac9d7c28964a3e4ac56599216"
URL = "https://github.com/real-stanford/cow.git"
SHA = "40d365715913c9da98579312b702a82c18be219cc2a73407c4526f58eba950af"
WEIGHT = CACHE / "models/ViT-B-32.pt"
PARTS = ["src/__init__.py", "src/clip/__init__.py", "src/clip/clip.py",
         "src/clip/bpe_simple_vocab_16e6.txt.gz", "src/clip/model.py",
         "src/clip/simple_tokenizer.py", "src/models/__init__.py",
         "src/models/localization/clip_patch.py", "src/shared/__init__.py",
         "src/shared/utils.py", "src/simulation/__init__.py", "src/simulation/constants.py"]


def check_weight(path):
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != SHA:
            raise ValueError(f"Unexpected CLIP checkpoint checksum: {path}")


def prepare():
    if sys.version_info[:2] != (3, 13):
        raise SystemExit("Use the project's Python 3.13 interpreter to install this example.")
    CACHE.mkdir(parents=True, exist_ok=True)
    if not COW.exists():
        subprocess.run(["git", "clone", "--no-checkout", URL, str(COW)], check=True)
        subprocess.run(["git", "-C", str(COW), "checkout", "--detach", REVISION], check=True)
    commit = subprocess.check_output(["git", "-C", str(COW), "rev-parse", "HEAD"], text=True).strip()
    if commit != REVISION:
        raise SystemExit(f"Expected {REVISION} in {COW}. Existing checkout preserved.")
    if not WEIGHT.is_file():
        WEIGHT.parent.mkdir(parents=True, exist_ok=True)
        file = WEIGHT.with_suffix(".download")
        urllib.request.urlretrieve(f"https://openaipublic.azureedge.net/clip/models/{SHA}/ViT-B-32.pt", file)
        check_weight(file)
        file.rename(WEIGHT)
    check_weight(WEIGHT)
    if not ENV.is_dir():
        venv.create(str(ENV), with_pip=True)
    python = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    subprocess.run([str(python), "-m", "pip", "install", "--only-binary=:all:", "-r",
                    str(HERE / "requirements.txt")], check=True)
    subprocess.run([str(python), "-m", "pip", "check"], check=True)


def install():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use a prepared local checkout, checkpoint and environment.")
    args = parser.parse_args()
    if DEST.exists():
        raise SystemExit(f"Already present. Preserving all files in {DEST}")
    if not args.offline:
        prepare()
    check_weight(WEIGHT)
    DEST.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DEST.parent, prefix=".cow-") as tmp:
        folder = Path(tmp) / DEST.name
        folder.mkdir()
        assets = ["vision.py", WEIGHT.name, "upstream.json"]
        for name in ["agent.py", "vision.py"]:
            shutil.copyfile(HERE / name, folder / name)
        for name in PARTS:
            out = folder / "upstream" / name
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(subprocess.check_output(["git", "-C", str(COW), "show", REVISION+":"+name]))
            assets.append("upstream/" + name)
        shutil.copyfile(WEIGHT, folder / WEIGHT.name)
        check_weight(folder / WEIGHT.name)
        origin = {"source": URL, "commit": REVISION, "model": "OpenAI CLIP ViT-B/32",
                  "sha256": SHA, "method": "CoW ClipPatch + EvoTerra RGB-D controller"}
        (folder / "upstream.json").write_text(json.dumps(origin, indent=2), encoding="utf-8")
        (folder / "vln.json").write_text(json.dumps({"files": assets}, indent=2), encoding="utf-8")
        folder.rename(DEST)
    print(DEST)


if __name__ == "__main__":
    install()
