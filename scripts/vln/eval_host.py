"""Local JSON bridge for user-written evaluators. Importing a script executes it with the user's privileges."""
import importlib.util
import json
import math
import os
import sys
import traceback

pipe = sys.stdout
sys.stdout = sys.stderr
sys.dont_write_bytecode = True


def clean(value):
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    item = getattr(value, "item", None)
    return clean(item()) if callable(item) else None


def main(path, mode):
    sys.path.insert(0, os.path.dirname(path))
    spec = importlib.util.spec_from_file_location("evoterra_user_eval", path)
    if spec is None or spec.loader is None:
        raise ValueError("The evaluator must be a Python source file.")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    if not callable(getattr(module, "evaluate", None)):
        raise TypeError("Define evaluate(ctx) and return a dictionary of metric values.")
    if mode == "meta":
        out = {"metrics": clean(list(getattr(module, "METRICS", None) or []))}
    else:
        contexts = json.loads(sys.stdin.read())
        out = {"scores": [clean(module.evaluate(c) or {}) for c in contexts]}
    pipe.write(json.dumps(out, ensure_ascii=True, allow_nan=False, separators=(",", ":")))
    pipe.flush()


if __name__ == "__main__":
    try:
        main(os.path.abspath(sys.argv[1]), sys.argv[2])
    except BaseException as exc:
        traceback.print_exc()
        pipe.write(json.dumps({"error": type(exc).__name__ + ": " + str(exc)[:1000]}))
        pipe.flush()
        sys.exit(1)
