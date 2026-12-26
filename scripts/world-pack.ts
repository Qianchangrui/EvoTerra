import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { checkDataset, packDirectory } from "./field/dataset"

const path = process.argv[2]
if (!path || path === "--help") {
  console.log(
    "npm run world:pack -- <summary directory> [destination.zip]\nnpm run world:pack -- --verify <dataset.zip>",
  )
  process.exit(path ? 0 : 1)
}
if (path === "--verify") {
  console.log(JSON.stringify(await checkDataset(readFileSync(process.argv[3])), null, 2))
  process.exit(0)
}
await packDirectory(resolve(path), process.argv[3])
