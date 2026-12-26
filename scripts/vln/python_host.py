"""Local JSONL transport. Importing a controller executes it with the user's privileges."""
import base64
import ast
import inspect
import importlib.util
import json
import os
import sys
import traceback
from array import array

# Reserve stdout for protocol frames even when a model prints progress bars.
pipe = sys.stdout
sys.stdout = sys.stderr
sys.dont_write_bytecode = True


def send(**fields):
    pipe.write(json.dumps(fields, ensure_ascii=True, allow_nan=False, separators=(",", ":")) + "\n")
    pipe.flush()


def literal_inputs(modules, entry):
    """Follow the observation into simple aliases and local helper parameters."""
    functions = {}
    for owner in modules:
        if owner is None:
            continue
        try:
            tree = ast.parse(inspect.getsource(owner))
        except (TypeError, OSError, SyntaxError):
            continue
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                functions.setdefault(node.name, []).append(node)

    found, visited = set(), set()

    def follow(fn, index):
        if (fn, index) in visited:
            return
        visited.add((fn, index))
        params = [*fn.args.posonlyargs, *fn.args.args]
        if params and params[0].arg in {"self", "cls"}:
            params = params[1:]
        if index >= len(params):
            return
        names = {params[index].arg}

        def packet(obj):
            return isinstance(obj, ast.Name) and obj.id in names

        # Skip dictionaries unrelated to observations and dormant helpers.
        nodes = list(fn.body)
        for node in nodes:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            nodes.extend(ast.iter_child_nodes(node))
            if isinstance(node, ast.Assign) and packet(node.value):
                names.update(t.id for t in node.targets if isinstance(t, ast.Name))
            if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and packet(node.value):
                names.add(node.target.id)
            key = None
            if isinstance(node, ast.Subscript) and isinstance(node.ctx, ast.Load) and packet(node.value):
                key = node.slice
            elif isinstance(node, ast.Call):
                f = node.func
                if (isinstance(f, ast.Attribute) and packet(f.value)
                        and f.attr in {"get", "pop", "__getitem__"} and node.args):
                    key = node.args[0]
                name = getattr(f, "attr", getattr(f, "id", None))
                for i, arg in enumerate(node.args):
                    if packet(arg):
                        for helper in functions.get(name, ()):
                            follow(helper, i)
            if isinstance(key, ast.Constant) and isinstance(key.value, str):
                if key.value in {"rgb", "depth_mm", "lidar"}:
                    found.add(key.value)
                if key.value in {"lidar_angles", "lidar_max_m"}:
                    found.add("lidar")

    for fn in functions.get(entry, ()):
        follow(fn, 0)
    return sorted(found)


def capabilities(module, agent):
    for obj in (agent, module):
        for name in ("SENSORS", "required_sensors", "sensors"):
            if hasattr(obj, name):
                value = getattr(obj, name)
                if isinstance(value, (tuple, set, frozenset)):
                    value = list(value)
                return value, "declared"
    modules = {module, inspect.getmodule(agent.act)}
    if agent is not module:
        modules.update(inspect.getmodule(cls) for cls in type(agent).__mro__ if cls is not object)
    sensors = literal_inputs(modules, getattr(agent.act, "__name__", "act"))
    return sensors, "detected"


def serve(path):
    sys.path.insert(0, os.path.dirname(path))
    spec = importlib.util.spec_from_file_location(
        "evoterra_user_policy", path, submodule_search_locations=[os.path.dirname(path)]
    )
    if spec is None or spec.loader is None:
        raise ValueError("The entry must be a Python source file.")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    agent = module.Agent() if hasattr(module, "Agent") else module
    if not callable(getattr(agent, "act", None)):
        raise TypeError("Define act(obs) or class Agent with an act(self, obs) method.")
    sensors, source = capabilities(module, agent)
    hook = getattr(agent, "on_instruction", None)
    instruction = None
    send(ready=True, runtime="Python " + sys.version.split()[0],
         sensors=sensors, sensorSource=source, callback=callable(hook))
    for line in sys.stdin:
        request = json.loads(line)
        if request["op"] == "reset":
            if hasattr(agent, "reset"):
                agent.reset()
            instruction = request.get("instruction")
            if instruction is not None and callable(hook):
                hook(instruction)
            send(reset=True)
        elif request["op"] == "instruction":
            instruction = request.get("instruction")
            if instruction is not None and callable(hook):
                hook(instruction)
            send(reset=True)
        elif request["op"] == "act":
            obs = request["observation"]
            if instruction is not None and not callable(hook):
                obs["instruction"] = instruction
            if "rgb" in obs:
                obs["rgb"] = base64.b64decode(obs["rgb"])
            if "depth_mm" in obs:
                depth = array("H")
                depth.frombytes(base64.b64decode(obs["depth_mm"]))
                if sys.byteorder != "little":
                    depth.byteswap()
                obs["depth_mm"] = depth
            result = agent.act(obs)
            if isinstance(result, dict):
                # Convert scalar predictions such as float32 without requiring NumPy or torch.
                result = {
                    k: v.item() if callable(getattr(v, "item", None)) else v
                    for k, v in result.items()
                }
            send(action=result)
        elif request["op"] == "close":
            break


if __name__ == "__main__":
    try:
        serve(os.path.abspath(sys.argv[1]))
    except BaseException as exc:
        traceback.print_exc()
        send(error=type(exc).__name__ + ": " + str(exc)[:1200])
        sys.exit(1)
