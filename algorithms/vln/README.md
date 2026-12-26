# Put your local VLN policy here

**[大权重与连续世界说明](../../docs/CONTINUOUS.md)**　已有模型放在此目录后无需再次上传。也可在 Lab、Drive 或连续世界里选择含入口的未压缩文件夹。大文件会分块传输，权重只留在本机。检测和运行会以本机用户权限执行代码。

This is the shared folder for the original rover and the depot. **Open folder** in either application points here. The menu accepts one trusted `.py` or `.mjs` file, or a directory containing exactly one `agent.py` or `agent.mjs` plus your model files. Keep related modules inside that directory.

## Use the original world

1. Save [the Python rover](../../examples/vln/rover.py) as `my_rover.py` here or copy [the JS station policy](../../examples/vln/field.mjs). Both examples run without network services. Replace `act` with your inference code.
2. Double-click [Start-VLN-World.cmd](../../Start-VLN-World.cmd), refresh the list, choose your entry as B and click **Check B**. Choose an optional A and run one task or expand **Test all three scenarios**.
3. For one initial command use `on_instruction(text)`. For optional channels declare `SENSORS = ["rgb", "depth_mm", "lidar"]` and remove unused items. An empty list selects text and base motion only. If omitted, the host detects common literal reads. [Full input contract, data exports and CLI](../../docs/WORLD.md).

For object search, choose **Find an object** and optionally **Start with signs out of view**. Keep the scoring station aligned with any sentence you type. The [optional CoW-Search example](../../examples/vln/cow/README.md) shows how to register a folder with a model, weights, source metadata and an RGB-D declaration.

For a quick three-scene check, drag the file or model directory **from this folder** onto [Run-VLN-World.cmd](../../Run-VLN-World.cmd). It runs your policy as B, compares with the station controller and produces a report and a verified ZIP. With exactly one installed entry, double-clicking that launcher also runs it.

## Use the depot

1. Copy [the working Python example](../../examples/vln/agent.py) here, e.g. as `my_agent.py`. Replace the action logic. A directory containing `agent.py` and your own model files is also supported. JavaScript ES modules use `.mjs`.
2. Double-click [Start-VLN-Lab.cmd](../../Start-VLN-Lab.cmd) or open [VLN Lab](http://127.0.0.1:5173/?vln&lang=zh) with the development server running. Select **Refresh**, choose your controller as B, click **Test one step**, then **Run comparison**.
3. Alternatively double-click [Run-VLN.cmd](../../Run-VLN.cmd) if this folder contains exactly one entry, or drag a trusted Python or MJS file onto it. Drop a folder with an entry named `agent.py` or `agent.mjs` for a multi-file model.

Use only trusted local code. Running a check or a comparison executes it with your local privileges. For a multi-file model you can add `vln.json` containing `{"files":["weights.bin","config.json"]}` beside the entry to fingerprint those files during a run. The lab does not install model dependencies or interpret model weights as programs. All sibling files in this folder except this note are ignored by Git. Keep credentials and private run logs out of submissions. See [the adapter contract and metric guide](../../docs/VLN.md).
